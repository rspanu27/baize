import { getBallSet, getTablePreset, makeCloth } from "@baize/tables";
import type { BallSetSpec, TableSpec } from "@baize/tables";
import { describe, expect, test } from "vitest";
import { apparentRadiusPx, projectPoint, tableToImage } from "../src/index";
import type { Camera, ImagePoint, PhotoImage } from "../src/index";
import { findShots } from "../src/video/shotTiming";
import type { ShotSpan } from "../src/video/shotTiming";
import { createSteady } from "../src/video/steady";
import { createTracker } from "../src/video/track";
import type { TrackedFrame } from "../src/video/track";
import { renderClip } from "./clip";
import type { ClipBall, ClipSpec, Occluder } from "./clip";
import { cameraOf } from "./synthetic";

/**
 * Clips as people take them (task 7.13): the phone in a hand, a cue swung over the table, light
 * that a pale ball mirrors. The first real clip of the project's owner had all three and gave
 * "no shot found".
 */

const CLOTH = "#2f7fc4";
/** The cloth as drawn beside the cue ball. */
const CLOTH_SEEN = [47, 127, 196] as const;
const table = getTablePreset("pool-9@1") as TableSpec;
const ballSet = getBallSet(table.defaultBallSetId) as BallSetSpec;
const { widthM: W, lengthM: L } = table.playingArea;
const R = ballSet.object.diameterM / 2;

/** A phone held beside a long side; `t` moves it as a hand does: a drift and a tremble. */
function handheld(t: number, amount = 1): Camera {
  const a = amount;
  const sway = (rate: number, phase: number) => Math.sin(rate * t + phase) - Math.sin(phase);
  return cameraOf({
    position: {
      x: -0.55 * W + a * (0.012 * sway(1.3, 0.4) + 0.002 * sway(17, 1)),
      y: L / 2 + a * (0.018 * sway(0.9, 1.1) + 0.002 * sway(14, 2)),
      z: 0.75 * L + a * 0.01 * sway(1.1, 0.2),
    },
    target: {
      x: W / 2 + a * (0.02 * sway(1.7, 0.3) + 0.004 * sway(19, 0.6)),
      y: L / 2 + a * (0.025 * sway(1.1, 2.2) + 0.004 * sway(16, 1.4)),
    },
    rollRad: a * 0.006 * sway(1.5, 0.9),
    focalPx: 470,
    widthPx: 640,
    heightPx: 360,
  });
}

const BALLS: ClipBall[] = [
  { id: "cue", kind: "cue", x: 0.635, y: 0.7 },
  { id: "one", kind: "1", x: 0.55, y: 1.5 },
  { id: "nine", kind: "9", x: 1.0, y: 2.2 },
  { id: "eight", kind: "8", x: 0.25, y: 0.95 },
];

const DISCS = BALLS.map((b) => ({ x: b.x, y: b.y, radiusM: R }));

function spec(extra: Partial<ClipSpec> = {}): ClipSpec {
  const [cue, one] = BALLS as [ClipBall, ClipBall];
  return {
    table,
    ballSet,
    cloth: makeCloth(CLOTH, "medium"),
    balls: BALLS,
    shot: {
      cueBallId: "cue",
      aimAngleRad: Math.atan2(one.y - cue.y, one.x - cue.x) + 0.03,
      speedMps: 2,
      tipOffset: { side: 0, vertical: 0 },
    },
    camera: handheld(0),
    look: { cloth: CLOTH, noise: 2, seed: 5 },
    fps: 30,
    leadInS: 0.7,
    tailS: 0.4,
    blurSamples: 4,
    ...extra,
  };
}

interface Run {
  frames: TrackedFrame[];
  shots: ShotSpan[];
  /** Errors of moving balls, metres; share of visible balls within two radii. */
  moving: number[];
  within: number;
  /** Largest distance between a ball's centre in the picture and where `view` puts it, pixels. */
  worstViewPx: number;
  strikeIndex: number;
}

