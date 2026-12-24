import { MAX_TIP_OFFSET, sampleAt } from "@baize/physics";
import type { BallInput, BallSample, ShotInput, SimResult } from "@baize/physics";
import { ballSizeOf } from "@baize/tables";
import type { BallKind, BallSetSpec } from "@baize/tables";
import type { TrackedFrame } from "./track";

/**
 * The strike that best explains a tracked shot (task 7.7, SPEC section 11): the cue ball's
 * direction, speed and tip position, and the moment it was hit, found so that the simulated
 * shot passes as close as possible to where the balls were seen. The fit gives clean paths for
 * the overlays (through the frames where a ball was hidden or blurred), the shot's speed, and
 * a shot the editor can open.
 *
 * The physics is the caller's: `run` simulates a shot with the editor's own models and cloth,
 * as the planner's runner does, so the fitted shot is exactly what the editor will draw.
 */

export type FitRunner = (
  balls: readonly BallInput[],
  shot: Pick<ShotInput, "ballId" | "aimAngleRad" | "speedMps" | "tipOffset">,
) => SimResult;

export interface FitInput {
  readonly ballSet: BallSetSpec;
  /** The balls at rest before the shot, where the tracker had them. */
  readonly balls: readonly {
    readonly id: string;
    readonly kind: BallKind;
    readonly x: number;
    readonly y: number;
  }[];
  readonly cueBallId: string;
  /** The tracked frames of the shot, from its start to its end. */
  readonly frames: readonly TrackedFrame[];
  readonly run: FitRunner;
}

export interface FitResult {
  readonly shot: {
    readonly aimAngleRad: number;
    readonly speedMps: number;
    readonly tipOffset: { readonly side: number; readonly vertical: number };
  };
  /** Clip time of the strike, seconds (positions seen in a frame are compared at frame time minus this). */
  readonly strikeS: number;
  readonly result: SimResult;
  /**
   * Root-mean-square distance between where moving balls were seen and the simulation, metres,
   * the farthest tenth left out (positions the tracker got wrong).
   */
  readonly rmsM: number;
  readonly evaluations: number;
}

/** The tip stays inside the miscue limit (the physics' own). */
const MAX_TIP = MAX_TIP_OFFSET;
/** Earliest strike considered before the one the first moves point back to, seconds. */
const STRIKE_MARGIN_S = 0.03;
/**
 * A seen position this many radii from the simulation counts half of what any wrong one can.
 * The tracker is now and then wrong by a lot, mostly for the frame or two of a collision, just
 * where the fit begins: such a position must not pull the shot towards it.
 */
const DOUBT_RADII = 1;
/**
 * Positions this long after the first contact count half as much as those before it. A few
 * millimetres in where the balls stood put them elsewhere after a few collisions, whatever the
 * strike: the strike shows in the beginning.
 */
const FADE_S = 0.5;
/** For the reported distance: this share of the positions, the farthest, is left out ... */
const LEFT_OUT = 0.1;
/** ... and the others count at most this far, radii. */
const CAP_RADII = 4;
/** How steeply a strike time outside its frames is pushed back, metres of error per second. */
const STRIKE_WALL = 10;
/** Side used to measure how far the cue ball leaves the aim line per unit of side (squirt). */
const SQUIRT_PROBE = 0.2;

/**
 * The search. A shot is chaotic: after a collision or two, a hair's difference in the strike
 * puts every ball elsewhere, so fitting the whole shot from a rough guess ends in one of many
 * wrong answers. The shot is therefore fitted from its beginning. The first guesses are a grid:
 * the directions the cue ball was seen to take, and those that hit the first ball to move, each
 * at speeds from below to well above what was seen (a ball seen only after a contact has lost
 * some). The best of them, by how they explain the moment round the first contact, are refined
 * with follow and draw; then a little past the contact with left, no and right side; then
 * further and further, keeping the best few each time.
 */
