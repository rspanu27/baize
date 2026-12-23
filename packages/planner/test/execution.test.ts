import { getTablePreset } from "@baize/tables";
import { describe, expect, test } from "vitest";
import { MAX_TIP, aimErrorFor, cueingAt, strokeGrowth } from "../src/execution";
import { railsOf } from "../src/geometry";
import { getPlayerLevel } from "../src/levels";
import { runValue } from "../src/position";
import { rateShot } from "../src/rate";
import { DEFAULT_SAFETY_OPTIONS, safetyShots } from "../src/safety";
import { planRoute } from "../src/search";
import { improveShotSteps, makeContext, playableVerticals, potCandidates } from "../src/shots";
import type { PotCandidate, Position } from "../src/shots";
import type { GameState, PlanBall, PlanInput } from "../src/types";
import { MEDIUM, TABLES, ball, must, runnerFor } from "./helpers";

const CLUB = must(getPlayerLevel("club"), "club");
const STRONG = must(getPlayerLevel("strong"), "strong");
const NAMED = TABLES.map((t) => [t.id === "custom" ? t.name : t.id, t] as const);
const pool = must(TABLES[2], "custom pool table");

function inputOf(
  table: PlanInput["table"],
  balls: PlanBall[],
  state: GameState,
  level = STRONG,
): PlanInput {
  return { table, balls, cueBallId: "cue", state, level, cloth: MEDIUM, run: runnerFor(table) };
}
const posOf = (i: PlanInput): Position => ({
  balls: i.balls,
  cueBallId: i.cueBallId,
  state: i.state,
});

describe.each(NAMED)("room for the cue on %s", (_name, table) => {
  const { widthM: W, lengthM: L } = table.playingArea;
  const rails = railsOf(table);
  const object = table.game === "snooker" ? "red" : "3";
  const cueAt = (x: number, y: number) => ball(table, "cue", "cue", x, y);
  const R = cueAt(0, 0).radiusM;

  test("in the open every tip height is there, with a level cue", () => {
    const c = cueingAt(table, rails, cueAt(W / 2, L / 2), [], 0.3);
    expect(c.lowest).toBe(-MAX_TIP);
    expect(c.growth(0)).toBeLessThan(1.1);
  });

  test("off a cushion straight behind draw is short and hard, and centre ball harder than usual", () => {
    const cue = cueAt(R, L * 0.3);
    const away = cueingAt(table, rails, cue, [], 0);
    expect(away.lowest).toBeGreaterThan(-0.35);
    expect(away.growth(away.lowest)).toBeGreaterThan(2);
    expect(away.growth(0)).toBeGreaterThan(1.7);
    // High on the ball the cue is nearly level.
    expect(away.growth(0.4)).toBeLessThan(away.growth(0) - 0.4);
    // Played along the cushion the cue is beside it, not over it.
    expect(cueingAt(table, rails, cue, [], Math.PI / 2).lowest).toBe(-MAX_TIP);
    // The farther off the cushion, the lower the tip can go, and the easier the stroke.
    const near = cueingAt(table, rails, cueAt(R + 0.008, L * 0.3), [], 0);
    const far = cueingAt(table, rails, cueAt(R + 0.3, L * 0.3), [], 0);
    expect(near.lowest).toBeLessThan(away.lowest);
    expect(far.lowest).toBeLessThan(near.lowest);
    expect(far.growth(0)).toBeLessThan(near.growth(0));
  });

  test("a ball right behind the cue ball leaves little draw, and a harder stroke still", () => {
    const cue = cueAt(W / 2, L / 2);
    const behind = (gapM: number) => ball(table, "a", object, W / 2 - 2 * R - gapM, L / 2);
    const beside = ball(table, "a", object, W / 2 - 2.2 * R, L / 2 + 3 * R);
    const over = cueingAt(table, rails, cue, [cue, behind(0.005)], 0);
    expect(over.lowest).toBeGreaterThan(-0.35);
    expect(over.growth(0)).toBeGreaterThan(2.2);
    // The more room, the easier, all the way to none in the way.
    let last = Number.POSITIVE_INFINITY;
    for (const gap of [0.005, 0.03, 0.06, 0.12, 0.3]) {
      const g = cueingAt(table, rails, cue, [cue, behind(gap)], 0).growth(0);
      expect(g).toBeLessThan(last);
      last = g;
    }
    expect(last).toBeLessThan(1.4);
    expect(cueingAt(table, rails, cue, [cue, beside], 0).lowest).toBe(-MAX_TIP);
    expect(cueingAt(table, rails, cue, [cue, behind(0.005)], Math.PI).lowest).toBe(-MAX_TIP);
  });

  test("striking a little higher never makes a sudden difference", () => {
    const cueing = cueingAt(table, rails, cueAt(R, L * 0.3), [], 0);
    for (let v = 0; v < MAX_TIP; v += 0.01) {
      const step = cueing.growth(v) - cueing.growth(v + 0.01);
      expect(step).toBeGreaterThanOrEqual(0);
      expect(step).toBeLessThan(0.15);
    }
  });
});