function run(
  s: ClipSpec,
  touch: (image: PhotoImage, centre: (id: string) => ImagePoint, r: number) => void = () =>
    undefined,
): Run {
  const clip = renderClip(s);
  const first = clip.truth(0);
  const tracker = createTracker(table, ballSet, s.camera, first.balls);
  const out: Run = {
    frames: [],
    shots: [],
    moving: [],
    within: 0,
    worstViewPx: 0,
    strikeIndex: Math.floor(clip.strikeS * s.fps),
  };
  let visible = 0;
  for (let i = 0; i < clip.frameCount; i++) {
    const { image, truth } = clip.frame(i);
    const ball = (id: string) => truth.balls.find((b) => b.id === id);
    touch(image, (id) => ball(id)?.centre ?? { u: -99, v: -99 }, ball("cue")?.radiusPx ?? 0);
    const f = tracker.push(image, truth.timeS);
    out.frames.push(f);
    for (const t of truth.balls) {
      if (t.pocketed || t.hidden > 0.5) continue;
      const got = f.balls.find((b) => b.id === t.id);
      if (!got) throw new Error(`no ${t.id}`);
      const d = Math.hypot(got.x - t.x, got.y - t.y);
      visible++;
      if (d <= 2 * R && got.state !== "lost" && got.state !== "pocketed") out.within++;
      if (t.moving) out.moving.push(d);
      const at = projectPoint(s.camera, { x: t.x, y: t.y, z: R });
      if (at) {
        const q = f.view ? tableToImage(f.view, { x: at.u, y: at.v }) : at;
        out.worstViewPx = Math.max(out.worstViewPx, Math.hypot(q.u - t.centre.u, q.v - t.centre.v));
      }
    }
  }
  out.within /= visible;
  out.shots = findShots(out.frames, "cue");
  return out;
}

const median = (a: number[]): number => [...a].sort((p, q) => p - q)[a.length >> 1] ?? 0;

/** Every ball at rest until the strike. */
function expectStillBefore(r: Run): void {
  for (const f of r.frames.slice(0, r.strikeIndex)) {
    expect(f.balls.filter((b) => b.state !== "rest").map((b) => b.id)).toEqual([]);
  }
}

describe("a phone held in the hand", () => {
  test("the shot is found and followed, and the view keeps to the table", () => {
    const r = run(spec({ cameraAt: (t) => handheld(t) }));
    // The camera really moved: by several pixels.
    const last = r.frames[r.frames.length - 1] as TrackedFrame;
    expect(last.view).toBeDefined();
    expect(r.worstViewPx).toBeLessThan(1);
    expectStillBefore(r);
    expect(r.shots).toHaveLength(1);
    expect(Math.abs((r.shots[0] as ShotSpan).startIndex - r.strikeIndex)).toBeLessThanOrEqual(2);
    expect(r.within).toBeGreaterThanOrEqual(0.98);
    expect(median(r.moving)).toBeLessThan(R / 5);
    expect(last.balls.map((b) => b.state)).toEqual(["rest", "rest", "rest", "rest"]);
  }, 180_000);

  test("a camera on a tripod gives no view at all, in spite of the noise", () => {
    const clip = renderClip(spec());
    const tracker = createTracker(table, ballSet, handheld(0), clip.truth(0).balls);
    for (let i = 0; i < 45; i++) {
      const { image, truth } = clip.frame(i);
      expect(tracker.push(image, truth.timeS).view).toBeUndefined();
    }
  }, 180_000);

  test("a frame in which the table cannot be recognised says nothing about the balls", () => {
    const clip = renderClip(spec());
    const { image } = clip.frame(0);
    const steady = createSteady(image, table, handheld(0), DISCS);
    const other = { ...image, data: new Uint8ClampedArray(image.data.length).fill(90) };
    for (let p = 0; p < other.data.length; p += 4) other.data[p] = ((p / 4) * 37) % 200;
    expect(steady.follow(other).sure).toBe(false);
    expect(steady.follow(image).sure).toBe(true);
    const tracker = createTracker(table, ballSet, handheld(0), clip.truth(0).balls);
    tracker.push(image, 0);
    const f = tracker.push(other, 1 / 30);
    expect(f.balls.every((b) => b.state === "rest")).toBe(true);
  });

  test("on a stand, someone in front of the table does not hide the rest of it", () => {
    // Standing at the near rail: the lower 40 % of the picture, where most of the edges are.
    const clip = renderClip(spec());
    const cover = (image: PhotoImage): PhotoImage => {
      const data = new Uint8ClampedArray(image.data);
      const { widthPx, heightPx } = image;
      for (let p = Math.floor(0.6 * heightPx) * widthPx; p < widthPx * heightPx; p++) {
        data[4 * p] = 60 + (p % 23);
        data[4 * p + 1] = 50 + (p % 19);
        data[4 * p + 2] = 70 - (p % 17);
      }
      return { ...image, data };
    };
    const steady = createSteady(clip.frame(0).image, table, handheld(0), DISCS);
    for (let i = 1; i < 6; i++) {
      const { sure, toFrame } = steady.follow(cover(clip.frame(i).image));
      expect(sure).toBe(true);
      const q = tableToImage(toFrame, { x: 320, y: 120 });
      expect(Math.hypot(q.u - 320, q.v - 120)).toBeLessThan(0.5);
    }
  });

  test("brighter and darker frames do not upset it", () => {
    const clip = renderClip(spec({ look: { cloth: CLOTH } }));
    const { image } = clip.frame(0);
    const steady = createSteady(image, table, handheld(0), DISCS);
    for (const gain of [0.8, 1.15]) {
      const lit = { ...image, data: image.data.map((v, i) => (i % 4 === 3 ? v : v * gain + 4)) };
      const { sure, toFrame } = steady.follow(lit);
      expect(sure).toBe(true);
      const q = tableToImage(toFrame, { x: 320, y: 180 });
      expect(Math.hypot(q.u - 320, q.v - 180)).toBeLessThan(0.3);
    }
  });
});

