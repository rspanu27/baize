import { ballSizeOf, pocketDropCircles } from "@baize/tables";
import type { BallKind, BallSetSpec, TableSpec } from "@baize/tables";
import { apparentRadiusPx, imageToTableAtHeight, projectPoint } from "../geometry/camera";
import type { Camera, ImagePoint, Mat3, PhotoImage } from "../types";
import { tableToImage } from "../geometry/homography";
import { assign, separate } from "./assign";
import type { Match } from "./assign";
import { createSteady } from "./steady";
import type { Steady } from "./steady";

/**
 * Ball tracking through a clip from a camera that does not move (task 7.5, SPEC section 11).
 *
 * The first frame is the still table: the background. In every later frame, a pixel is
 * evidence of a ball when it differs from the background, is not a ball's shadow (the same
 * colour, darker) and is not cloth (a ball that has left its place uncovers cloth, which also
 * differs from the background). Evidence pixels on the table are grouped into blobs: a ball, a
 * blurred ball (a streak), two balls touching, or something large in the way (a player's arm).
 *
 * Each ball that moves, or whose place has changed, is matched to a blob near where its last
 * motion says it should be; where two balls share a blob the blob's pixels are divided between
 * them. A ball's place is the middle of its pixels, seen from the camera at one radius above
 * the cloth: for a streak that is where the ball was halfway through the exposure. A ball not
 * found is hidden (it keeps moving as predicted) or, near a pocket, potted. A ball that stops
 * becomes part of the background again, so the next shot starts from a clean still table.
 *
 * Positions are in table metres; the camera is the one recovered from the clip's corners.
 */

export interface TrackStart {
  readonly id: string;
  readonly kind: BallKind;
  readonly x: number;
  readonly y: number;
}

export type TrackState = "rest" | "moving" | "hidden" | "pocketed" | "lost";

export interface TrackedBall {
  readonly id: string;
  readonly kind: BallKind;
  readonly state: TrackState;
  /** Table position, metres (the last known or predicted one when hidden). */
  readonly x: number;
  readonly y: number;
  /** Table velocity, metres per second (0 at rest). */
  readonly vx: number;
  readonly vy: number;
  /** Where its centre was seen in this frame, when it was. */
  readonly seen?: ImagePoint;
  /**
   * When it was seen to have stopped (after moving). A ball creeps over its last millimetres for
   * a few tenths of a second, about as long as it takes to notice that it is still. For a lost
   * ball, when it was last seen: nothing is known of it after that.
   */
  readonly stoppedAtS?: number;
}

export interface TrackedFrame {
  readonly timeS: number;
  /**
   * Where the camera had moved to: pixels of the first frame to pixels of this one, for points
   * at about ball height. Absent while the camera is where it was. `seen` allows for it.
   */
  readonly view?: Mat3;
  readonly balls: readonly TrackedBall[];
}

export interface TrackOptions {
  /** A pixel differs from the background when a colour channel differs by more than this. */
  readonly diffLevel: number;
  /**
   * A ball is at rest once it has moved less than `restMoveM` over the last `restWindowS`
   * seconds. Measured over time, not frames, so that it means the same at 30 and 240 fps.
   */
  readonly restMoveM: number;
  readonly restWindowS: number;
  /** Fastest a ball is taken to move, m/s (bounds the search for a ball just struck). */
  readonly maxSpeedMps: number;
  /** A ball unseen this long is lost, seconds. */
  readonly lostAfterS: number;
}

export const DEFAULT_TRACK_OPTIONS: TrackOptions = {
  diffLevel: 28,
  restMoveM: 0.003,
  restWindowS: 0.25,
  maxSpeedMps: 12,
  lostAfterS: 1.5,
};

export interface Tracker {
  /** Feeds the next frame (in order); the first one fed is the still table. */
  push(image: PhotoImage, timeS: number): TrackedFrame;
}

/** A ball darkened by its shadow keeps its colour, scaled by between these. */
const SHADOW_MIN = 0.3;
const SHADOW_MAX = 0.93;
const SHADOW_SPREAD = 0.08;
/** Cloth: chromaticity within this of the cloth's, brightness within these shares of it. */
const CLOTH_CHROMA = 0.035;
const CLOTH_BRIGHT_MIN = 0.35;
const CLOTH_BRIGHT_MAX = 1.6;
/** Blobs smaller than this share of a far ball's disc are noise. */
const MIN_BLOB_SHARE = 0.2;
/**
 * A ball fills its disc with evidence; a cue, however long, covers only a band of it (about a
 * third at the tip, half or a little more at the thick end). Less than this share filled is not a ball.
 */
const LEAST_FILLED = 0.55;
/** ... or, for a ball that hardly shows on this cloth, less than this share of what does show. */
const LEAST_OF_SHOWN = 0.75;
/** Steps of the search for the best filled disc, as a share of the ball's radius in the picture. */
const FILL_STEP = 0.25;
/** In something large (a hand, an arm, a cue touching the ball) only this colour is the ball. */
const INSIDE_COLOUR = 0.16;
/** A resting ball seen to have left is looked for as far as it could go in this long, seconds. */
const FIRST_SEARCH_S = 0.15;
/** The blur of the fastest ball leaves it at least this share of each point's time. */
const LEAST_COVER = 0.2;
/** This many times as bright as the cloth, a pixel is not cloth, whatever its hue. */
const BRIGHTER = 1.25;
/** Kinds of evidence, which are also their weights; a sure pixel becomes IN_BLOB once grouped. */
const DOUBTFUL = 1;
const SURE = 2;
const IN_BLOB = 3;
/** Numbers kept per pixel in the running sums. */
const SUMS = 5;
/** Colours are compared in bins of this many levels per channel: 256 >> BIN_SHIFT. */
const BIN_SHIFT = 4;
const BINS = 256 >> BIN_SHIFT;
/** A colour belongs to the table when it covers this share of it on the first frame. */
const TABLE_COLOUR_SHARE = 0.0004;
/** ... and is a shade of the cloth: the cosine of the angle between their hues is at least this. */
const SAME_HUE = 0.8;
/** A cloth whose colour differences are smaller than this is grey or white, levels. */
const GREY_TINT = 14;
/** ... unless a ball shows it over this share of its disc. */
const BALL_COLOUR_SHARE = 0.01;
/** The well-filled spots of a ball or a streak form a line no wider than this, in radii. */
const CORE_WIDTH = 0.35;
/** ... and no longer than its way in a frame, with this much room, and a radius more. */
const STREAK_SLACK = 1.3;
/** Places on one ball or streak differ by no more than this in colour (sum of channels over 765). */
const TWO_COLOURS = 0.12;
/** How much a place's colour counts against its distance and how well it is filled. */
const SPOT_COLOUR_WEIGHT = 5;
/** Pixels up to this many radii from that line belong to the ball. */
const BALL_EDGE = 1.25;
/** A blob of which this share belongs to the ball is the ball, whole. */
const ALL_BALL = 0.92;
/**
 * ... when it is as thick as a ball: the spread of its pixels across its narrow side is at least
 * this share of a disc's (half the radius). The upper half of a pale ball is only half as thick.
 */
