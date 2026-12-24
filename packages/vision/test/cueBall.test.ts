import { getBallSet, getTablePreset, makeCloth } from "@baize/tables";
import type { BallSetSpec, TableSpec } from "@baize/tables";
import { describe, expect, test } from "vitest";
import { projectPoint } from "../src/index";
import type { ImagePoint } from "../src/index";
import { cueBallOf, findShots } from "../src/video/shotTiming";
import { DEFAULT_TRACK_OPTIONS, createTracker } from "../src/video/track";
import type { TrackedBall, TrackedFrame } from "../src/video/track";
import { renderClip } from "./clip";
import type { ClipBall, Occluder } from "./clip";
import { cameraOf } from "./synthetic";

/**
 * A cue ball named rightly stays the cue ball in clips in which it is not seen to go first (the
 * review of task 7.14): tracked for real, since what matters is the order in which the tracker
 * sees balls leave.
 */

const table = getTablePreset("pool-9@1") as TableSpec;
const ballSet = getBallSet(table.defaultBallSetId) as BallSetSpec;
const { widthM: W, lengthM: L } = table.playingArea;
const D = ballSet.object.diameterM;
const CLOTH = "#2f7fc4";
const FPS = 30;
const STRIKE_S = 0.5;
const camera = cameraOf({
  position: { x: -0.55 * W, y: L / 2, z: 0.75 * L },
  target: { x: W / 2, y: L / 2 },
  rollRad: 0,
  focalPx: 470,
  widthPx: 640,
  heightPx: 360,
});

interface Scene {
  /** Where the cue ball and another ball lie, and where it is played: at that ball by default. */
  cue: readonly [number, number];
  one: readonly [number, number];
  aim?: readonly [number, number];
  speedMps: number;
  /** Height of the tip: 0 the middle, above it topspin. */
  tip?: number;
  /** The clip begins with this frame. */
  from?: number;
  frames?: number;
  /** The clip's own times are rounded to this, seconds: several frames share one. */
  roundS?: number;
  /** A hand over the table between these places, from a clip time until so long after the strike. */
  hand?: {
    over: readonly [readonly [number, number], readonly [number, number]];
    untilS: number;
    fromS?: number;
  };
}

interface Tracked {
  frames: TrackedFrame[];
  /** Where the cue ball really was. */
  truth: { x: number; y: number }[];
  /** Frames in which the rolling cue ball shows and no hand is in the way any more. */
  seen: number;
  wrong: number;
}

function track(s: Scene): Tracked {
  const balls: ClipBall[] = [
    { id: "cue", kind: "cue", x: s.cue[0], y: s.cue[1] },
    { id: "one", kind: "1", x: s.one[0], y: s.one[1] },
    { id: "nine", kind: "9", x: 1.0, y: 1.6 },
  ];
  const { hand, aim = s.one } = s;
  const cover = (t: number): Occluder | undefined => {
    if (!hand || t < (hand.fromS ?? 0.2) || t >= STRIKE_S + hand.untilS) return undefined;
    const [a, b] = hand.over.map(([x, y]) => projectPoint(camera, { x, y, z: D / 2 })) as [
      ImagePoint,
      ImagePoint,
    ];
    return { u0: a.u, v0: a.v, u1: b.u, v1: b.v, radiusPx: 24 };
  };
  const clip = renderClip({
    table,
    ballSet,
    cloth: makeCloth(CLOTH, "medium"),
    balls,
    camera,
    look: { cloth: CLOTH, noise: 2, seed: 5 },
    fps: FPS,
    leadInS: STRIKE_S,
    tailS: 0.4,
    blurSamples: 6,
    shot: {
      cueBallId: "cue",
      aimAngleRad: Math.atan2(aim[1] - s.cue[1], aim[0] - s.cue[0]),
      speedMps: s.speedMps,
      tipOffset: { side: 0, vertical: s.tip ?? 0 },
    },
    ...(hand ? { occluder: cover } : {}),
  });
  const from = s.from ?? 0;
  const tracker = createTracker(table, ballSet, camera, clip.truth(from).balls);
  const clearS = hand ? STRIKE_S + hand.untilS + 0.1 : 0;
  const out: Tracked = { frames: [], truth: [], wrong: 0, seen: 0 };
  for (let i = from; i < Math.min(clip.frameCount, from + (s.frames ?? 45)); i++) {
    const { image, truth } = clip.frame(i);
    const timeS = s.roundS ? Math.floor(truth.timeS / s.roundS + 1e-6) * s.roundS : truth.timeS;
    const f = tracker.push(image, timeS);
    out.frames.push(f);
    const t = truth.balls.find((b) => b.id === "cue");
    const got = f.balls.find((b) => b.id === "cue");
    out.truth.push({ x: t?.x ?? 0, y: t?.y ?? 0 });
    if (!t || !got || t.hidden > 0.5 || truth.timeS < clearS) continue;
    out.seen++;
    if (Math.hypot(t.x - got.x, t.y - got.y) > D) out.wrong++;
  }
  return out;
}