/**
 * A view like the owner's clip: a phone held upright near a corner, low, so that near balls are
 * large (14 pixels in radius) and the cue reaches into the picture from below.
 */
const LOW: Camera = cameraOf({
  position: { x: 1.86, y: -1.27, z: 0.8 },
  target: { x: -0.05, y: 2.65 },
  rollRad: 0,
  focalPx: 860,
  widthPx: 540,
  heightPx: 960,
});
const LOW_BALLS: ClipBall[] = [
  { id: "cue", kind: "cue", x: 1.14, y: 0.25 },
  { id: "one", kind: "7", x: 1.17, y: 0.92 },
  { id: "five", kind: "5", x: 1.0, y: 0.24 },
  { id: "nine", kind: "9", x: 0.8, y: 0.85 },
  { id: "eight", kind: "8", x: 0.3, y: 1.1 },
];
function low(extra: Partial<ClipSpec> = {}): ClipSpec {
  const [cue, one] = LOW_BALLS as [ClipBall, ClipBall];
  return spec({
    balls: LOW_BALLS,
    shot: {
      cueBallId: "cue",
      aimAngleRad: Math.atan2(one.y - cue.y, one.x - cue.x),
      speedMps: 2.5,
      tipOffset: { side: 0, vertical: -0.2 },
    },
    camera: LOW,
    leadInS: 0.5,
    ...extra,
  });
}

describe("a cue over the table", () => {
  const [cue, one] = LOW_BALLS as [ClipBall, ClipBall];
  const far = Math.hypot(one.x - cue.x, one.y - cue.y);
  const dir = { x: (one.x - cue.x) / far, y: (one.y - cue.y) / far };
  /** A cue lying along the shot with its tip `tipM` past the cue ball's centre. */
  const along = (tipM: number): Occluder => {
    const at = (s: number, z: number) =>
      projectPoint(LOW, { x: cue.x + s * dir.x, y: cue.y + s * dir.y, z }) as ImagePoint;
    const tip = at(tipM, R);
    const hand = at(-0.5, 0.09);
    return { u0: tip.u, v0: tip.v, u1: hand.u, v1: hand.v, radiusPx: 5 };
  };
  const cueStick = (t: number): Occluder | undefined => {
    // Swung out over the balls at first, then at the cue ball, then through its old place.
    if (t < 0.25) return { u0: 520 - 900 * t, v0: 470, u1: 90 + 300 * t, v1: 820, radiusPx: 8 };
    if (t < 0.3) return undefined;
    return along(t < 0.5 ? -(R + 0.01) - 0.4 * Math.abs(0.42 - t) : 0.12);
  };

  test.each([
    // The colour of a maple shaft in the light, hardly different from the cue ball's.
    ["pale", [240, 232, 214]],
    ["dark", [70, 45, 30]],
  ] as const)(
    "a %s cue is taken for no ball, before or after the strike",
    (_name, rgb) => {
      const r = run(low({ occluder: cueStick, occluderRgb: rgb }));
      expectStillBefore(r);
      expect(r.shots).toHaveLength(1);
      expect(Math.abs((r.shots[0] as ShotSpan).startIndex - r.strikeIndex)).toBeLessThanOrEqual(2);
      expect(r.within).toBeGreaterThanOrEqual(0.98);
      expect(median(r.moving)).toBeLessThan(R / 5);
    },
    180_000,
  );
});