const CUTS = [-0.9, -0.6, -0.3, 0, 0.3, 0.6, 0.9];
const SPEEDS = [0.6, 0.8, 1, 1.2, 1.45, 1.75, 2.2];
/** The grid is judged up to this long after the first contact, seconds; this many are refined. */
const GRID_PAST_S = 0.12;
const GRID_KEEP = 4;
const FIRST_HEIGHTS = [-0.3, 0, 0.3];
const FIRST_SIDES = [-0.2, 0, 0.2];
const FIRST_RUNS = 50;
/** How far past the first contact each round looks, seconds; how many it keeps; its runs each. */
const ROUNDS: readonly { readonly pastS: number; readonly keep: number; readonly runs: number }[] =
  [
    { pastS: 0.25, keep: 5, runs: 60 },
    { pastS: 0.6, keep: 4, runs: 70 },
    { pastS: 1.5, keep: 3, runs: 80 },
    { pastS: Number.POSITIVE_INFINITY, keep: 2, runs: 120 },
  ];
/** Speeds are looked at for this long after the cue ball was first seen moving, seconds. */
const FASTEST_WITHIN_S = 0.15;
/** Final polish of the best ones: a fresh, smaller simplex each time. */
const POLISH = [0.5, 0.2, 0.1];
const POLISH_RUNS = 120;

/** Where a ball was seen in a frame. */
interface Seen {
  readonly t: number;
  /** Index of the ball. */
  readonly index: number;
  readonly x: number;
  readonly y: number;
  readonly moving: boolean;
  readonly weight: number;
}

interface Params {
  /** The direction the cue ball sets off in. */
  direction: number;
  speed: number;
  vertical: number;
  side: number;
  strike: number;
}

const toVec = (p: Params): number[] => [p.direction, p.speed, p.vertical, p.side, p.strike];
const fromVec = (v: readonly number[]): Params => ({
  direction: v[0] as number,
  speed: v[1] as number,
  vertical: v[2] as number,
  side: v[3] as number,
  strike: v[4] as number,
});

/** Nelder-Mead minimisation from a start point and step sizes. */
function minimise(
  f: (v: number[]) => number,
  start: number[],
  steps: number[],
  maxEvals: number,
): { best: number[]; value: number; evals: number } {
  const n = start.length;
  let evals = 0;
  const value = (v: number[]) => {
    evals++;
    return f(v);
  };
  let simplex = [start, ...steps.map((s, i) => start.map((x, j) => (j === i ? x + s : x)))].map(
    (v) => ({ v, y: value(v) }),
  );
  while (evals < maxEvals) {
    simplex.sort((a, b) => a.y - b.y);
    const best = simplex[0] as { v: number[]; y: number };
    const worst = simplex[n] as { v: number[]; y: number };
    const second = simplex[n - 1] as { v: number[]; y: number };
    if (Math.abs(worst.y - best.y) <= 1e-12 * (1 + Math.abs(best.y))) break;
    const centroid = new Array<number>(n).fill(0);
    for (let i = 0; i < n; i++) {
      const p = (simplex[i] as { v: number[] }).v;
      for (let j = 0; j < n; j++) centroid[j] = (centroid[j] as number) + (p[j] as number) / n;
    }
    const along = (t: number) => centroid.map((c, j) => c + t * ((worst.v[j] as number) - c));
    const reflected = along(-1);
    const yr = value(reflected);
    if (yr < best.y) {
      const expanded = along(-2);
      const ye = value(expanded);
      simplex[n] = ye < yr ? { v: expanded, y: ye } : { v: reflected, y: yr };
    } else if (yr < second.y) {
      simplex[n] = { v: reflected, y: yr };
    } else {
      const contracted = yr < worst.y ? along(-0.5) : along(0.5);
      const yc = value(contracted);
      if (yc < Math.min(yr, worst.y)) {
        simplex[n] = { v: contracted, y: yc };
      } else {
        simplex = simplex.map((p, i) =>
          i === 0
            ? p
            : {
                v: p.v.map((x, j) => (best.v[j] as number) + 0.5 * (x - (best.v[j] as number))),
                y: 0,
              },
        );
        for (let i = 1; i <= n; i++) {
          const p = simplex[i] as { v: number[]; y: number };
          p.y = value(p.v);
        }
      }
    }
  }
  simplex.sort((a, b) => a.y - b.y);
  const best = simplex[0] as { v: number[]; y: number };
  return { best: best.v, value: best.y, evals };
}