const cueOf = (f: TrackedFrame | undefined): TrackedBall | undefined =>
  f?.balls.find((b) => b.id === "cue");
const firstMove = (frames: readonly TrackedFrame[], id: string): number =>
  frames.findIndex((f) => f.balls.find((b) => b.id === id)?.state === "moving");

describe("the marked cue ball stays the cue ball", () => {
  const cue = [0.6, 0.8] as const;
  test.each([
    ["2 mm from the ball it follows", { speedMps: 1, tip: 0.2, one: [0.6, 0.8 + D + 0.002] }],
    ["1 cm from the ball it follows", { speedMps: 1, tip: 0.2, one: [0.6, 0.8 + D + 0.01] }],
    [
      "under a hand until the ball it hit is on its way",
      {
        speedMps: 2,
        tip: 0.3,
        one: [0.61, 1.05],
        hand: {
          over: [
            [0.6, 0.55],
            [0.6, 0.85],
          ],
          untilS: 0.2,
        },
      },
    ],
  ] as const)(
    "%s",
    (_where, s) => {
      const { frames } = track({ cue, ...s });
      // This is what makes the clip hard: the other ball is seen moving first.
      expect(firstMove(frames, "one")).toBeLessThan(firstMove(frames, "cue"));
      expect(cueBallOf(frames, "cue", D)).toBe("cue");
      expect(findShots(frames, "cue")).toHaveLength(1);
    },
    120_000,
  );

  test("when it stops dead against the ball it hits", () => {
    const { frames } = track({ cue, one: [0.6, 0.8 + D + 0.002], speedMps: 1 });
    expect(firstMove(frames, "cue")).toBe(-1);
    expect(firstMove(frames, "one")).toBeGreaterThan(0);
    expect(cueBallOf(frames, "cue", D)).toBe("cue");
  }, 120_000);

  test("when the clip begins after it hit another ball and stopped", () => {
    const { frames } = track({ cue, one: [0.6, 1.05], speedMps: 2.5, tip: -0.12, from: 24 });
    expect(firstMove(frames, "one")).toBeGreaterThan(0);
    expect(cueBallOf(frames, "cue", D)).toBe("cue");
  }, 120_000);
});

test("a cue ball that comes to rest far away while a hand hides it is found there", () => {
  const { frames, wrong, seen } = track({
    cue: [0.6, 0.25],
    one: [0.55, 2.38],
    speedMps: 4,
    hand: {
      over: [
        [0.6, 0.1],
        [0.6, 1.2],
      ],
      untilS: 0.6,
    },
    frames: 60,
  });
  expect(seen).toBeGreaterThan(10);
  expect(wrong).toBe(0);
  // It came out from under the hand 1.2 m from its place, which is no speed to go by.
  const speeds = frames.map((f) => Math.hypot(cueOf(f)?.vx ?? 0, cueOf(f)?.vy ?? 0));
  expect(Math.max(...speeds)).toBeLessThanOrEqual(DEFAULT_TRACK_OPTIONS.maxSpeedMps + 1e-9);
  expect(cueBallOf(frames, "cue", D)).toBe("cue");
}, 120_000);

/** The cue ball comes off the far cushion under a hand. */
const CUSHION: Scene = {
  cue: [0.6, 1.4],
  one: [0.2, 0.3],
  aim: [0.7, 2.4],
  speedMps: 5,
  hand: {
    over: [
      [0.3, 2.42],
      [1.1, 2.42],
    ],
    untilS: 9,
  },
  frames: 40,
};

test("a ball that comes off a cushion out of sight goes on at about its own speed", () => {
  const { frames, truth } = track(CUSHION);
  const lost = frames.findIndex((f) => cueOf(f)?.state === "hidden");
  const back = frames.findIndex((f, i) => i > lost && cueOf(f)?.state === "moving");
  expect(lost).toBeGreaterThan(0);
  expect(back).toBeGreaterThan(lost);
  const [a, b] = [truth[back - 1], truth[back]] as [
    { x: number; y: number },
    { x: number; y: number },
  ];
  const real = Math.hypot(b.x - a.x, b.y - a.y) * FPS;
  const got = cueOf(frames[back]);
  expect(Math.hypot(got?.vx ?? 0, got?.vy ?? 0)).toBeGreaterThan(real / 2);
  expect(Math.hypot(got?.vx ?? 0, got?.vy ?? 0)).toBeLessThan(1.5 * real);
}, 120_000);

test("frames that share one time do no harm", () => {
  // Frames 21 to 23 come at 0.7 s, and in the middle one the rolling ball is covered.
  const { frames } = track({
    ...CUSHION,
    hand: {
      over: [
        [0.6, 1.3],
        [0.7, 2.4],
      ],
      fromS: 0.72,
      untilS: 0.265,
    },
    roundS: 0.1,
  });
  expect(cueOf(frames[22])?.state).toBe("hidden");
  expect(frames[23]?.timeS).toBe(frames[21]?.timeS);
  for (const f of frames) {
    for (const b of f.balls) expect(Number.isFinite(b.x + b.y + b.vx + b.vy)).toBe(true);
  }
}, 120_000);