/**
 * The lower half of the cue ball mirrors the cloth: in this colour, or just as the cloth looks
 * behind the ball. Then only the upper half shows once the ball has left its place.
 */
const mirrorOf =
  (under: readonly number[] | "cloth", top?: readonly number[]) =>
  (image: PhotoImage, centre: (id: string) => ImagePoint, r: number): void => {
    const c = centre("cue");
    const from = 4 * (Math.round(c.v - 3 * r) * image.widthPx + Math.round(c.u));
    const below = under === "cloth" ? [...image.data.slice(from, from + 3)] : under;
    for (let j = Math.max(0, Math.floor(c.v - r)); j <= c.v + r && j < image.heightPx; j++) {
      const colour = j + 0.5 > c.v ? below : top;
      if (!colour) continue;
      for (let i = Math.max(0, Math.floor(c.u - r)); i <= c.u + r && i < image.widthPx; i++) {
        if (Math.hypot(i + 0.5 - c.u, j + 0.5 - c.v) > r) continue;
        const p = 4 * (j * image.widthPx + i);
        for (let k = 0; k < 3; k++) image.data[p + k] = colour[k] as number;
      }
    }
  };

test("a cue ball whose underside mirrors the cloth is followed whole", () => {
  // A little darker than the cloth, as in the owner's clip.
  const r = run(low(), mirrorOf([30, 84, 132]));
  expect(r.shots).toHaveLength(1);
  expect(r.within).toBeGreaterThanOrEqual(0.98);
  expect(median(r.moving)).toBeLessThan(R / 3);
}, 180_000);

test("a cue ball of which only the white top shows is followed from the start", () => {
  // As in that clip where a browser shows it as HDR. The exposure is short, so that hardly any
  // blur mixes the cloth into the white.
  const r = run(low({ shutter: 0.1 }), mirrorOf("cloth", [255, 255, 255]));
  expect(r.shots).toHaveLength(1);
  expect(Math.abs((r.shots[0] as ShotSpan).startIndex - r.strikeIndex)).toBeLessThanOrEqual(2);
  expect(r.within).toBeGreaterThanOrEqual(0.98);
}, 180_000);

/** Fills a disc of the picture. */
function paint(image: PhotoImage, c: ImagePoint, r: number, rgb: readonly number[]): void {
  for (let j = Math.max(0, Math.floor(c.v - r)); j <= c.v + r && j < image.heightPx; j++) {
    for (let i = Math.max(0, Math.floor(c.u - r)); i <= c.u + r && i < image.widthPx; i++) {
      if (Math.hypot(i + 0.5 - c.u, j + 0.5 - c.v) > r) continue;
      for (let k = 0; k < 3; k++) image.data[4 * (j * image.widthPx + i) + k] = rgb[k] as number;
    }
  }
}

test("a struck ball missed for two frames is not taken for a pale spot too far away", () => {
  // A spot the player's arm had covered on the first frame, 1.4 m from the cue ball: 21 m/s.
  const spot = { x: 0.35, y: 1.4, z: R };
  const at = projectPoint(LOW, spot) as ImagePoint;
  const radius = apparentRadiusPx(LOW, spot, R) as number;
  const strike = 15;
  let i = -1;
  const r = run(low(), (image, centre, cueRadius) => {
    i++;
    if (i > 0) paint(image, at, radius, [225, 222, 212]);
    if (i === strike || i === strike + 1) paint(image, centre("cue"), 1.6 * cueRadius, CLOTH_SEEN);
  });
  expect(r.strikeIndex).toBe(strike);
  for (const f of r.frames) {
    const cue = f.balls.find((b) => b.id === "cue");
    expect(Math.hypot((cue?.x ?? 0) - spot.x, (cue?.y ?? 0) - spot.y)).toBeGreaterThan(0.2);
  }
  expect(r.shots).toHaveLength(1);
  expect(r.within).toBeGreaterThanOrEqual(0.95);
}, 180_000);