test("harder strokes have a wider aim error: power, side, follow and draw", () => {
  const none = { side: 0, vertical: 0 };
  expect(strokeGrowth(0, none)).toBe(1);
  expect(strokeGrowth(4, none)).toBeGreaterThan(strokeGrowth(2, none));
  expect(strokeGrowth(2, { side: 0.3, vertical: 0 })).toBeGreaterThan(strokeGrowth(2, none));
  expect(strokeGrowth(2, { side: -0.3, vertical: 0 })).toBe(
    strokeGrowth(2, { side: 0.3, vertical: 0 }),
  );
  expect(strokeGrowth(2, { side: 0, vertical: -0.3 })).toBeGreaterThan(strokeGrowth(2, none));
  const cueing = { lowest: -MAX_TIP, growth: () => 1.5 };
  const shot = { aimAngleRad: 0, speedMps: 2, tipOffset: none };
  expect(aimErrorFor(CLUB, cueing, shot)).toBeCloseTo(
    CLUB.aimErrorRad * strokeGrowth(2, none) * 1.5,
    12,
  );
});

test("tip heights that cannot be reached give way to the lowest that can", () => {
  expect(playableVerticals([-0.4, 0, 0.4], -0.499)).toEqual([-0.4, 0, 0.4]);
  expect(playableVerticals([-0.4, 0, 0.4], 0.1)).toEqual([0.1, 0.4]);
  expect(playableVerticals([-0.4, 0], 0.45)).toEqual([0.45]);
});

test("with the cue ball on a cushion, no planned shot strikes below what the cue can reach", () => {
  const { widthM: W, lengthM: L } = pool.playingArea;
  const cue = ball(pool, "cue", "cue", 0.0285, L * 0.35);
  const input = inputOf(
    pool,
    [cue, ball(pool, "1", "1", W * 0.5, L * 0.6), ball(pool, "9", "9", W * 0.3, L * 0.8)],
    { game: "nine-ball" },
  );
  const candidates = potCandidates(makeContext(input), posOf(input));
  expect(candidates.length).toBeGreaterThan(0);
  const step = must(planRoute(input).best?.steps[0], "a step");
  for (const { shot } of [...candidates, step]) {
    const c = cueingAt(pool, railsOf(pool), cue, input.balls, shot.aimAngleRad);
    expect(shot.tipOffset.vertical).toBeGreaterThanOrEqual(c.lowest - 0.02);
  }
});

test("a hanging ball is still potted with a ball just behind the cue ball", () => {
  const table = must(getTablePreset("pool-9@1"), "9 ft");
  const { widthM: W, lengthM: L } = table.playingArea;
  const cue = ball(table, "cue", "cue", 0.5, 0.5);
  for (const gap of [0, 0.01]) {
    // The object ball hangs in the near corner; the other one is on the line behind.
    const d = (2 * cue.radiusM + gap) / Math.SQRT2;
    const balls = [
      cue,
      ball(table, "1", "1", 0.06, 0.06),
      ball(table, "5", "5", cue.x + d + 1e-9, cue.y + d + 1e-9),
      ball(table, "9", "9", W * 0.5, L * 0.8),
    ];
    const input = inputOf(table, balls, { game: "nine-ball" });
    const first = must(planRoute(input).best?.steps[0], "a step");
    const { lowest } = cueingAt(table, railsOf(table), cue, balls, first.shot.aimAngleRad);
    expect(first.targetId).toBe("1");
    expect(first.shot.tipOffset.vertical).toBeGreaterThanOrEqual(lowest);
    expect(first.chance).toBeGreaterThan(0.6);
  }
});