const ALL_SEEN = 0.85;
/** A resting ball has left when at least this share of its place shows cloth again. */
const UNCOVERED_SHARE = 0.15;
/** The background is renewed this far round a place, in radii ... */
const REFRESH_RADII = 1.5;
/** The cloth under a ball is guessed from this many spots on a ring this many radii round it. */
const RING_SPOTS = 32;
const RING_RADII = 1.7;
/** ... and, where a ball left, only when no more than this share of it shows something. */
const LITTLE_SHARE = 0.02;
/** How far a ball may land from where it was predicted, as a share of its travel, plus radii. */
const GATE_TRAVEL = 0.8;
const GATE_RADII = 3;
/** Velocity smoothing: share of the new measurement. */
const VELOCITY_GAIN = 0.7;
/** A ball's colour in the clip stays within this of its own (sum of channels over 765). */
const MOST_COLOUR = 0.45;
/** How much the colour counts against the distance when choosing between two places. */
const COLOUR_WEIGHT = 5;
const MOST_COLOUR_COST = 1.5;
/** A ball at rest, or lost, takes no place that costs more than this. */
const MOST_FIRST_COST = 1;
/** Share of a ball's newly seen colour that goes into the colour it was seen in lately. */
const COLOUR_GAIN = 0.5;
/** A ball taken as potted that turns up again near the pocket within this long was not, seconds. */
const RATTLE_S = 1;
/** A hidden ball slows by this much, m/s per second (about rolling on a cloth, rounded up). */
const HIDDEN_DECEL = 0.2;
/** A cushion keeps this share of a hidden ball's speed square to it. */
const HIDDEN_BOUNCE = 0.7;
/** The search for a hidden ball widens by this much per second hidden, metres. */
const HIDDEN_WIDEN_MPS = 0.5;
/** A ball that vanishes near a pocket within this many frames of last being seen was potted. */
const POT_FRAMES = 2;
/** How far from the pocket a ball taken as potted is looked for, metres. */
const RATTLE_SEARCH_M = 0.5;
/** A lost ball is taken up again only where the colour is this near its own. */
const CLEAR_COLOUR = 0.1;
/** What it costs to say that a ball at rest moved towards the ball that hit it. */
const BACKWARDS_COST = 0.8;
/** A moving ball that comes within this many radii of a ball at rest may have hit it. */
const HIT_RADII = 3.5;
/**
 * On the first frame, a ball's place is refined from the pixels within this many radii: wide at
 * first, to find it, then hardly more than the ball, so that its shadow or a cue beside it does
 * not pull it over.
 */
const REFINE_RADII = [1.5, 1.2, 1.05, 1.05];

/** A camera that moved the table by less than this in the picture has not moved, pixels. */
const STILL_PX = 0.15;
/** Pixels either side of the table's rows that are also carried back (balls at the cushions). */
const ROW_MARGIN_PX = 40;

interface Ball {
  id: string;
  kind: BallKind;
  radiusM: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  state: TrackState;
  /** Recent places while moving, to tell when it has stopped (over time, not frames). */
  recent: { t: number; x: number; y: number }[];
  /** Time it was last seen, and frames since. */
  seenAtS: number;
  unseenFrames: number;
  /** When it stopped, once at rest after moving. */
  stoppedAtS?: number;
  /** At rest: since when its place has looked different (something in front of it, or it left). */
  disturbedAtS?: number;
  /** At rest: since when its place has shown cloth, so that it must have left. */
  goneAtS?: number;
  /** Where it rested before it moved, to clean the background once it is clear of it. */
  leftFrom?: { x: number; y: number };
  /** Its colour at rest on the first frame, and as it was seen lately. */
  colour: [number, number, number];
  lately: [number, number, number];
  /** Share of its disc (as `filled` counts it) that shows on this cloth. */
  shows: number;
}

/** A place a ball could be, with the colour seen there. */
interface Candidate extends Match {
  readonly colour: readonly [number, number, number];
  /** The ball (or its streak) stands alone there: nothing else is mixed into its colour. */
  readonly clean: boolean;
}

/** How far a ball got between the older and the newer half of its recent places, metres. */
function driftOf(recent: readonly { x: number; y: number }[]): number {
  const half = Math.ceil(recent.length / 2);
  const mean = (part: readonly { x: number; y: number }[]) => ({
    x: part.reduce((a, p) => a + p.x, 0) / part.length,
    y: part.reduce((a, p) => a + p.y, 0) / part.length,
  });
  const older = mean(recent.slice(0, half));
  const newer = mean(recent.slice(-half));
  // Half the window lies between the two averages, so twice their distance is the drift.
  return 2 * Math.hypot(newer.x - older.x, newer.y - older.y);
}

/** A place in a blob, on a grid, where a disc of the ball's size is well filled. */
interface Spot {
  readonly i: number;
  readonly j: number;
  readonly u: number;
  readonly v: number;
  readonly share: number;
  readonly colour: readonly [number, number, number];
  /** Difference from the ball's colour. */
  readonly gap: number;
  readonly cost: number;
}

/** Where a ball could be in a blob. */
interface Place {
  readonly at: ImagePoint;
  /** Inside something large (an arm, a hand). */
  readonly inside: boolean;
  /** The blob is that ball and nothing else. */
  readonly clean: boolean;
}

interface Blob {
  pixels: number[];
  sumU: number;
  sumV: number;
  colour: [number, number, number];
  minU: number;
  maxU: number;
  minV: number;
  maxV: number;
}

