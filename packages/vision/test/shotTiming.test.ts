import { expect, test } from "vitest";
import { findShots } from "../src/video/shotTiming";
import type { TrackState, TrackedFrame } from "../src/video/track";

/** One letter per frame and ball: r(est), m(oving), h(idden), p(ocketed), l(ost). */
const STATES: Record<string, TrackState> = {
  r: "rest",
  m: "moving",
  h: "hidden",
  p: "pocketed",
  l: "lost",
};
/** When the ball at rest in frame `i` stopped, if it moved before: the tracker says so. */
function stoppedAt(s: string, i: number): { stoppedAtS?: number } {
  if (s[i] !== "r") return {};
  let k = i;
  while (k > 0 && s[k - 1] === "r") k--;
  return k > 0 ? { stoppedAtS: k / 10 } : {};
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
