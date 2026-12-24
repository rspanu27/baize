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

describe("which ball is the cue ball", () => {
  const BALL_M = 0.057;
  type Path = Record<number, readonly [number, number]>;
  /**
   * Balls by where they lie on the first frame and where they are from then on, frame by frame;
   * they are at rest wherever a frame is not given. A frame lasts 0.1 s.
   */
  const table = (balls: Record<string, Path>, frames = 24): TrackedFrame[] => {
    const at = new Map(Object.entries(balls).map(([id, path]) => [id, path[0] ?? [0, 0]]));
    return Array.from({ length: frames }, (_, i) => ({
      timeS: i / 10,
      balls: Object.entries(balls).map(([id, path]) => {
        const to = i > 0 ? path[i] : undefined;
        if (to) at.set(id, to);
        const [x, y] = at.get(id) ?? [0, 0];
        return { id, kind: "1" as const, state: to ? "moving" : "rest", x, y, vx: 0, vy: 0 };
      }),
    }));
  };
  const cueOf = (balls: Record<string, Path>, named: string) =>
    cueBallOf(table(balls), named, BALL_M);

  // White goes up the table from frame 5, hits one, which sends two on.
  const SHOT: Record<string, Path> = {
    white: { 0: [0.6, 0.4], 5: [0.6, 0.6], 6: [0.6, 0.8], 7: [0.6, 0.94], 8: [0.58, 1.0] },
    one: { 0: [0.6, 1], 8: [0.62, 1.2], 9: [0.64, 1.36], 10: [0.65, 1.4] },
    two: { 0: [0.66, 1.42], 10: [0.7, 1.5], 11: [0.72, 1.55] },
    three: { 0: [0.2, 0.5] },
  };

  test("the ball that moves first, whatever it was marked as", () => {
    for (const named of Object.keys(SHOT)) expect(cueOf(SHOT, named)).toBe("white");
  });

  test("of two seen moving in the same frame, the one that ran into the other", () => {
    const both: Record<string, Path> = {
      white: { 0: [0.6, 0.8], 5: [0.6, 0.9], 6: [0.6, 1] },
      one: { 0: [0.6, 1], 5: [0.61, 1.3], 6: [0.62, 1.5] },
    };
    for (const named of ["white", "one"]) expect(cueOf(both, named)).toBe("white");
    // Neither went for the other: the marked one stays, and a third says nothing either.
    const parted: Record<string, Path> = {
      ...both,
      white: { 0: [0.6, 0.8], 5: [0.6, 0.7], 6: [0.6, 0.6] },
      three: { 0: [0.2, 0.5] },
    };
    for (const named of ["white", "one", "three"]) expect(cueOf(parted, named)).toBe(named);
  });

  test("the marked ball stays when the ball it hit close by is seen moving before it", () => {
    const late: Record<string, Path> = {
      white: { 0: [0.6, 0.94], 7: [0.6, 1.1], 8: [0.6, 1.2] },
      one: { 0: [0.6, 1], 5: [0.61, 1.3], 6: [0.62, 1.5], 7: [0.62, 1.6], 8: [0.62, 1.7] },
    };
    expect(cueOf(late, "white")).toBe("white");
  });

  test("the marked ball stays when it stops dead against the ball it hit", () => {
    const stop = (one: Path): Record<string, Path> => ({ white: { 0: [0.6, 0.94] }, one });
    expect(cueOf(stop({ 0: [0.6, 1], 5: [0.61, 1.2], 6: [0.62, 1.4] }), "white")).toBe("white");
    // One that goes off sideways was not hit by it, nor one that lay farther away.
    expect(cueOf(stop({ 0: [0.6, 1], 5: [0.8, 1], 6: [1, 1] }), "white")).toBe("one");
    expect(cueOf(stop({ 0: [0.6, 1.1], 5: [0.6, 1.3], 6: [0.6, 1.5] }), "white")).toBe("one");
  });

  test("the marked ball stays when it starts any shot, however far another ran in between", () => {
    // Put back by hand at the other end of the table before the next shot.
    const moved: Path = { 0: [0.2, 0.2], 10: [0.2, 1], 11: [0.2, 1.6], 12: [0.2, 2.2] };
    const again: Path = { 0: [0.6, 0.4], 17: [0.6, 0.5], 18: [0.6, 0.6] };
    expect(cueOf({ white: again, one: moved }, "white")).toBe("white");
    expect(cueOf({ white: { 0: [0.6, 0.4] }, one: moved }, "white")).toBe("one");
  });

  test("a ball that an arm only seemed to move just before is not the first", () => {
    const seeming: Path = { 0: [0.2, 0.2], 4: [0.2, 0.25] };
    expect(cueOf({ ...SHOT, seeming }, "three")).toBe("white");
  });

  test("when a shot shows only the ball hit by a short stroke, the marked one stays", () => {
    const short: Record<string, Path> = {
      white: { 0: [0.6, 0.8], 5: [0.6, 0.94] },
      one: { 0: [0.6, 1], 6: [0.6, 1.3], 7: [0.6, 1.6] },
      three: { 0: [0.2, 0.5] },
    };
    expect(cueOf(short, "three")).toBe("three");
    expect(cueOf(short, "white")).toBe("white");
  });

  test("if shots tell different balls, the one that ran farthest", () => {
    const byHand: Path = { 0: [0.2, 0.2], 14: [0.2, 0.3], 15: [0.2, 0.4] };
    expect(cueOf({ ...SHOT, byHand }, "three")).toBe("white");
    const before: Path = { 0: [0.2, 0.2], 3: [0.2, 0.3], 4: [0.2, 0.4] };
    const later = Object.fromEntries(
      Object.entries(SHOT).map(([id, path]) => [
        id,
        Object.fromEntries(
          Object.entries(path).map(([i, at]) => [Number(i) > 0 ? Number(i) + 3 : 0, at]),
        ),
      ]),
    );
    expect(cueOf({ ...later, before }, "three")).toBe("white");
  });

  test("the marked ball stays when nothing went far, or the clip begins with balls rolling", () => {
    expect(cueOf({ white: { 0: [0.6, 0.4] }, one: { 0: [0.6, 1] } }, "one")).toBe("one");
    const nudged: Path = { 0: [0.2, 0.2], 5: [0.2, 0.21], 6: [0.2, 0.22] };
    expect(cueOf({ white: { 0: [0.6, 0.4] }, nudged }, "white")).toBe("white");
    // The tracker takes every ball of the first frame to be at rest.
    const rolling: Path = { 0: [0.6, 1.2], 1: [0.6, 1.4], 2: [0.6, 1.6], 3: [0.6, 1.8] };
    expect(cueOf({ white: { 0: [0.6, 0.94] }, rolling }, "white")).toBe("white");
  });
});
