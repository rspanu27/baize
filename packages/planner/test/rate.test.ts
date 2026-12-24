import { getTablePreset } from "@baize/tables";
import { describe, expect, test } from "vitest";
import { getPlayerLevel } from "../src/levels";
import { rateShot } from "../src/rate";
import { makeContext, potCandidates } from "../src/shots";
import type { PlanInput } from "../src/types";
import { MEDIUM, TABLES, ball, must, runnerFor } from "./helpers";

const STRONG = must(getPlayerLevel("strong"), "strong");
const table = must(TABLES[2], "custom pool table");
const W = table.playingArea.widthM;
const L = table.playingArea.lengthM;

const input: PlanInput = {
  table,
  balls: [
    ball(table, "cue", "cue", W * 0.4, L * 0.35),
    ball(table, "1", "1", W * 0.3, L * 0.7),
    ball(table, "9", "9", W * 0.7, L * 0.2),
  ],
  cueBallId: "cue",
  state: { game: "nine-ball" },
  level: STRONG,
  cloth: MEDIUM,
  run: runnerFor(table),
};

describe("rating a shot set up by hand", () => {
  test("the planner's own shot rates about as the planner says", () => {
    const ctx = makeContext(input);
    const best = must(
      potCandidates(ctx, { balls: input.balls, cueBallId: "cue", state: input.state })[0],
      "a candidate",
    );
    const r = rateShot(input, best.shot);
    expect(r.potted).toEqual({ targetId: best.targetId, pocketId: best.pocketId });
    expect(r.judgement.foul).toBe(false);
    // Aimed at the middle of its window, the rating's window is about symmetric and its
    // chance is close to the planner's.
    const w = must(r.window, "window");
    expect(Math.abs(w.high - w.low)).toBeLessThan(0.25 * (w.high + w.low));
    expect(Math.abs(r.chance - best.chance)).toBeLessThan(0.1);
    expect(r.leaves).toBeGreaterThanOrEqual(0);
    expect(r.runnerCalls).toBeGreaterThan(3);
  });

  test("a cue raised by hand makes the shot harder, the more the steeper", () => {
    const ctx = makeContext(input);
    const best = must(
      potCandidates(ctx, { balls: input.balls, cueBallId: "cue", state: input.state })[0],
      "a candidate",
    );
    // Without side the ball goes the same way: only the aim is less sure.
    const shot = { ...best.shot, tipOffset: { side: 0, vertical: 0 } };
    const chanceAt = (deg: number) =>
      rateShot(input, { ...shot, elevationRad: (deg * Math.PI) / 180 }).chance;
    const level = rateShot(input, shot).chance;
    expect(level).toBeGreaterThan(0.2);
    expect(chanceAt(0)).toBe(level);
    expect(chanceAt(10)).toBeLessThan(level - 0.01);
    expect(chanceAt(30)).toBeLessThan(chanceAt(10) - 0.01);
  });

  test("an aim off the middle of the window rates lower", () => {
    const ctx = makeContext(input);
    const best = must(
      potCandidates(ctx, { balls: input.balls, cueBallId: "cue", state: input.state })[0],
      "a candidate",
    );
    const centred = rateShot(input, best.shot);
    const w = must(centred.window, "window");
    const off = rateShot(input, {
      ...best.shot,
      aimAngleRad: best.shot.aimAngleRad + 0.7 * w.high,
    });
    expect(off.potted).toEqual(centred.potted);
    expect(off.chance).toBeLessThan(centred.chance);
  });

  test("a miss rates zero", () => {
    const r = rateShot(input, {
      aimAngleRad: -Math.PI / 2,
      speedMps: 1,
      tipOffset: { side: 0, vertical: 0 },
    });
    expect(r.chance).toBe(0);
    expect(r.potted).toBeUndefined();
    expect(r.leaves).toBe(0);
  });
});

test("in hand behind the head string, a shot straight at a ball behind it rates as a foul", () => {
  const pool = must(getTablePreset("pool-9@1"), "9 ft");
  const start = (x: number, y: number): PlanInput => ({
    ...input,
    table: pool,
    // The 1 in front of a corner pocket at the player's own end.
    balls: [ball(pool, "cue", "cue", x, y), ball(pool, "1", "1", 0.15, 0.15)],
    run: runnerFor(pool),
  });
  const shot = {
    aimAngleRad: Math.atan2(-1, -1),
    speedMps: 2,
    // With draw, so that the cue ball does not follow the 1 in.
    tipOffset: { side: 0, vertical: -0.4 },
  };
  const behind = start(0.45, 0.45);
  expect(rateShot(behind, shot).chance).toBeGreaterThan(0.5);
  for (const inHand of ["anywhere", "d"] as const) {
    expect(rateShot({ ...behind, inHand }, shot).chance).toBeGreaterThan(0.5);
  }
  const rated = rateShot({ ...behind, inHand: "behind-line" }, shot);
  expect(rated.chance).toBe(0);
  expect(rated.judgement.reason).toBe("ball-behind-line-first");
  // A cue ball that was not put behind the line is played as it lies.
  const beyond = start(0.95, 0.95);
  const free = rateShot({ ...beyond, inHand: "behind-line" }, shot).judgement;
  expect(free.firstHitId).toBe("1");
  expect(free).toEqual(rateShot(beyond, shot).judgement);
});
