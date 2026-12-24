import { describe, expect, test } from "vitest";
import { cueBallOf, findShots } from "../src/video/shotTiming";
import type { TrackState, TrackedFrame } from "../src/video/track";

/** One letter per frame and ball: r(est), m(oving), h(idden), p(ocketed), l(ost). */
const STATES: Record<string, TrackState> = {
  r: "rest",
  m: "moving",
  h: "hidden",
  p: "pocketed",
  l: "lost",
};
/**
 * When the ball in frame `i` stopped, if it moved before: the tracker says so. For a potted or a
 * lost ball that is when it was last seen.
 */
function stoppedAt(s: string, i: number): { stoppedAtS?: number } {
  const state = s[i];
  if (state !== "r" && state !== "p" && state !== "l") return {};
  let k = i;
  while (k > 0 && s[k - 1] === state) k--;
  return k > 0 ? { stoppedAtS: (state === "r" ? k : k - 1) / 10 } : {};
}
/** A moving ball goes 2 cm a frame (`step`); a frame lasts 0.1 s. */
function clip(balls: Record<string, string>, step = 0.02): TrackedFrame[] {
  const n = (Object.values(balls)[0] as string).length;
  return Array.from({ length: n }, (_, i) => ({
    timeS: i / 10,
    balls: Object.entries(balls).map(([id, s]) => ({
      id,
      kind: id === "cue" ? ("cue" as const) : ("1" as const),
      state: STATES[s[i] as string] as TrackState,
      x: step * [...s.slice(0, i + 1)].filter((c) => c === "m").length,
      y: 0,
      vx: 0,
      vy: 0,
      ...stoppedAt(s, i),
    })),
  }));
}
const spans = (balls: Record<string, string>, step?: number) =>
  findShots(clip(balls, step), "cue").map((s) => [s.startIndex, s.endIndex, s.complete]);

test("a shot runs from the cue ball's first move until every ball is still", () => {
  expect(spans({ cue: "rrmmmmrrrr", one: "rrrrmmmmrr" })).toEqual([[2, 8, true]]);
  expect(spans({ cue: "rrmmmrrrmmmmrr", one: "rrrrrrrrrmmprr" })).toEqual([
    [2, 5, true],
    [8, 12, true],
  ]);
});

test("a pot is part of the shot, also when every other ball stopped long before", () => {
  expect(spans({ cue: "rrmmrrrrrrrrr", one: "rrrmmmmmmmppp" })).toEqual([[2, 9, true]]);
  expect(spans({ cue: "rrmmrrrrrrrrr", one: "rrrmmmmmmhhll" })).toEqual([[2, 10, true]]);
});

test("another ball that is not at rest does not hide the start", () => {
  expect(spans({ cue: "rrrmmmmrrr", one: "mmmmmmmmrr" })).toEqual([[3, 8, true]]);
});

test("a clip that ends before the balls stop still has its shot, marked as cut off", () => {
  expect(spans({ cue: "rrmmmmmm", one: "rrrrmmmm" })).toEqual([[2, 7, false]]);
});

test("a cue ball that hardly moves was not struck, nor does another ball make a shot", () => {
  expect(spans({ cue: "rrmmmrrr", one: "rrrrrrrr" }, 0.005)).toEqual([]);
  expect(spans({ cue: "rrrrrrrr", one: "rrmmmmrr" })).toEqual([]);
});

test("the ball that moves first is the cue ball, whatever it was marked as", () => {
  const shot = { white: "rrmmmmrrrr", one: "rrrrmmmmrr", two: "rrrrrmmmmr", three: "rrrrrrrrrr" };
  for (const named of Object.keys(shot)) expect(cueBallOf(clip(shot), named)).toBe("white");
});

test("the marked ball stays the cue ball when it starts any shot, or none shows otherwise", () => {
  // A ball put back by hand between two shots does not make it the cue ball.
  const replaced = { cue: "rmmrrrrrrrrrmmr", one: "rrrrrmmmmrrrrrr" };
  expect(cueBallOf(clip(replaced), "cue")).toBe("cue");
  expect(cueBallOf(clip({ cue: "rrrrrr", one: "rrrrrr" }), "one")).toBe("one");
  // A ball that a passing arm only seemed to move, by less than was a stroke.
  expect(cueBallOf(clip({ cue: "rrrrrrr", one: "rrmmrrr" }, 0.01), "cue")).toBe("cue");
  // The clip begins with the balls already rolling: who went first is not known.
  expect(cueBallOf(clip({ cue: "rrrrrrr", one: "mmmmrrr" }), "cue")).toBe("cue");
});

test("of several balls that went first, the cue ball is the one that ran farthest", () => {
  const frames = clip({ cue: "rrrrrrrrrrrr", glitch: "rmmrrrrrrrrr", white: "rrrrrmmmmmrr" });
  expect(cueBallOf(frames, "cue")).toBe("white");
});

describe("two balls seen moving in the same frame", () => {
  /** Balls in a line along x: from where to where in the one frame in which both set off. */
  const both = (a: [number, number], b: [number, number]): TrackedFrame[] => {
    const at = (id: string, x: number, state: TrackState) =>
      ({ id, kind: "1", state, x, y: 0, vx: 0, vy: 0 }) as const;
    return [
      { timeS: 0, balls: [at("a", a[0], "rest"), at("b", b[0], "rest")] },
      { timeS: 0.03, balls: [at("a", a[1], "moving"), at("b", b[1], "moving")] },
      { timeS: 0.06, balls: [at("a", a[1], "rest"), at("b", b[1], "rest")] },
    ];
  };

  test("the one that ran into the other is the cue ball", () => {
    for (const named of ["a", "b"]) {
      expect(cueBallOf(both([0, 0.2], [0.3, 0.5]), named)).toBe("a");
      expect(cueBallOf(both([0, -0.5], [0.3, 0.1]), named)).toBe("b");
    }
  });

  test("neither, when they part or meet: the marked one stays", () => {
    for (const named of ["a", "b"]) {
      expect(cueBallOf(both([0, -0.2], [0.3, 0.5]), named)).toBe(named);
      expect(cueBallOf(both([0, 0.1], [0.3, 0.2]), named)).toBe(named);
    }
  });
});
