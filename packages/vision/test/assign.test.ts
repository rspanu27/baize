import { describe, expect, test } from "vitest";
import { NO_PLACE_COST, assign } from "../src/video/assign";
import type { Match } from "../src/video/assign";

const match = (ball: number, blob: number, cost: number, u: number): Match => ({
  ball,
  blob,
  cost,
  at: { u, v: 0 },
  radiusPx: 10,
  expectedPx: 300,
});
const chosen = (matches: Match[], px: number[]) =>
  Object.fromEntries([...assign(matches, px)].map(([ball, m]) => [ball, m.blob]));

describe("assign", () => {
  test("a ball that stopped where it hit another does not take the other's place", () => {
    // Ball 0 was heading for blob 1, where ball 1 now is; blob 0 is farther but ball 0's own.
    const matches = [match(0, 1, 0.5, 100), match(0, 0, 0.8, 60), match(1, 1, 0.55, 100)];
    expect(chosen(matches, [310, 310])).toEqual({ 0: 0, 1: 1 });
    // Alone, ball 0 does take the nearer place.
    expect(chosen(matches.slice(0, 2), [310, 310])).toEqual({ 0: 1 });
  });

  test("two blobs of one ball are one place", () => {
    // A striped ball in two pieces, both centred at 100: the second ball must not take one.
    const matches = [match(0, 0, 0.2, 100), match(0, 1, 0.25, 101), match(1, 1, 0.3, 101)];
    expect(Object.keys(chosen(matches, [200, 100]))).toEqual(["0"]);
  });

  test("a blob holds as many balls as it is large enough for, or as are told apart in it", () => {
    const pair = [match(0, 0, 0.2, 100), match(1, 0, 0.3, 104)];
    expect(chosen(pair, [600])).toEqual({ 0: 0, 1: 0 });
    expect(chosen(pair, [310])).toEqual({ 0: 0 });
    // Two balls overlapping in the picture, each found by its colour.
    expect(chosen([pair[0] as Match, match(1, 0, 0.3, 114)], [310])).toEqual({ 0: 0, 1: 0 });
  });

  test("a place that costs too much is not taken", () => {
    expect(chosen([match(0, 0, NO_PLACE_COST + 0.01, 100)], [310])).toEqual({});
  });
});