test("a rating says when the cue cannot get as low as the shot asks", () => {
  const { widthM: W, lengthM: L } = pool.playingArea;
  const rate = (x: number, vertical: number) =>
    rateShot(
      inputOf(
        pool,
        [ball(pool, "cue", "cue", x, L * 0.3), ball(pool, "9", "9", W * 0.8, L * 0.3)],
        {
          game: "nine-ball",
        },
      ),
      { aimAngleRad: 0, speedMps: 1.5, tipOffset: { side: 0, vertical } },
    ).inReach;
  expect(rate(0.0286, -0.45)).toBe(false);
  expect(rate(0.0286, 0)).toBe(true);
  expect(rate(W * 0.4, -0.45)).toBe(true);
});

test("safeties and pots have the same errors: off a cushion both are less sure", () => {
  const { widthM: W, lengthM: L } = pool.playingArea;
  const legal = (x: number): number => {
    const balls = [
      ball(pool, "cue", "cue", x, L * 0.3),
      ball(pool, "9", "9", x + W * 0.45, L * 0.3),
    ];
    const input = inputOf(pool, balls, { game: "nine-ball" }, CLUB);
    // A thin cut: the wider the aim error, the more often the ball is missed.
    const options = {
      ...DEFAULT_SAFETY_OPTIONS,
      contacts: [0.8, 0.85, 0.9, 0.93, 0.96],
      keep: 100,
    };
    const shots = safetyShots(makeContext(input), posOf(input), options);
    return shots.reduce((sum, s) => sum + s.chance, 0);
  };
  expect(legal(0.0286)).toBeLessThan(legal(W * 0.4));
});

describe("what the rest of the run is worth", () => {
  const { widthM: W, lengthM: L } = pool.playingArea;
  const solids: GameState = { game: "eight-ball", group: "solids" };
  const value = (list: readonly (readonly [string, PlanBall["kind"], number, number])[]) => {
    const input = inputOf(
      pool,
      list.map(([id, kind, x, y]) => ball(pool, id, kind, x, y)),
      solids,
    );
    return runValue(makeContext(input), posOf(input));
  };
  const cue = ["cue", "cue", W * 0.5, L * 0.55] as const;
  const next = ["1", "1", W * 0.3, L * 0.8] as const;
  const eight = ["8", "8", W * 0.6, L * 0.3] as const;

  test("an open ball left is worth more than one with no way into a pocket", () => {
    const open = value([cue, next, ["2", "2", W * 0.7, L * 0.8], eight]);
    // The same ball with an opponent's ball on each side of it, on the cushion.
    const x = 0.0286;
    const shut = value([
      cue,
      next,
      ["2", "2", x, L * 0.4],
      ["9", "9", x, L * 0.4 + 0.058],
      ["10", "10", x, L * 0.4 - 0.058],
      ["11", "11", x + 0.058, L * 0.4],
      eight,
    ]);
    expect(open).toBeGreaterThan(shut + 0.2);
  });

  test("never more than the balls left, and 0 with nothing on", () => {
    expect(value([cue, next, eight])).toBeLessThanOrEqual(2);
    expect(value([cue])).toBe(0);
  });
});

const improveShot = (...args: Parameters<typeof improveShotSteps>): PotCandidate => {
  const it = improveShotSteps(...args);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
};

test("small steps make a shot better by the measure given, or leave it as it was", () => {
  const { widthM: W, lengthM: L } = pool.playingArea;
  const input = inputOf(
    pool,
    [
      ball(pool, "cue", "cue", W * 0.4, L * 0.35),
      ball(pool, "1", "1", W * 0.3, L * 0.7),
      ball(pool, "9", "9", W * 0.7, L * 0.2),
    ],
    { game: "nine-ball" },
  );
  const ctx = makeContext(input);
  const first = must(potCandidates(ctx, posOf(input))[0], "a candidate");
  // Nearest to a stopping place of our own.
  const near = (c: typeof first): number => {
    const track = must(
      c.outcomes[0]?.result.tracks.find((t) => t.id === "cue"),
      "cue track",
    );
    const end = must(track.segments.at(-1), "end").r0;
    return 10 - Math.hypot(end.x - W * 0.6, end.y - L * 0.45);
  };
  const better = improveShot(ctx, posOf(input), first, near, 4, 8);
  expect(near(better)).toBeGreaterThan(near(first));
  expect(better.outcomes[0]?.success).toBe(true);
  const tip = better.shot.tipOffset;
  expect(Math.hypot(tip.side, tip.vertical)).toBeLessThanOrEqual(MAX_TIP);
  expect(improveShot(ctx, posOf(input), first, () => 1, 4, 8)).toBe(first);
});