/** The fastest any ball was seen to go from one frame to the next before `untilS`, m/s. */
function fastestSeen(frames: readonly TrackedFrame[], untilS: number): number {
  const speeds: number[] = [];
  for (let i = 1; i < frames.length; i++) {
    const now = frames[i] as TrackedFrame;
    const before = frames[i - 1] as TrackedFrame;
    if (now.timeS > untilS) break;
    for (const b of now.balls) {
      const was = before.balls.find((o) => o.id === b.id);
      if (!b.seen || !was || (!was.seen && was.state !== "rest")) continue;
      const dt = Math.max(1e-6, now.timeS - before.timeS);
      speeds.push(Math.hypot(b.x - was.x, b.y - was.y) / dt);
    }
  }
  speeds.sort((p, q) => q - p);
  // The second fastest: one wrong position gives two wrong speeds at worst, and one is common.
  return speeds[1] ?? speeds[0] ?? 0;
}

export function fitShot(input: FitInput): FitResult | undefined {
  const { frames, cueBallId } = input;
  const cueStart = input.balls.find((b) => b.id === cueBallId);
  if (!cueStart || frames.length < 3) return undefined;
  const balls: BallInput[] = input.balls.map((b) => {
    const size = ballSizeOf(input.ballSet, b.kind);
    return { id: b.id, x: b.x, y: b.y, radiusM: size.diameterM / 2, massKg: size.massKg };
  });
  const R = input.ballSet.object.diameterM / 2;
  const cap = CAP_RADII * R;
  const doubt2 = (DOUBT_RADII * R) ** 2;

  // Where each ball was seen, frame by frame. A ball at rest counts too (the simulation must
  // leave it alone), but the error is reckoned per position of a moving ball: otherwise a
  // table full of balls that nothing touches would make any fit look good.
  const seen: Seen[] = [];
  const cueIndex = balls.findIndex((b) => b.id === cueBallId);
  // The first moment another ball moves: before it, only the cue ball's own run matters.
  const firstOther = frames.find((f) =>
    f.balls.some((b) => b.id !== cueBallId && b.state === "moving"),
  );
  const contactS = firstOther ? firstOther.timeS : Number.POSITIVE_INFINITY;
  for (const f of frames) {
    f.balls.forEach((b) => {
      if (!b.seen && b.state !== "rest") return;
      if (b.state === "pocketed" || b.state === "lost" || b.state === "hidden") return;
      const index = balls.findIndex((x) => x.id === b.id);
      if (index < 0) return;
      const past = Number.isFinite(contactS) ? Math.max(0, f.timeS - contactS) : 0;
      const weight = 1 / (1 + past / FADE_S);
      seen.push({ t: f.timeS, index, x: b.x, y: b.y, moving: b.state === "moving", weight });
    });
  }

  // A first guess from the cue ball's first moves: its direction, and its speed back-dated to
  // the strike (a struck ball slides, losing speed quickly at first).
  const cueTrack = frames
    .map((f) => ({ t: f.timeS, b: f.balls.find((b) => b.id === cueBallId) }))
    .filter((p) => p.b && p.b.seen && p.b.state === "moving");
  const a = cueTrack[0];
  const c = cueTrack[Math.min(2, cueTrack.length - 1)];
  if (!a?.b || !c?.b || c === a) return undefined;
  const step = Math.hypot(c.b.x - a.b.x, c.b.y - a.b.y) / Math.max(1e-6, c.t - a.t);
  const fps =
    1 / Math.max(1e-6, (frames[1] as TrackedFrame).timeS - (frames[0] as TrackedFrame).timeS);
  const strike0 = a.t - Math.hypot(a.b.x - cueStart.x, a.b.y - cueStart.y) / Math.max(0.05, step);
  // The strike is between the moment the first moves point back to (where the cue ball would
  // have left its place at the speed it was seen moving), less a margin, and the first frame
  // it was seen moving. Not the last frame it was seen at rest: at a high frame rate a soft shot
  // is noticed a few frames late, which would leave the true strike outside the window.
  const strikeFrom = Math.min(strike0, a.t) - Math.max(STRIKE_MARGIN_S, 1 / fps);
  const strikeTo = a.t + 0.5 / fps;
  const direction0 = Math.atan2(c.b.y - cueStart.y, c.b.x - cueStart.x);
  const speed0 = Math.max(0.1, step * 1.1);

  let evaluations = 0;
  const simulateFor = (p: Params): SimResult | undefined => {
    evaluations++;
    try {
      return input.run(balls, strikeOf(p));
    } catch {
      return undefined;
    }
  };
  /** The strike for these parameters, with the tip kept inside the limit. */
  const strikeOf = (p: Params) => {
    const k = Math.min(1, MAX_TIP / Math.max(1e-12, Math.hypot(p.vertical, p.side))) * 0.999;
    const side = p.side * k;
    return {
      ballId: cueBallId,
      aimAngleRad: p.direction - squirt * side,
      speedMps: Math.max(0.05, p.speed),
      tipOffset: { side, vertical: p.vertical * k },
    };
  };
  // The search is over the direction the cue ball sets off in, which is what the picture shows:
  // the aim differs from it by the squirt, so searching the aim would tie it to the side.
  let squirt = 0;
  const probe = simulateFor({
    direction: direction0,
    speed: speed0,
    vertical: 0,
    side: SQUIRT_PROBE,
    strike: 0,
  });
  const v = probe ? sampleAt(probe, 0)[cueIndex]?.velocity : undefined;
  if (v && Math.hypot(v.x, v.y) > 0) {
    const off = Math.atan2(v.y, v.x) - direction0;
    squirt = Math.atan2(Math.sin(off), Math.cos(off)) / (SQUIRT_PROBE * 0.999);
  }

  /**
   * How far the simulated positions are from the seen ones before `untilS`: the mean squared
   * distance while they are near, levelling off for those that are not (`DOUBT_RADII`).
   */
  const distance = (
    p: Params,
    untilS: number,
    onlyCue: boolean,
  ): { value: number; result: SimResult | undefined } => {
    const result = simulateFor(p);
    if (!result) return { value: 1e6, result };
    let sum = 0;
    let used = 0;
    // Positions are compared at each frame's time from the strike; one sampling per frame.
    let cachedT = Number.NaN;
    let samples: readonly BallSample[] = [];
    for (const s of seen) {
      if (s.t >= untilS) break;
      if (onlyCue && s.index !== cueIndex) continue;
      if (s.moving) used += s.weight;
      const t = s.t - p.strike;
      if (t !== cachedT) {
        samples = sampleAt(result, t);
        cachedT = t;
      }
      const at = samples[s.index];
      if (!at) continue;
      const d2 = (at.position.x - s.x) ** 2 + (at.position.y - s.y) ** 2;
      sum += (s.weight * (d2 * doubt2)) / (d2 + doubt2);
    }
    return { value: sum / Math.max(1, used), result };
  };
  /** How far the simulation is from where moving balls were seen: see `LEFT_OUT`. */
  const typical = (p: Params, result: SimResult): number => {
    const off = seen
      .filter((s) => s.moving)
      .map((s) => {
        const at = sampleAt(result, s.t - p.strike)[s.index];
        return at ? Math.hypot(at.position.x - s.x, at.position.y - s.y) : cap;
      })
      .sort((a, b) => a - b);
    const kept = off.slice(0, Math.max(1, Math.ceil((1 - LEFT_OUT) * off.length)));
    return Math.sqrt(kept.reduce((a, d) => a + Math.min(cap, d) ** 2, 0) / kept.length);
  };
  /** The cost of a guess: the distance, and steep walls round what a strike can be. */
  const walls = (p: Params): number => {
    const early = Math.max(0, strikeFrom - p.strike);
    const late = Math.max(0, p.strike - strikeTo);
    // Outside the strike's frames, a later strike with more speed and less follow could
    // otherwise pass close to the same positions.
    return (
      (early * STRIKE_WALL) ** 2 +
      (late * STRIKE_WALL) ** 2 +
      Math.max(0, Math.hypot(p.vertical, p.side) - MAX_TIP) * 1e3 +
      Math.max(0, 0.05 - p.speed) * 1e3
    );
  };

  interface Found {
    v: number[];
    y: number;
  }
  const better = (p: Found, q: Found) => p.y - q.y;
  const steps = (speed: number, k: number) => [
    0.005 * k,
    speed * 0.05 * k,
    0.12 * k,
    0.1 * k,
    (0.3 / fps) * k,
  ];

  // The grid of first guesses.
  const directions = cueTrack
    .slice(0, 3)
    .map((p) => Math.atan2((p.b?.y ?? 0) - cueStart.y, (p.b?.x ?? 0) - cueStart.x));
  const hit = firstOther?.balls.find((b) => b.id !== cueBallId && b.state === "moving");
  const target = hit && input.balls.find((b) => b.id === hit.id);
  if (target) {
    const far = Math.hypot(target.x - cueStart.x, target.y - cueStart.y);
    const straight = Math.atan2(target.y - cueStart.y, target.x - cueStart.x);
    for (const cut of CUTS) directions.push(straight + Math.asin(Math.min(1, (2 * R * cut) / far)));
  }
  const fastest = fastestSeen(frames, a.t + FASTEST_WITHIN_S);
  const base = Math.max(0.1, fastest, speed0);
  const early = Number.isFinite(contactS) ? contactS + GRID_PAST_S : a.t + 3 * GRID_PAST_S;
  const guesses = directions
    .flatMap((direction) =>
      SPEEDS.map((k) => {
        const speed = k * base;
        // Back from the first place it was seen moving, at that speed.
        const back = a.b ? Math.hypot(a.b.x - cueStart.x, a.b.y - cueStart.y) / speed : 0;
        const strike = Math.min(strikeTo, Math.max(strikeFrom, a.t - back));
        const p = { direction, speed, vertical: 0, side: 0, strike };
        return { p, y: distance(p, early, false).value };
      }),
    )
    .sort((p, q) => p.y - q.y)
    .slice(0, GRID_KEEP);
  let found: Found[] = guesses
    .flatMap(({ p }) =>
      FIRST_HEIGHTS.map((vertical) => {
        const cost = (x: number[]) => {
          const q = fromVec(x);
          return distance(q, early, false).value + walls(q);
        };
        const m = minimise(cost, toVec({ ...p, vertical }), steps(p.speed, 2), FIRST_RUNS);
        return { v: m.best, y: m.value };
      }),
    )
    .sort(better)
    .slice(0, GRID_KEEP);

  // Then past the first contact, further each round. Without a contact the first round already
  // covers everything.
  let first = true;
  for (const round of ROUNDS) {
    const until = Number.isFinite(contactS) ? contactS + round.pastS : Number.POSITIVE_INFINITY;
    const starts = first
      ? found.flatMap((f) =>
          FIRST_SIDES.map((side) => {
            const p = fromVec(f.v);
            return toVec({ ...p, side });
          }),
        )
      : found.map((f) => f.v);
    first = false;
    const cost = (x: number[]) => {
      const p = fromVec(x);
      return distance(p, until, false).value + walls(p);
    };
    found = starts
      .map((x) => {
        const m = minimise(cost, x, steps(x[1] as number, 1), round.runs);
        return { v: m.best, y: m.value };
      })
      .sort(better)
      .slice(0, round.keep);
  }
  const whole = (x: number[]) => {
    const p = fromVec(x);
    return distance(p, Number.POSITIVE_INFINITY, false).value + walls(p);
  };
  for (const k of POLISH) {
    found = found
      .map((f) => {
        const m = minimise(whole, f.v, steps(f.v[1] as number, k), POLISH_RUNS);
        return m.value <= f.y ? { v: m.best, y: m.value } : f;
      })
      .sort(better);
  }
  const best = fromVec((found[0] as Found).v);
  const final = distance(best, Number.POSITIVE_INFINITY, false);
  if (!final.result) return undefined;
  const { aimAngleRad, speedMps, tipOffset } = strikeOf(best);
  return {
    shot: { aimAngleRad, speedMps, tipOffset },
    strikeS: best.strike,
    result: final.result,
    rmsM: typical(best, final.result),
    evaluations,
  };
}