export function createTracker(
  table: TableSpec,
  ballSet: BallSetSpec,
  camera: Camera,
  start: readonly TrackStart[],
  options: TrackOptions = DEFAULT_TRACK_OPTIONS,
): Tracker {
  const { widthM: W, lengthM: L } = table.playingArea;
  const pockets = pocketDropCircles(table);
  const balls: Ball[] = start.map((b) => ({
    id: b.id,
    kind: b.kind,
    radiusM: ballSizeOf(ballSet, b.kind).diameterM / 2,
    x: b.x,
    y: b.y,
    vx: 0,
    vy: 0,
    state: "rest",
    recent: [],
    seenAtS: 0,
    unseenFrames: 0,
    colour: [0, 0, 0],
    lately: [0, 0, 0],
    shows: 1,
  }));
  const smallestR = Math.min(...balls.map((b) => b.radiusM), ballSet.object.diameterM / 2);

  let background: Uint8ClampedArray | undefined;
  let widthPx = 0;
  let heightPx = 0;
  let clothChroma: [number, number] = [0, 0];
  let clothBright = 0;
  /** Per row, the columns inside the table (the playing area grown by a ball, at ball height). */
  let rows: { from: number; to: number }[] = [];
  let lastT = 0;
  let steady: Steady | undefined;
  /** 1 for each colour (in bins) that the empty table shows on the first frame. */
  let tableColours = new Uint8Array(0);
  /** What each pixel of the table says in the last frame: nothing, DOUBTFUL, SURE or IN_BLOB. */
  let evidence = new Uint8Array(0);
  /** Per row, running sums over the evidence: weight, red, green, blue and number of pixels. */
  let sums = new Int32Array(0);

  const view = (b: { x: number; y: number }, r: number) => {
    const p = { x: b.x, y: b.y, z: r };
    const centre = projectPoint(camera, p);
    const radius = apparentRadiusPx(camera, p, r);
    return centre && radius ? { centre, radius } : undefined;
  };

  /** Pixel indices inside a ball's disc (shrunk by `share`). */
  const disc = (b: Ball, share: number): number[] => {
    const v = view(b, b.radiusM);
    if (!v) return [];
    const r = v.radius * share;
    const out: number[] = [];
    const u0 = Math.max(0, Math.floor(v.centre.u - r));
    const u1 = Math.min(widthPx - 1, Math.ceil(v.centre.u + r));
    const v0 = Math.max(0, Math.floor(v.centre.v - r));
    const v1 = Math.min(heightPx - 1, Math.ceil(v.centre.v + r));
    for (let j = v0; j <= v1; j++) {
      for (let i = u0; i <= u1; i++) {
        const du = i + 0.5 - v.centre.u;
        const dv = j + 0.5 - v.centre.v;
        if (du * du + dv * dv <= r * r) out.push(j * widthPx + i);
      }
    }
    return out;
  };

  function setup(image: PhotoImage, timeS: number) {
    widthPx = image.widthPx;
    heightPx = image.heightPx;
    background = new Uint8ClampedArray(image.data);
    sums = new Int32Array(SUMS * (widthPx + 1) * heightPx);
    evidence = new Uint8Array(widthPx * heightPx);
    lastT = timeS;
    steady = createSteady(image, table, camera, balls);
    // The table's outline at ball height, grown by a ball radius so balls at a cushion count.
    const g = smallestR;
    const quad = [
      { x: -g, y: -g },
      { x: W + g, y: -g },
      { x: W + g, y: L + g },
      { x: -g, y: L + g },
    ].map((p) => projectPoint(camera, { x: p.x, y: p.y, z: smallestR }));
    rows = [];
    for (let j = 0; j < heightPx; j++) {
      const y = j + 0.5;
      let from = Number.POSITIVE_INFINITY;
      let to = Number.NEGATIVE_INFINITY;
      for (let k = 0; k < 4; k++) {
        const a = quad[k];
        const b = quad[(k + 1) % 4];
        if (!a || !b) continue;
        if ((a.v <= y && b.v > y) || (b.v <= y && a.v > y)) {
          const u = a.u + ((y - a.v) / (b.v - a.v)) * (b.u - a.u);
          from = Math.min(from, u);
          to = Math.max(to, u);
        }
      }
      rows.push({
        from: Math.max(0, Math.ceil(from - 0.5)),
        to: Math.min(widthPx - 1, Math.floor(to - 0.5)),
      });
    }
    refineStart(image.data, balls);
    // Each ball's colour, from the middle of its disc.
    for (const b of balls) {
      const px = disc(b, 0.6);
      const c: [number, number, number] = [0, 0, 0];
      for (const p of px)
        for (let k = 0; k < 3; k++) c[k] = (c[k] as number) + (image.data[4 * p + k] as number);
      if (px.length > 0) for (let k = 0; k < 3; k++) c[k] = (c[k] as number) / px.length;
      b.colour = c;
      b.lately = [...c];
      b.seenAtS = timeS;
    }
    // The cloth's colour: the median chromaticity and brightness of table pixels off the balls.
    const taken = new Set<number>();
    for (const b of balls) for (const p of disc(b, 1.6)) taken.add(p);
    const rs: number[] = [];
    const gs: number[] = [];
    const ys: number[] = [];
    for (let j = 0; j < heightPx; j += 3) {
      const row = rows[j];
      if (!row) continue;
      for (let i = row.from; i <= row.to; i += 3) {
        const p = j * widthPx + i;
        if (taken.has(p)) continue;
        const r = image.data[4 * p] as number;
        const gg = image.data[4 * p + 1] as number;
        const bb = image.data[4 * p + 2] as number;
        const s = r + gg + bb + 1;
        rs.push(r / s);
        gs.push(gg / s);
        ys.push(s);
      }
    }
    const median = (a: number[]) => {
      a.sort((p, q) => p - q);
      return a[Math.floor(a.length / 2)] ?? 0;
    };
    clothChroma = [median(rs), median(gs)];
    clothBright = median(ys);
    learnTableColours(image.data, taken);
    for (const b of balls) {
      const { share, colour } = showsOnCloth(b, image.data);
      b.shows = share;
      // On its way only this part of it is seen: a white ball without the underside in which the
      // cloth is mirrored.
      if (colour) b.lately = colour;
    }
  }

  /**
   * The balls' places on the first frame, refined from the frame itself: the middle of the
   * pixels near each given place that are not cloth, each pixel going to the nearest ball. The
   * places come from the photo finder (or a person) and may be a centimetre or more off; a ball
   * at rest is never measured again until it moves, so its place matters for everything after.
   */
  function refineStart(data: Uint8ClampedArray, which: readonly Ball[]) {
    for (const radii of REFINE_RADII) {
      const views = balls.map((b) => view(b, b.radiusM));
      balls.forEach((b, i) => {
        const v = views[i];
        if (!v || !which.includes(b)) return;
        const r = v.radius * radii;
        let su = 0;
        let sv = 0;
        let n = 0;
        const u0 = Math.max(0, Math.floor(v.centre.u - r));
        const u1 = Math.min(widthPx - 1, Math.ceil(v.centre.u + r));
        const v0 = Math.max(0, Math.floor(v.centre.v - r));
        const v1 = Math.min(heightPx - 1, Math.ceil(v.centre.v + r));
        for (let j = v0; j <= v1; j++) {
          for (let k = u0; k <= u1; k++) {
            const u = k + 0.5;
            const w = j + 0.5;
            const d = (u - v.centre.u) ** 2 + (w - v.centre.v) ** 2;
            if (d > r * r) continue;
            // Nearest ball only, so a neighbour's pixels do not pull this ball towards it.
            const nearest = views.every(
              (o, m) => m === i || !o || (u - o.centre.u) ** 2 + (w - o.centre.v) ** 2 >= d,
            );
            if (!nearest || clothLike(data, j * widthPx + k)) continue;
            su += u;
            sv += w;
            n++;
          }
        }
        // Too few pixels: a ball of the cloth's own colour, or none there. Keep the given place.
        if (n < 0.5 * Math.PI * v.radius * v.radius) return;
        const at = imageToTableAtHeight(camera, { u: su / n, v: sv / n }, b.radiusM);
        if (at && Math.hypot(at.x - b.x, at.y - b.y) <= 2 * b.radiusM) {
          b.x = at.x;
          b.y = at.y;
        }
      });
    }
  }

  /** Whether the camera has moved enough to matter: some corner of the table's rows shifts. */
  const movesTable = (h: Mat3): boolean =>
    [0, Math.floor(rows.length / 2), rows.length - 1].some((j) =>
      [0, widthPx].some((u) => {
        const p = tableToImage(h, { x: u, y: j });
        return Math.hypot(p.u - u, p.v - j) > STILL_PX;
      }),
    );

  /**
   * The frame as the first frame's camera would have shown it, over the table; elsewhere, and
   * where this frame does not reach, the background (so nothing is seen to have changed there).
   */
  const asFirst = (image: PhotoImage, h: Mat3): Uint8ClampedArray => {
    const out = new Uint8ClampedArray(background as Uint8ClampedArray);
    const from = image.data;
    for (let j = 0; j < heightPx; j++) {
      const row = rows[j];
      if (!row || row.to < row.from) continue;
      const i0 = Math.max(0, row.from - ROW_MARGIN_PX);
      const i1 = Math.min(widthPx - 1, row.to + ROW_MARGIN_PX);
      for (let i = i0; i <= i1; i++) {
        const x = i + 0.5;
        const y = j + 0.5;
        const w = h[6] * x + h[7] * y + h[8];
        const fu = (h[0] * x + h[1] * y + h[2]) / w - 0.5;
        const fv = (h[3] * x + h[4] * y + h[5]) / w - 0.5;
        const u = Math.floor(fu);
        const v = Math.floor(fv);
        if (!(w > 0) || u < 0 || v < 0 || u >= widthPx - 1 || v >= heightPx - 1) continue;
        const a = fu - u;
        const b = fv - v;
        const p = 4 * (v * widthPx + u);
        const q = 4 * (j * widthPx + i);
        const below = p + 4 * widthPx;
        for (let c = 0; c < 3; c++) {
          out[q + c] =
            (1 - b) * ((1 - a) * (from[p + c] as number) + a * (from[p + 4 + c] as number)) +
            b * ((1 - a) * (from[below + c] as number) + a * (from[below + 4 + c] as number));
        }
      }
    }
    return out;
  };

  const colourBin = (data: Uint8ClampedArray, p: number): number =>
    ((data[4 * p] as number) >> BIN_SHIFT) * BINS * BINS +
    ((data[4 * p + 1] as number) >> BIN_SHIFT) * BINS +
    ((data[4 * p + 2] as number) >> BIN_SHIFT);

  /** Whether a colour bin is the cloth's hue (or as grey as a grey cloth), and no brighter. */
  const shadeOfCloth = (bin: number): boolean => {
    const mid = (n: number) => (n % BINS) * (1 << BIN_SHIFT) + (1 << BIN_SHIFT) / 2;
    const tint = (r: number, g: number, b: number) => {
      const y = 0.299 * r + 0.587 * g + 0.114 * b;
      return { y, cb: b - y, cr: r - y };
    };
    const [cr, cg] = clothChroma;
    const cloth = tint(cr * clothBright, cg * clothBright, (1 - cr - cg) * clothBright);
    const c = tint(mid(Math.floor(bin / (BINS * BINS))), mid(Math.floor(bin / BINS)), mid(bin));
    if (c.y > cloth.y + (1 << BIN_SHIFT)) return false;
    const strong = Math.hypot(cloth.cb, cloth.cr);
    const own = Math.hypot(c.cb, c.cr);
    if (strong < GREY_TINT) return own < 2 * GREY_TINT;
    return c.cb * cloth.cb + c.cr * cloth.cr >= SAME_HUE * strong * own;
  };

  /**
   * The colours the empty table shows on the first frame, besides the cloth's own: the shaded
   * faces of the cushions, the balls' shadows. A camera that clips a bright
   * cloth turns its shadow into another colour, which no rule about "the same colour, darker"
   * catches; but the same shadow is there on the first frame, beside the balls at rest. A
   * colour that a ball shows as well is left out, so that no ball becomes invisible, and so is
   * anything that is not a shade of the cloth (a cue or a hand over the table on that frame).
   */
  function learnTableColours(data: Uint8ClampedArray, taken: ReadonlySet<number>) {
    const count = new Float64Array(BINS ** 3);
    let total = 0;
    for (let j = 0; j < heightPx; j++) {
      const row = rows[j];
      if (!row) continue;
      for (let i = row.from; i <= row.to; i++) {
        const p = j * widthPx + i;
        if (taken.has(p)) continue;
        total++;
        const c = colourBin(data, p);
        count[c] = (count[c] as number) + 1;
      }
    }
    // Shadows lie under the balls, within the ring that was left out above.
    for (const b of balls) {
      const own = new Set(disc(b, 1.15));
      for (const p of disc(b, 1.6)) {
        if (own.has(p)) continue;
        const c = colourBin(data, p);
        count[c] = (count[c] as number) + 1;
        total++;
      }
    }
    tableColours = new Uint8Array(BINS ** 3);
    for (let c = 0; c < count.length; c++) {
      if ((count[c] as number) >= TABLE_COLOUR_SHARE * total && shadeOfCloth(c)) {
        tableColours[c] = 1;
      }
    }
    for (const b of balls) {
      const px = disc(b, 0.9);
      const mine = new Map<number, number>();
      for (const p of px) {
        const c = colourBin(data, p);
        mine.set(c, (mine.get(c) ?? 0) + 1);
      }
      for (const [c, n] of mine) if (n >= BALL_COLOUR_SHARE * px.length) tableColours[c] = 0;
    }
  }

  /** The pixel differs from the background, other than by a shadow on the cloth. */
  const changed = (data: Uint8ClampedArray, p: number): boolean => {
    const bg = background as Uint8ClampedArray;
    let differs = false;
    let kSum = 0;
    let kMin = Number.POSITIVE_INFINITY;
    let kMax = Number.NEGATIVE_INFINITY;
    for (let c = 0; c < 3; c++) {
      const f = data[4 * p + c] as number;
      const b = bg[4 * p + c] as number;
      if (Math.abs(f - b) > options.diffLevel) differs = true;
      const k = (f + 1) / (b + 1);
      kSum += k;
      if (k < kMin) kMin = k;
      if (k > kMax) kMax = k;
    }
    if (!differs) return false;
    // A shadow falls on the cloth; a ball that gives way to something darker has gone.
    if (!tableLike(bg, p)) return true;
    const k = kSum / 3;
    const shadow = k >= SHADOW_MIN && k <= SHADOW_MAX && kMax - kMin <= SHADOW_SPREAD * 3;
    return !shadow;
  };

  const clothLike = (data: Uint8ClampedArray, p: number): boolean => {
    const r = data[4 * p] as number;
    const g = data[4 * p + 1] as number;
    const b = data[4 * p + 2] as number;
    const s = r + g + b + 1;
    if (s < clothBright * CLOTH_BRIGHT_MIN || s > clothBright * CLOTH_BRIGHT_MAX) return false;
    const dr = r / s - clothChroma[0];
    const dg = g / s - clothChroma[1];
    return Math.sqrt(dr * dr + dg * dg) <= CLOTH_CHROMA;
  };

  /** Cloth, or another colour of the empty table (a shaded cushion, a shadow). */
  const tableLike = (data: Uint8ClampedArray, p: number): boolean =>
    clothLike(data, p) || tableColours[colourBin(data, p)] === 1;

  /**
   * What a pixel says about a ball being there. Sure: it differs from the empty table in a way
   * neither a shadow nor cloth coming back into view explains, or is far brighter than the cloth. Doubtful: it differs, but shows
   * a shade the table also has. That is a shadow, or the underside of a pale ball, which mirrors
   * the cloth; a ball is made of both, a shadow of the second kind only.
   */
  const evidenceAt = (data: Uint8ClampedArray, p: number): number => {
    const bg = background as Uint8ClampedArray;
    let differs = false;
    for (let c = 0; c < 3; c++) {
      const d = (data[4 * p + c] as number) - (bg[4 * p + c] as number);
      if (d > options.diffLevel || -d > options.diffLevel) differs = true;
    }
    if (!differs) return 0;
    if (changed(data, p) && !tableLike(data, p)) return SURE;
    if (!tableLike(bg, p)) return 0;
    // Brighter than the cloth ever is here: a pale ball on a grey cloth, whose hue it shares.
    const now = (data[4 * p] as number) + (data[4 * p + 1] as number) + (data[4 * p + 2] as number);
    const was = (bg[4 * p] as number) + (bg[4 * p + 1] as number) + (bg[4 * p + 2] as number);
    return now > BRIGHTER * Math.max(was, clothBright) ? SURE : DOUBTFUL;
  };

  /** Copies the frame into the background over a ball's place (it now shows what is there). */
  const refresh = (data: Uint8ClampedArray, at: { x: number; y: number }, r: number) => {
    const bg = background as Uint8ClampedArray;
    const ghost = { ...at, radiusM: r } as Ball;
    for (const p of disc(ghost, REFRESH_RADII)) {
      for (let c = 0; c < 4; c++) bg[4 * p + c] = data[4 * p + c] as number;
    }
  };

  /**
   * Takes a ball that leaves its place out of the background: the cloth it stood on is filled in
   * from the cloth around it. Until its place is seen empty (`emptyAt`) this is a guess, but a
   * far better one than the ball: whatever comes there next is compared with cloth.
   */
  const takeOut = (b: Ball) => {
    const bg = background as Uint8ClampedArray;
    const v = view(b, b.radiusM);
    if (!v) return;
    const others = balls.flatMap((o) => {
      const at = o !== b && o.state === "rest" ? view(o, o.radiusM) : undefined;
      return at ? [at] : [];
    });
    const near = (u: number, w: number, radii: number): boolean =>
      others.some((o) => Math.hypot(u - o.centre.u, w - o.centre.v) <= radii * o.radius);
    const ring: { u: number; v: number; colour: number[] }[] = [];
    for (let k = 0; k < RING_SPOTS; k++) {
      const angle = (2 * Math.PI * k) / RING_SPOTS;
      const u = v.centre.u + RING_RADII * v.radius * Math.cos(angle);
      const w = v.centre.v + RING_RADII * v.radius * Math.sin(angle);
      const i = Math.floor(u);
      const j = Math.floor(w);
      if (i < 0 || j < 0 || i >= widthPx || j >= heightPx || near(u, w, REFRESH_RADII)) continue;
      const p = j * widthPx + i;
      if (!tableLike(bg, p)) continue;
      ring.push({ u, v: w, colour: [0, 1, 2].map((c) => bg[4 * p + c] as number) });
    }
    if (ring.length === 0) return;
    for (const p of disc(b, REFRESH_RADII)) {
      const u = (p % widthPx) + 0.5;
      const w = Math.floor(p / widthPx) + 0.5;
      if (near(u, w, 1)) continue;
      let sum = 0;
      const colour = [0, 0, 0];
      for (const r of ring) {
        const weight = 1 / ((r.u - u) ** 2 + (r.v - w) ** 2 + 1);
        sum += weight;
        for (let c = 0; c < 3; c++) {
          colour[c] = (colour[c] as number) + weight * (r.colour[c] as number);
        }
      }
      for (let c = 0; c < 3; c++) bg[4 * p + c] = (colour[c] as number) / sum;
    }
  };

  /**
   * How much of a ball shows on this cloth. A blue ball on blue cloth is mostly taken for the
   * cloth, in its shade or its light: such a ball is known by the little of it that is not, whose
   * colour is given too.
   */
  const showsOnCloth = (
    b: Ball,
    data: Uint8ClampedArray,
  ): { share: number; colour?: [number, number, number] } => {
    const bg = background as Uint8ClampedArray;
    const px = disc(b, REFRESH_RADII);
    const before = px.map((p) => [0, 1, 2].map((c) => bg[4 * p + c] as number));
    takeOut(b);
    let weight = 0;
    const own = disc(b, 0.95);
    const colour: [number, number, number] = [0, 0, 0];
    let n = 0;
    for (const p of own) {
      const kind = evidenceAt(data, p);
      weight += kind;
      if (kind === 0) continue;
      n++;
      for (let c = 0; c < 3; c++) colour[c] = (colour[c] as number) + (data[4 * p + c] as number);
    }
    px.forEach((p, k) => {
      for (let c = 0; c < 3; c++) bg[4 * p + c] = before[k]?.[c] as number;
    });
    if (own.length === 0) return { share: 1 };
    const share = weight / (SURE * own.length);
    if (n < MIN_BLOB_SHARE * own.length) return { share };
    return { share, colour: colour.map((c) => c / n) as [number, number, number] };
  };

  /**
   * Whether a place a ball left shows the empty table and nothing else, as far as `refresh`
   * would copy it: no ball that has come there or beside it, no cue, no hand.
   */
  const emptyAt = (at: { x: number; y: number }, r: number): boolean => {
    const px = disc({ ...at, radiusM: r } as Ball, REFRESH_RADII);
    let n = 0;
    for (const p of px) if ((evidence[p] as number) >= SURE) n++;
    return n <= LITTLE_SHARE * px.length;
  };

  /** Blobs of evidence pixels on the table; also fills `sums` for `filled`. */
  function blobs(data: Uint8ClampedArray): Blob[] {
    for (let j = 0; j < heightPx; j++) {
      const row = rows[j];
      if (!row || row.to < row.from) continue;
      const base = SUMS * j * (widthPx + 1);
      let weight = 0;
      let n = 0;
      let r = 0;
      let g = 0;
      let b = 0;
      for (let i = row.from; i <= row.to; i++) {
        const p = j * widthPx + i;
        const kind = evidenceAt(data, p);
        evidence[p] = kind;
        weight += kind;
        if (kind !== 0) {
          n++;
          r += data[4 * p] as number;
          g += data[4 * p + 1] as number;
          b += data[4 * p + 2] as number;
        }
        const at = base + SUMS * (i + 1);
        sums[at] = weight;
        sums[at + 1] = r;
        sums[at + 2] = g;
        sums[at + 3] = b;
        sums[at + 4] = n;
      }
    }
    const out: Blob[] = [];
    const stack: number[] = [];
    for (let p = 0; p < evidence.length; p++) {
      if (evidence[p] !== SURE) continue;
      evidence[p] = IN_BLOB;
      stack.push(p);
      const blob: Blob = {
        pixels: [],
        sumU: 0,
        sumV: 0,
        colour: [0, 0, 0],
        minU: widthPx,
        maxU: 0,
        minV: heightPx,
        maxV: 0,
      };
      while (stack.length > 0) {
        const q = stack.pop() as number;
        const u = q % widthPx;
        const v = (q - u) / widthPx;
        blob.pixels.push(q);
        blob.sumU += u + 0.5;
        blob.sumV += v + 0.5;
        for (let c = 0; c < 3; c++)
          blob.colour[c] = (blob.colour[c] as number) + (data[4 * q + c] as number);
        if (u < blob.minU) blob.minU = u;
        if (u > blob.maxU) blob.maxU = u;
        if (v < blob.minV) blob.minV = v;
        if (v > blob.maxV) blob.maxV = v;
        const nbrs = [
          u > 0 ? q - 1 : -1,
          u < widthPx - 1 ? q + 1 : -1,
          v > 0 ? q - widthPx : -1,
          v < heightPx - 1 ? q + widthPx : -1,
        ];
        for (const n of nbrs) {
          if (n >= 0 && evidence[n] === SURE) {
            evidence[n] = IN_BLOB;
            stack.push(n);
          }
        }
      }
      const n = blob.pixels.length;
      for (let c = 0; c < 3; c++) blob.colour[c] = (blob.colour[c] as number) / n;
      out.push(blob);
    }
    return out;
  }

  /**
   * How much of a disc is evidence (of the part in the picture; doubtful pixels count half), and
   * the mean colour of its evidence.
   */
  const filled = (
    c: ImagePoint,
    r: number,
  ): { share: number; colour: [number, number, number] } => {
    let total = 0;
    let weight = 0;
    let n = 0;
    let red = 0;
    let green = 0;
    let blue = 0;
    const j0 = Math.max(0, Math.ceil(c.v - r - 0.5));
    const j1 = Math.min(heightPx - 1, Math.floor(c.v + r - 0.5));
    for (let j = j0; j <= j1; j++) {
      const dv = j + 0.5 - c.v;
      const half = Math.sqrt(Math.max(0, r * r - dv * dv));
      const i0 = Math.max(0, Math.ceil(c.u - half - 0.5));
      const i1 = Math.min(widthPx - 1, Math.floor(c.u + half - 0.5));
      if (i1 < i0) continue;
      total += i1 - i0 + 1;
      const row = rows[j];
      if (!row) continue;
      // Evidence is only inside the table's rows.
      const a = Math.max(i0, row.from);
      const b = Math.min(i1, row.to);
      if (b < a) continue;
      const base = SUMS * j * (widthPx + 1);
      const from = base + SUMS * a;
      const to = base + SUMS * (b + 1);
      weight += (sums[to] as number) - (sums[from] as number);
      n += (sums[to + 4] as number) - (sums[from + 4] as number);
      red += (sums[to + 1] as number) - (sums[from + 1] as number);
      green += (sums[to + 2] as number) - (sums[from + 2] as number);
      blue += (sums[to + 3] as number) - (sums[from + 3] as number);
    }
    return {
      share: total > 0 ? weight / (SURE * total) : 0,
      colour: n > 0 ? [red / n, green / n, blue / n] : [0, 0, 0],
    };
  };

  /**
   * How far a seen colour is from a ball's, allowing for a streak: while the shutter is open a
   * fast ball covers each point of its way only for a while, and the rest of the time the cloth
   * shows. `least` is the least share of the time the ball can have been there. The colour it
   * was just seen in will do as well: light and reflections differ from place to place.
   */
  const ballGap = (seen: readonly number[], b: Ball, least: number): number => {
    const cloth = [
      clothBright * clothChroma[0],
      clothBright * clothChroma[1],
      clothBright * (1 - clothChroma[0] - clothChroma[1]),
    ];
    let along = 0;
    let length = 0;
    for (let c = 0; c < 3; c++) {
      const d = (b.colour[c] as number) - (cloth[c] as number);
      along += d * ((seen[c] as number) - (cloth[c] as number));
      length += d * d;
    }
    const share = length > 0 ? Math.max(least, Math.min(1, along / length)) : 1;
    return Math.min(
      colourGap(
        seen,
        cloth.map((v, c) => v + share * ((b.colour[c] as number) - v)),
      ),
      colourGap(seen, b.lately),
    );
  };
  /** The least share of the time a ball covers a point of its way of this length, pixels. */
  const coverOf = (radiusPx: number, wayPx: number): number =>
    Math.max(LEAST_COVER, Math.min(1, (2 * radiusPx) / (radiusPx + wayPx)));

  /** The share of its disc a ball must fill: less for one that hardly shows on this cloth. */
  const leastFilled = (b: Ball): number => Math.min(LEAST_FILLED, LEAST_OF_SHOWN * b.shows);

  const apart = (a: ImagePoint, b: ImagePoint): number => Math.hypot(a.u - b.u, a.v - b.v);

  const colourGap = (a: readonly number[], b: readonly number[]): number =>
    (Math.abs((a[0] as number) - (b[0] as number)) +
      Math.abs((a[1] as number) - (b[1] as number)) +
      Math.abs((a[2] as number) - (b[2] as number))) /
    765;

  /** Spread (standard deviation) of a blob's pixels across its narrow side. */
  const thickness = (blob: Blob): number => {
    const n = blob.pixels.length;
    const cu = blob.sumU / n;
    const cv = blob.sumV / n;
    let uu = 0;
    let uv = 0;
    let vv = 0;
    for (const q of blob.pixels) {
      const u = (q % widthPx) + 0.5 - cu;
      const v = Math.floor(q / widthPx) + 0.5 - cv;
      uu += (u * u) / n;
      uv += (u * v) / n;
      vv += (v * v) / n;
    }
    return Math.sqrt(Math.max(0, (uu + vv) / 2 - Math.sqrt(((uu - vv) / 2) ** 2 + uv * uv)));
  };

  /** A box in the picture round every place within `gate` metres of a place on the table. */
  const boxWithin = (p: { x: number; y: number }, gate: number, radiusM: number) => {
    const all = { minU: -Infinity, maxU: Infinity, minV: -Infinity, maxV: Infinity };
    const box = { minU: Infinity, maxU: -Infinity, minV: Infinity, maxV: -Infinity };
    for (const x of [p.x - gate, p.x + gate]) {
      for (const y of [p.y - gate, p.y + gate]) {
        const c = projectPoint(camera, { x, y, z: radiusM });
        // Partly behind the camera: no box.
        if (!c) return all;
        box.minU = Math.min(box.minU, c.u);
        box.maxU = Math.max(box.maxU, c.u);
        box.minV = Math.min(box.minV, c.v);
        box.maxV = Math.max(box.maxV, c.v);
      }
    }
    return box;
  };

  /**
   * Where in a blob a ball could be: the middle of the blob when it is nothing but a ball or
   * its streak; the middle of the part as wide as a ball when something thin (a cue, a shadow)
   * is joined to it; inside something large, the full disc of the ball's own colour nearest to
   * where the ball is expected. Undefined when no disc of the ball's size is filled.
   */
  const placeIn = (
    b: Ball,
    blob: Blob,
    pred: { x: number; y: number },
    gate: number,
    /** The longest streak it can draw in a frame, pixels. */
    streakPx: number,
  ): Place | undefined => {
    const n = blob.pixels.length;
    const middle = { u: blob.sumU / n, v: blob.sumV / n };
    const onTable = imageToTableAtHeight(camera, middle, b.radiusM);
    const near = view(onTable ?? pred, b.radiusM) ?? view(pred, b.radiusM);
    if (!near) return undefined;
    const step = Math.max(1, FILL_STEP * near.radius);
    const least = leastFilled(b);
    const cover = coverOf(near.radius, streakPx);
    // The middle of a ball that hardly shows can lie outside what is seen of it.
    const over = least < LEAST_FILLED ? near.radius : 0;
    const spots = new Map<number, Spot>();
    let best: Spot | undefined;
    const u0 = blob.minU + 0.5 - over;
    const v0 = blob.minV + 0.5 - over;
    const columns = Math.floor((blob.maxU + 0.5 + over - u0) / step) + 1;
    const lines = Math.floor((blob.maxV + 0.5 + over - v0) / step) + 1;
    // Only the part of the blob within reach: an arm can be a hundred times the size of a ball.
    const box = boxWithin(pred, gate, b.radiusM);
    const i0 = Math.max(0, Math.floor((box.minU - u0) / step));
    const i1 = Math.min(columns - 1, Math.ceil((box.maxU - u0) / step));
    const j0 = Math.max(0, Math.floor((box.minV - v0) / step));
    const j1 = Math.min(lines - 1, Math.ceil((box.maxV - v0) / step));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const u = u0 + i * step;
        const v = v0 + j * step;
        const at = imageToTableAtHeight(camera, { u, v }, b.radiusM);
        if (!at) continue;
        const d = Math.hypot(at.x - pred.x, at.y - pred.y);
        if (d > gate) continue;
        const r = apparentRadiusPx(camera, { x: at.x, y: at.y, z: b.radiusM }, b.radiusM);
        if (!r) continue;
        const { share, colour } = filled({ u, v }, r);
        if (share < least) continue;
        const gap = ballGap(colour, b, cover);
        const cost = 0.5 * (d / gate) + SPOT_COLOUR_WEIGHT * gap + (1 - share);
        const spot = { i, j, u, v, share, colour, gap, cost };
        spots.set(j * columns + i, spot);
        if (!best || cost < best.cost) best = spot;
      }
    }
    if (!best) return undefined;
    // What belongs together with the best spot: as well filled, of the same colour, and joined
    // to it. Two balls that touch are told apart here by their colours.
    const top = best;
    const core: Spot[] = [top];
    spots.delete(top.j * columns + top.i);
    for (const from of core) {
      for (let j = from.j - 1; j <= from.j + 1; j++) {
        for (let i = from.i - 1; i <= from.i + 1; i++) {
          if (i < 0 || i >= columns) continue;
          const p = spots.get(j * columns + i);
          if (!p || p.share < 0.9 * top.share) continue;
          if (colourGap(p.colour, top.colour) > TWO_COLOURS) continue;
          spots.delete(j * columns + i);
          core.push(p);
        }
      }
    }
    // The core's direction and width: a ball gives a spot, a streak a line of them.
    let cu = 0;
    let cv = 0;
    for (const p of core) {
      cu += p.u / core.length;
      cv += p.v / core.length;
    }
    let uu = 0;
    let uv = 0;
    let vv = 0;
    for (const p of core) {
      uu += (p.u - cu) ** 2 / core.length;
      uv += ((p.u - cu) * (p.v - cv)) / core.length;
      vv += (p.v - cv) ** 2 / core.length;
    }
    const across = Math.sqrt(
      Math.max(0, (uu + vv) / 2 - Math.sqrt(((uu - vv) / 2) ** 2 + uv * uv)),
    );
    const R = near.radius;
    const angle = 0.5 * Math.atan2(2 * uv, uu - vv);
    const du = Math.cos(angle);
    const dv = Math.sin(angle);
    let from = 0;
    let to = 0;
    for (const p of core) {
      const t = (p.u - cu) * du + (p.v - cv) * dv;
      from = Math.min(from, t);
      to = Math.max(to, t);
    }
    // A ball, or its streak; a line longer than its streak can be is more than one ball.
    const thin = across <= CORE_WIDTH * R;
    if (thin && to - from <= STREAK_SLACK * streakPx + R) {
      // Nothing but a ball or its streak, and all of it seen: its middle is the blob's.
      let kept = 0;
      for (const q of blob.pixels) {
        const u = (q % widthPx) + 0.5 - cu;
        const v = Math.floor(q / widthPx) + 0.5 - cv;
        const t = Math.max(from, Math.min(to, u * du + v * dv));
        if (Math.hypot(u - t * du, v - t * dv) <= BALL_EDGE * R) kept++;
      }
      if (kept >= ALL_BALL * n && thickness(blob) >= ALL_SEEN * (R / 2)) {
        return { at: middle, inside: false, clean: true };
      }
      // Otherwise the middle of the evidence, sure or doubtful, under the ball or its streak.
      let at = { u: cu, v: cv };
      for (let pass = 0; pass < 3; pass++) {
        let su = 0;
        let sv = 0;
        let m = 0;
        const reach = R + Math.max(-from, to);
        for (
          let j = Math.max(0, Math.floor(at.v - reach));
          j <= Math.min(heightPx - 1, Math.ceil(at.v + reach));
          j++
        ) {
          for (
            let i = Math.max(0, Math.floor(at.u - reach));
            i <= Math.min(widthPx - 1, Math.ceil(at.u + reach));
            i++
          ) {
            if (evidence[j * widthPx + i] === 0) continue;
            const u = i + 0.5 - at.u;
            const v = j + 0.5 - at.v;
            const t = Math.max(from, Math.min(to, u * du + v * dv));
            if (Math.hypot(u - t * du, v - t * dv) > R) continue;
            su += u;
            sv += v;
            m++;
          }
        }
        if (m === 0) break;
        at = { u: at.u + su / m, v: at.v + sv / m };
      }
      return { at, inside: false, clean: false };
    }
    // Inside something large only the ball's own colour will do.
    if (!thin && top.gap > INSIDE_COLOUR) return undefined;
    return { at: { u: top.u, v: top.v }, inside: !thin, clean: false };
  };

  /**
   * Whether a ball at rest would have moved towards the ball that hit it, to be at `to` now: a
   * hit only ever pushes it away. This is what tells a cue ball that stopped from the ball it
   * sent off when both are pale or far away.
   */
  const towardsPusher = (b: Ball, to: { x: number; y: number }, dt: number): boolean => {
    let nearest = HIT_RADII * b.radiusM;
    let from: Ball | undefined;
    for (const o of balls) {
      if (o.state !== "moving" && o.state !== "hidden") continue;
      // The closest it came to the ball, on its way since the last frame.
      const vv = (o.vx * o.vx + o.vy * o.vy) * dt * dt;
      const along = ((b.x - o.x) * o.vx + (b.y - o.y) * o.vy) * dt;
      const share = vv > 0 ? Math.max(0, Math.min(1.2, along / vv)) : 0;
      const d = Math.hypot(o.x + share * o.vx * dt - b.x, o.y + share * o.vy * dt - b.y);
      if (d < nearest) {
        nearest = d;
        from = o;
      }
    }
    return from !== undefined && (to.x - b.x) * (b.x - from.x) + (to.y - b.y) * (b.y - from.y) < 0;
  };

  /** Whether some part of the blob's bounding box may be within `gate` metres of a place. */
  const reaches = (blob: Blob, b: Ball, pred: { x: number; y: number }, gate: number): boolean => {
    const c = view(pred, b.radiusM)?.centre;
    if (!c) return false;
    const u = Math.max(blob.minU, Math.min(blob.maxU + 1, c.u));
    const v = Math.max(blob.minV, Math.min(blob.maxV + 1, c.v));
    const at = imageToTableAtHeight(camera, { u, v }, b.radiusM);
    return at !== undefined && Math.hypot(at.x - pred.x, at.y - pred.y) <= 1.5 * gate;
  };

  /** The most pixels a blob can have that is this ball, or its streak, and hardly anything else. */
  const largestAlone = (b: Ball, blob: Blob, streakPx: number): number => {
    const n = blob.pixels.length;
    const at = imageToTableAtHeight(camera, { u: blob.sumU / n, v: blob.sumV / n }, b.radiusM);
    const r = BALL_EDGE * ((at && view(at, b.radiusM)?.radius) ?? 0);
    return (Math.PI * r * r + 2 * r * (STREAK_SLACK * streakPx + r)) / ALL_BALL;
  };

  /** When a ball was last seen (its first frame for a ball that has not moved yet). */
  const lastSeenT = (b: Ball): number => b.seenAtS;

  /** A hidden ball moves on as predicted, slowing, and bouncing off the cushions. */
  const coast = (b: Ball, dt: number) => {
    const speed = Math.hypot(b.vx, b.vy);
    const k = speed > 0 ? Math.max(0, speed - HIDDEN_DECEL * dt) / speed : 0;
    b.vx *= k;
    b.vy *= k;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    const r = b.radiusM;
    if (b.x < r) {
      b.x = r;
      b.vx = Math.abs(b.vx) * HIDDEN_BOUNCE;
    } else if (b.x > W - r) {
      b.x = W - r;
      b.vx = -Math.abs(b.vx) * HIDDEN_BOUNCE;
    }
    if (b.y < r) {
      b.y = r;
      b.vy = Math.abs(b.vy) * HIDDEN_BOUNCE;
    } else if (b.y > L - r) {
      b.y = L - r;
      b.vy = -Math.abs(b.vy) * HIDDEN_BOUNCE;
    }
  };

  const pottedNear = (b: Ball): boolean =>
    pockets.some((c) => Math.hypot(b.x - c.x, b.y - c.y) <= c.radiusM + 2 * b.radiusM);

  function snapshot(timeS: number, seen: Map<Ball, ImagePoint>, moved?: Mat3): TrackedFrame {
    return {
      timeS,
      ...(moved ? { view: moved } : {}),
      balls: balls.map((b) => {
        const at = seen.get(b);
        return {
          id: b.id,
          kind: b.kind,
          state: b.state,
          x: b.x,
          y: b.y,
          vx: b.vx,
          vy: b.vy,
          ...(at ? { seen: moved ? tableToImage(moved, { x: at.u, y: at.v }) : at } : {}),
          ...(b.stoppedAtS === undefined ? {} : { stoppedAtS: b.stoppedAtS }),
        };
      }),
    };
  }

  return {
    push(image, timeS) {
      if (!background) {
        setup(image, timeS);
        return snapshot(timeS, new Map());
      }
      const dt = Math.max(1e-6, timeS - lastT);
      lastT = timeS;
      const moved = (steady as Steady).follow(image);
      const shift = movesTable(moved.toFrame) ? moved.toFrame : undefined;
      if (!moved.sure) {
        // The table was not recognised in this frame (a jolt, someone in front of the camera):
        // it says nothing about any ball. Moving balls carry on as predicted.
        for (const b of balls) {
          if (b.state !== "moving" && b.state !== "hidden") continue;
          coast(b, dt);
          b.state = "hidden";
          if (timeS - b.seenAtS > options.lostAfterS) {
            b.state = "lost";
            b.stoppedAtS = b.seenAtS;
            b.vx = 0;
            b.vy = 0;
          }
        }
        return snapshot(timeS, new Map(), shift);
      }
      const data = shift ? asFirst(image, shift) : image.data;

      // Which balls to look for: those moving or hidden, and resting ones whose place changed.
      const wanted: Ball[] = [];
      for (const b of balls) {
        if (b.state === "pocketed" && timeS - b.seenAtS > RATTLE_S) continue;
        if (b.state === "rest") {
          const px = disc(b, 0.8);
          let n = 0;
          let cloth = 0;
          for (const p of px) {
            if (!changed(data, p)) continue;
            n++;
            if (tableLike(data, p)) cloth++;
          }
          if (px.length === 0 || n < UNCOVERED_SHARE * px.length) {
            delete b.disturbedAtS;
            delete b.goneAtS;
            continue;
          }
          b.disturbedAtS ??= timeS - dt;
          // A cue, a hand or another ball in front of it also changes its place, but only a ball
          // that has left shows cloth there.
          if (cloth < UNCOVERED_SHARE * px.length) continue;
          b.goneAtS ??= timeS - dt;
        }
        wanted.push(b);
      }
      const seen = new Map<Ball, ImagePoint>();
      if (wanted.length === 0) return snapshot(timeS, seen, shift);

      const found = blobs(data);
      // The smallest disc a ball can show on this table: the farthest corner, smallest ball.
      const farDiscPx = Math.min(
        ...[
          { x: 0, y: 0 },
          { x: W, y: 0 },
          { x: W, y: L },
          { x: 0, y: L },
        ].map((p) => {
          const v = view(p, smallestR);
          return v ? Math.PI * v.radius * v.radius : Number.POSITIVE_INFINITY;
        }),
      );

      // Candidate matches: each wanted ball with each blob near its prediction.
      const matches: Candidate[] = [];
      for (const b of wanted) {
        const moving = b.state === "moving" || b.state === "hidden";
        const pred = { x: b.x + b.vx * dt, y: b.y + b.vy * dt };
        const speed = Math.hypot(b.vx, b.vy);
        // A resting ball may have left while something hid its place: count from then.
        const awayS = b.state === "rest" ? timeS - (b.disturbedAtS ?? timeS - dt) : dt;
        const travel = moving ? speed * dt : options.maxSpeedMps * Math.min(awayS, FIRST_SEARCH_S);
        const hiddenFor = b.state === "hidden" ? timeS - b.seenAtS : 0;
        const gate =
          b.state === "lost" || b.state === "pocketed"
            ? b.state === "lost"
              ? Math.hypot(W, L)
              : RATTLE_SEARCH_M
            : GATE_TRAVEL * travel +
              GATE_RADII * b.radiusM +
              (moving ? 0 : travel) +
              HIDDEN_WIDEN_MPS * hiddenFor;
        const ref = view(pred, b.radiusM);
        if (!ref) continue;
        const gatePx = (gate / b.radiusM) * ref.radius;
        // Seen from low down a pixel is centimetres along the line of sight, and a few pixels of
        // error look like a long way: a place is as near as the table or the picture says.
        const offBy = (
          seenAt: ImagePoint,
          at: { x: number; y: number },
          from: { x: number; y: number },
          reach: number,
        ) =>
          Math.min(
            Math.hypot(at.x - from.x, at.y - from.y) / reach,
            apart(seenAt, ref.centre) / gatePx,
          );
        const area = Math.PI * ref.radius * ref.radius;
        const travelPx = (travel / b.radiusM) * ref.radius;
        found.forEach((blob, k) => {
          const n = blob.pixels.length;
          const smallest = MIN_BLOB_SHARE * Math.min(1, leastFilled(b) / LEAST_FILLED);
          if (n < smallest * Math.min(area, farDiscPx)) return;
          if (!reaches(blob, b, pred, gate)) return;
          // A lost ball is only taken up again on its own, never in something large.
          if (b.state === "lost" && n > largestAlone(b, blob, travelPx)) return;
          const place = placeIn(b, blob, pred, gate, travelPx);
          if (!place) return;
          const at = imageToTableAtHeight(camera, place.at, b.radiusM);
          if (!at) return;
          // The search is wide, but no ball is struck harder than the fastest one: something
          // farther off than that takes it since its place last looked the same is not this ball.
          const mostM = options.maxSpeedMps * awayS + GATE_RADII * b.radiusM;
          if (b.state === "rest" && Math.hypot(at.x - b.x, at.y - b.y) > mostM) return;
          const { colour } = filled(place.at, ref.radius);
          const colourDiff = ballGap(colour, b, coverOf(ref.radius, travelPx));
          if (colourDiff > (b.state === "pocketed" ? INSIDE_COLOUR : MOST_COLOUR)) return;
          const cost =
            offBy(place.at, at, pred, gate) +
            Math.min(MOST_COLOUR_COST, COLOUR_WEIGHT * colourDiff) +
            (b.state === "rest" && towardsPusher(b, at, dt) ? BACKWARDS_COST : 0);
          // A lost ball can turn up anywhere, so it has to be seen clearly.
          if (b.state === "lost" && !(place.clean && colourDiff <= CLEAR_COLOUR)) return;
          // A resting ball's first move, or a lost ball found again: a ball on its own (not a
          // hand or an arm) and not a doubtful one.
          if (!moving && (place.inside || cost > MOST_FIRST_COST)) return;
          matches.push({
            ball: balls.indexOf(b),
            blob: k,
            cost,
            clean: place.clean,
            at: place.at,
            radiusPx: ref.radius,
            colour,
            expectedPx: area + 2 * ref.radius * (moving ? travelPx : 0),
          });
        });
      }
      // Balls that move, or have left their place, are placed together; then balls that were
      // lost or taken as potted may take what is left.
      const owners = new Map<number, Ball[]>();
      const placed = new Map<Ball, Candidate>();
      const blobPx = found.map((blob) => blob.pixels.length);
      const gone = (m: Candidate) => {
        const { state } = balls[m.ball] as Ball;
        return state === "lost" || state === "pocketed";
      };
      const first = assign(
        matches.filter((m) => !gone(m)),
        blobPx,
      );
      const free = matches.filter(
        (m) =>
          gone(m) &&
          [...first.values()].every(
            (o) => o.blob !== m.blob && apart(o.at, m.at) >= Math.min(o.radiusPx, m.radiusPx),
          ),
      );
      for (const m of [...first.values(), ...assign(free, blobPx).values()] as Candidate[]) {
        const ball = balls[m.ball] as Ball;
        owners.set(m.blob, [...(owners.get(m.blob) ?? []), ball]);
        placed.set(ball, m);
      }

      // Where each ball is: the middle of its blob, or of its share of a shared blob.
      for (const [k, owned] of owners) {
        const blob = found[k] as Blob;
        const centres = owned.map((b) => {
          const v = view({ x: b.x + b.vx * dt, y: b.y + b.vy * dt }, b.radiusM);
          return v
            ? { ...v.centre }
            : { u: blob.sumU / blob.pixels.length, v: blob.sumV / blob.pixels.length };
        });
        const places = owned.map((b) => placed.get(b) as Candidate);
        for (const [i, p] of places.entries()) {
          const b = owned[i] as Ball;
          if (!p.clean || owned.length > 1) continue;
          b.lately = b.lately.map((c, k) => c + COLOUR_GAIN * ((p.colour[k] as number) - c)) as [
            number,
            number,
            number,
          ];
        }
        if (places.every((p, i) => places.slice(0, i).every((o) => separate(o, p)))) {
          // One ball, or balls told apart by their colours.
          places.forEach((p, i) => (centres[i] = p.at));
        } else {
          for (let iter = 0; iter < 5; iter++) {
            const sums = centres.map(() => ({ u: 0, v: 0, n: 0 }));
            for (const q of blob.pixels) {
              const u = (q % widthPx) + 0.5;
              const v = Math.floor(q / widthPx) + 0.5;
              let best = 0;
              let bestD = Number.POSITIVE_INFINITY;
              centres.forEach((c, i) => {
                const d = (c.u - u) * (c.u - u) + (c.v - v) * (c.v - v);
                if (d < bestD) {
                  bestD = d;
                  best = i;
                }
              });
              const s = sums[best] as { u: number; v: number; n: number };
              s.u += u;
              s.v += v;
              s.n++;
            }
            sums.forEach((s, i) => {
              if (s.n > 0) centres[i] = { u: s.u / s.n, v: s.v / s.n };
            });
          }
        }
        owned.forEach((b, i) => {
          const c = centres[i] as ImagePoint;
          const at = imageToTableAtHeight(camera, c, b.radiusM);
          if (!at) return;
          const fresh = b.state !== "moving" && b.state !== "hidden";
          // A ball found again was given up somewhere else, some time ago: that says nothing
          // about how it moves now.
          const again = b.state === "lost" || b.state === "pocketed";
          // How far off its guessed place it is found says how wrong its speed was, over all the
          // time since it was last seen, not over the last frame alone.
          const awayS = Math.min(FIRST_SEARCH_S, timeS - (b.goneAtS ?? timeS));
          const sinceS = b.state === "hidden" ? timeS - lastSeenT(b) : Math.max(dt, awayS);
          let vx = again ? 0 : b.vx + (at.x - b.x - b.vx * dt) / sinceS;
          let vy = again ? 0 : b.vy + (at.y - b.y - b.vy * dt) / sinceS;
          // A ball that had left under a hand has come far in what looks like no time.
          const tooFast = Math.max(1, Math.hypot(vx, vy) / options.maxSpeedMps);
          vx /= tooFast;
          vy /= tooFast;
          if (b.state === "rest") {
            b.leftFrom = { x: b.x, y: b.y };
            takeOut(b);
          }
          if (fresh) b.recent = again ? [] : [{ t: lastSeenT(b), x: b.x, y: b.y }];
          b.vx = fresh ? vx : VELOCITY_GAIN * vx + (1 - VELOCITY_GAIN) * b.vx;
          b.vy = fresh ? vy : VELOCITY_GAIN * vy + (1 - VELOCITY_GAIN) * b.vy;
          b.x = at.x;
          b.y = at.y;
          b.seenAtS = timeS;
          b.unseenFrames = 0;
          b.state = "moving";
          delete b.stoppedAtS;
          delete b.disturbedAtS;
          delete b.goneAtS;
          b.recent.push({ t: timeS, x: at.x, y: at.y });
          seen.set(b, c);
        });
      }

      // Balls looked for and not found: hidden (moving on as predicted), potted, or lost.
      for (const b of wanted) {
        if (seen.has(b)) continue;
        // Its place changed but nothing like it moved off; or it is lost and still not found.
        if (b.state !== "moving" && b.state !== "hidden") continue;
        b.unseenFrames++;
        coast(b, dt);
        if (b.unseenFrames <= POT_FRAMES && pottedNear(b)) {
          b.state = "pocketed";
          b.stoppedAtS = b.seenAtS;
          b.vx = 0;
          b.vy = 0;
        } else if (timeS - b.seenAtS > options.lostAfterS) {
          b.state = "lost";
          b.stoppedAtS = b.seenAtS;
          b.vx = 0;
          b.vy = 0;
        } else {
          b.state = "hidden";
        }
      }

      // Balls that have stopped rest again, and become part of the background; places left
      // behind are cleaned once the ball is clear of them.
      for (const b of balls) {
        const { leftFrom } = b;
        if (
          leftFrom &&
          balls.every(
            (o) =>
              o.state === "pocketed" ||
              Math.hypot(o.x - leftFrom.x, o.y - leftFrom.y) > 3 * o.radiusM,
          ) &&
          emptyAt(leftFrom, b.radiusM)
        ) {
          refresh(data, leftFrom, b.radiusM);
          delete b.leftFrom;
        }
        if (b.state !== "moving" || !seen.has(b)) continue;
        // At rest once it has drifted less than `restMoveM` over `restWindowS`: over time and
        // between averages, so that the jitter of a centroid is not read as speed.
        const since = timeS - options.restWindowS;
        while (b.recent.length > 1 && (b.recent[1] as { t: number }).t <= since) b.recent.shift();
        const first = b.recent[0];
        if (first && first.t <= since) {
          if (driftOf(b.recent) < options.restMoveM) {
            b.state = "rest";
            b.vx = 0;
            b.vy = 0;
            b.stoppedAtS = timeS;
            b.recent = [];
            refresh(data, b, b.radiusM);
          }
        }
      }
      return snapshot(timeS, seen, shift);
    },
  };
}
