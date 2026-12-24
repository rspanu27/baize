import { getTablePreset } from "@baize/tables";
import type { BallKind, TableSpec } from "@baize/tables";
import type { SimEvent } from "@baize/physics";
import { describe, expect, test } from "vitest";
import { bouncePoint, railsOf } from "../src/geometry";
import {
  DEFAULT_INDIRECT_OPTIONS,
  candidatesFor,
  indirectCandidates,
  indirectPairs,
} from "../src/indirect";
import { getPlayerLevel } from "../src/levels";
import { normalCdf } from "../src/math";
import { rateShot } from "../src/rate";
import { afterShot, judgeShot } from "../src/rules";
import { DEFAULT_SEARCH_OPTIONS, planRoute } from "../src/search";
import { makeContext, potCandidates, potPairs } from "../src/shots";
import type { Position } from "../src/shots";
import type { GameState, PlanBall, PlanInput, PotVia } from "../src/types";
import { BENCHMARKS } from "./fixtures";
import { MEDIUM, TABLES, ball, must, runnerFor } from "./helpers";

const STRONG = must(getPlayerLevel("strong"), "strong");
const NAMED = TABLES.map((t) => [t.id === "custom" ? t.name : t.id, t] as const);
const custom = must(TABLES[2], "custom pool table");
const snooker = must(getTablePreset("snooker-12@1"), "snooker 12 ft");

/** Balls as id, kind and shares of the playing area. */
type Layout = readonly (readonly [string, BallKind, number, number])[];

function inputOf(table: TableSpec, layout: Layout, state: GameState, level = STRONG): PlanInput {
  const { widthM, lengthM } = table.playingArea;
  return {
    table,
    balls: layout.map(([id, kind, fx, fy]) => ball(table, id, kind, widthM * fx, lengthM * fy)),
    cueBallId: "cue",
    state,
    level,
    cloth: MEDIUM,
    run: runnerFor(table),
  };
}

function positionOf(input: PlanInput): Position {
  return { balls: input.balls, cueBallId: input.cueBallId, state: input.state };
}

const REDS: GameState = { game: "eight-ball", group: "reds" };

/** Eight-ball layouts, reds to pot, where straight lines leave one kind of shot, or two cushions. */
const ONLY: readonly { readonly kind: PotVia["kind"]; readonly layout: Layout }[] = [
  {
    kind: "kick",
    layout: [
      ["cue", "cue", 0.51, 0.7],
      ["r1", "red", 0.85, 0.8],
      ["y1", "yellow", 0.94, 0.92],
      ["y2", "yellow", 0.3, 0.58],
      ["y3", "yellow", 0.19, 0.87],
      ["black", "black", 0.62, 0.74],
    ],
  },
  {
    kind: "bank",
    layout: [
      ["cue", "cue", 0.28, 0.37],
      ["r1", "red", 0.93, 0.37],
      ["y1", "yellow", 0.39, 0.27],
      ["y2", "yellow", 0.21, 0.06],
      ["y3", "yellow", 0.45, 0.79],
      ["black", "black", 0.93, 0.42],
    ],
  },
  {
    kind: "combination",
    layout: [
      ["cue", "cue", 0.64, 0.65],
      ["r1", "red", 0.22, 0.89],
      ["r2", "red", 0.17, 0.92],
      ["y1", "yellow", 0.75, 0.63],
      ["y2", "yellow", 0.72, 0.59],
      ["y3", "yellow", 0.08, 0.75],
      ["y4", "yellow", 0.15, 0.14],
      ["y5", "yellow", 0.27, 0.68],
      ["y6", "yellow", 0.31, 0.93],
      ["black", "black", 0.27, 0.76],
    ],
  },
];

/** Replays a route through the simulator: every step must pot its ball with no foul. */
function replay(
  input: PlanInput,
  steps: NonNullable<ReturnType<typeof planRoute>["best"]>["steps"],
) {
  let balls: readonly PlanBall[] = input.balls;
  let state = input.state;
  for (const step of steps) {
    const sim = input.run(balls, { ballId: "cue", ...step.shot });
    const j = judgeShot(sim, balls, "cue", state, {
      targetId: step.targetId,
      ...(step.pocketId ? { pocketId: step.pocketId } : {}),
    });
    expect(j.foul).toBe(false);
    expect(j.intendedPotted).toBe(true);
    const { via } = step;
    if (via && "firstBallId" in via) expect(j.firstHitId).toBe(via.firstBallId);
    else expect(j.firstHitId).toBe(step.targetId);
    const next = afterShot(sim, balls, "cue", state, input.table, j);
    balls = next.balls;
    state = next.state;
  }
}

describe.each(ONLY.map((o) => [o.kind, o] as const))("only a %s is on", (kind, only) => {
  test.each(NAMED)("on %s it is found, and every step pots when replayed", (_name, table) => {
    const input = inputOf(table, only.layout, REDS);
    const ctx = makeContext(input);
    expect(potPairs(ctx, positionOf(input))).toEqual([]);
    const kinds = indirectPairs(ctx, positionOf(input))
      .filter((p) => p.geometricChance >= DEFAULT_INDIRECT_OPTIONS.minChance)
      .filter(({ via }) => !("cushions" in via) || via.cushions === 1)
      .map((p) => p.via.kind);
    expect(new Set(kinds)).toEqual(new Set([kind]));

    const route = must(planRoute(input).best, "a route");
    const first = must(route.steps[0], "step 1");
    expect(first.via?.kind).toBe(kind);
    expect(first.chance).toBeGreaterThan(0.05);
    expect(route.steps.length).toBeGreaterThanOrEqual(2);
    replay(input, route.steps);

    // The cushion is really used: by the cue ball before the contact, or by the ball after it.
    const events = first.result.events;
    const hit = events.findIndex((e) => e.type === "ball-ball");
    const cushions = (from: number, to: number, id: string) =>
      events.slice(from, to).filter((e) => e.type === "ball-cushion" && e.ballId === id).length;
    const drop = events.findIndex((e) => e.type === "pocket" && e.ballId === first.targetId);
    expect(cushions(0, hit, "cue")).toBe(kind === "kick" ? 1 : 0);
    if (kind === "bank") expect(cushions(hit, drop, first.targetId)).toBeGreaterThanOrEqual(1);
  });

  test("the same input gives the same route", () => {
    const run = () => {
      const r = planRoute(inputOf(custom, only.layout, REDS));
      return {
        calls: r.runnerCalls,
        value: r.best?.expectedValue,
        steps: r.best?.steps.map(({ targetId, via, pocketId, shot, chance }) => ({
          targetId,
          via,
          pocketId,
          shot,
          chance,
        })),
      };
    };
    expect(run()).toEqual(run());
  });

  test("a hand-set one is rated like the planner's", () => {
    const input = inputOf(custom, only.layout, REDS);
    const c = must(indirectCandidates(makeContext(input), positionOf(input), [])[0], "a shot");
    expect(c.via?.kind).toBe(kind);
    const r = rateShot(input, c.shot);
    expect(r.judgement.foul).toBe(false);
    expect(r.potted).toEqual({ targetId: c.targetId, pocketId: c.pocketId });
    expect(r.chance).toBeGreaterThan(0.05);
    expect(Math.abs(r.chance - c.chance)).toBeLessThan(0.03);
  });
});

/** The kind of a shot with its length: "kick", "kick 2", "combination 3", ... */
function kindOf(via: PotVia): string {
  const longer = "cushions" in via ? via.cushions === 2 : "secondBallId" in via;
  return longer ? `${via.kind} ${via.kind === "combination" ? "3" : "2"}` : via.kind;
}

/** Eight-ball layouts, reds to pot, in which each of the longer ways is on. */
const LONGER: readonly { readonly kind: string; readonly layout: Layout }[] = [
  {
    kind: "kick 2",
    layout: [
      ["cue", "cue", 0.46, 0.82],
      ["r1", "red", 0.71, 0.11],
      ["y0", "yellow", 0.51, 0.9],
      ["y1", "yellow", 0.27, 0.06],
      ["y2", "yellow", 0.91, 0.22],
      ["y3", "yellow", 0.62, 0.41],
    ],
  },
  {
    kind: "bank 2",
    layout: [
      ["cue", "cue", 0.44, 0.73],
      ["r1", "red", 0.11, 0.71],
      ["y0", "yellow", 0.1, 0.25],
      ["y1", "yellow", 0.28, 0.25],
      ["y2", "yellow", 0.66, 0.28],
      ["y3", "yellow", 0.23, 0.32],
    ],
  },
  {
    kind: "combination 3",
    layout: [
      ["cue", "cue", 0.3, 0.71],
      ["r1", "red", 0.29, 0.75],
      ["y0", "yellow", 0.22, 0.84],
      ["r2", "red", 0.15, 0.9],
    ],
  },
  {
    kind: "carom",
    layout: [
      ["cue", "cue", 0.27, 0.6],
      ["r1", "red", 0.32, 0.67],
      ["r2", "red", 0.07, 0.96],
    ],
  },
];

describe.each(LONGER.map((o) => [o.kind, o.layout] as const))("a %s", (kind, layout) => {
  test.each(NAMED)("on %s is found and goes the way it says", (_name, table) => {
    const input = inputOf(table, layout, REDS);
    const ctx = makeContext(input);
    const pos = positionOf(input);
    const pair = must(
      indirectPairs(ctx, pos).find(
        (p) => kindOf(p.via) === kind && p.geometricChance >= DEFAULT_INDIRECT_OPTIONS.minChance,
      ),
      kind,
    );
    const ways = candidatesFor(ctx, pos, pair);
    const c = must([...ways].sort((a, b) => b.chance - a.chance)[0], "a way to play it");
    expect(c.chance).toBeGreaterThan(0.1);

    const result = input.run(input.balls, { ballId: "cue", ...c.shot });
    const j = judgeShot(result, input.balls, "cue", REDS, c);
    expect(j.foul).toBe(false);
    expect(j.intendedPotted).toBe(true);

    // What happens until the ball to pot is hit, and to it from then on until it drops.
    const { events } = result;
    const { via } = pair;
    const hit = events.findIndex(
      (e) => e.type === "ball-ball" && [e.ballId, e.otherBallId].includes(c.targetId),
    );
    const drop = events.findIndex((e) => e.type === "pocket" && e.ballId === c.targetId);
    const contacts = events
      .slice(0, hit + 1)
      .flatMap((e) => (e.type === "ball-ball" ? [[e.ballId, e.otherBallId].sort()] : []));
    const rails = (from: number, to: number, id: string) =>
      events
        .slice(from, to)
        .flatMap((e) => (e.type === "ball-cushion" && e.ballId === id ? [e.cushionId] : []));
    if (via.kind === "kick") {
      expect(contacts).toEqual([["cue", c.targetId]]);
      expect(rails(0, hit, "cue")).toEqual(pair.railIds);
      expect(pair.railIds).toHaveLength(2);
    } else if (via.kind === "bank") {
      expect(contacts).toEqual([["cue", c.targetId]]);
      expect(rails(hit, drop, c.targetId).filter((id) => id.startsWith("rail-"))).toEqual(
        pair.railIds,
      );
      expect(pair.railIds).toHaveLength(2);
    } else if (via.kind === "carom") {
      expect(contacts).toEqual([
        ["cue", via.firstBallId],
        ["cue", c.targetId],
      ]);
    } else {
      const chain = ["cue", via.firstBallId, must(via.secondBallId, "second"), c.targetId];
      for (let i = 1; i < chain.length; i++) {
        expect(contacts).toContainEqual([chain[i - 1], chain[i]].sort());
      }
    }
  });
});

describe("combinations", () => {
  /** A ball close to the pocket, and another in line behind it. */
  const lined = (first: BallKind, last: BallKind, more: Layout = []): Layout => [
    ["cue", "cue", 0.42, 0.62],
    ["first", first, 0.18, 0.84],
    ["last", last, 0.08, 0.94],
    ...more,
  ];
  const combinations = (input: PlanInput) =>
    indirectPairs(makeContext(input), positionOf(input)).filter(
      (p) => p.via.kind === "combination" || p.via.kind === "carom",
    );

  const direct = (input: PlanInput) =>
    must(
      planRoute(input, {
        ...DEFAULT_SEARCH_OPTIONS,
        indirect: { ...DEFAULT_INDIRECT_OPTIONS, maxPairs: 0 },
      }).best,
      "a direct route",
    );

  test("the 9 off the ball on is played when it beats running the rack", () => {
    const input = inputOf(
      custom,
      [
        ["cue", "cue", 0.46, 0.44],
        ["3", "3", 0.38, 0.62],
        ["9", "9", 0.1, 0.92],
        ["5", "5", 0.19, 0.63],
      ],
      { game: "nine-ball" },
    );
    // Not for want of a direct pot: the 3 has a fair one, and the rack can be run from it.
    const pots = potCandidates(makeContext(input), positionOf(input));
    expect(Math.max(...pots.map((c) => c.chance))).toBeGreaterThan(DEFAULT_INDIRECT_OPTIONS.below);
    const run = direct(input);
    expect(run.steps.map((s) => s.targetId)).toEqual(["3", "5", "9"]);

    const route = must(planRoute(input).best, "a route");
    expect(route.steps).toHaveLength(1);
    const step = must(route.steps[0], "step 1");
    expect(step.targetId).toBe("9");
    expect(step.via).toEqual({ kind: "combination", firstBallId: "3" });
    expect(step.value).toBe(3);
    expect(route.expectedValue).toBeGreaterThan(run.expectedValue);
    replay(input, route.steps);
  });

  test("the ways of playing a combination do not push out a better run", () => {
    const input = inputOf(
      custom,
      [
        ["cue", "cue", 0.32, 0.58],
        ["3", "3", 0.25, 0.77],
        ["9", "9", 0.17, 0.93],
        ["5", "5", 0.8, 0.3],
        ["6", "6", 0.5, 0.12],
        ["7", "7", 0.88, 0.7],
      ],
      { game: "nine-ball" },
    );
    const route = must(planRoute(input).best, "a route");
    expect(route.steps[0]?.via).toBeUndefined();
    expect(route.expectedValue).toBeGreaterThanOrEqual(direct(input).expectedValue);
  });

  test("a long, thin combination on the 9 does not replace a good pot", () => {
    const input = inputOf(
      custom,
      [
        ["cue", "cue", 0.35, 0.68],
        ["3", "3", 0.2, 0.84],
        ["9", "9", 0.55, 0.45],
      ],
      { game: "nine-ball" },
    );
    const route = must(planRoute(input).best, "a route");
    expect(route.steps[0]?.targetId).toBe("3");
    expect(route.steps[0]?.via).toBeUndefined();
  });

  test("a plant of two touching reds is found in snooker", () => {
    const W = snooker.playingArea.widthM;
    const L = snooker.playingArea.lengthM;
    const pocket = must(
      makeContext(inputOf(snooker, [], { game: "snooker", phase: "red" })).pockets.find(
        (p) => p.id === "corner-tl",
      ),
      "pocket",
    ).aim;
    const last = ball(snooker, "last", "red", W * 0.3, L * 0.8);
    const d = Math.hypot(pocket.x - last.x, pocket.y - last.y);
    const gap = 2 * last.radiusM + 1e-6;
    const first = {
      ...last,
      id: "first",
      x: last.x - ((pocket.x - last.x) / d) * gap,
      y: last.y - ((pocket.y - last.y) / d) * gap,
    };
    const input: PlanInput = {
      ...inputOf(snooker, [], { game: "snooker", phase: "red" }),
      balls: [ball(snooker, "cue", "cue", W * 0.62, L * 0.6), first, last],
    };
    const ctx = makeContext(input);
    const plant = must(
      indirectPairs(ctx, positionOf(input)).find(
        (p) =>
          p.target.id === "last" && p.pocket.id === "corner-tl" && p.via.kind === "combination",
      ),
      "the plant",
    );
    const best = must(candidatesFor(ctx, positionOf(input), plant)[0], "a way to play it");
    // Touching and in line with the pocket, it hardly matters how the first red is hit.
    expect(best.chance).toBeGreaterThan(0.6);
    expect(best.via).toEqual({ kind: "combination", firstBallId: "first" });
  });

  test("any ball may be potted off any ball in straight pool", () => {
    const input = inputOf(custom, lined("3", "8"), { game: "straight" });
    expect(combinations(input).some((p) => p.target.id === "last")).toBe(true);
  });

  const illegal: readonly [string, TableSpec, Layout, GameState][] = [
    ["a red onto a colour", snooker, lined("red", "pink"), { game: "snooker", phase: "red" }],
    ["a colour onto a red", snooker, lined("pink", "red"), { game: "snooker", phase: "colour" }],
    [
      "a colour onto a colour",
      snooker,
      lined("blue", "pink"),
      { game: "snooker", phase: "colour" },
    ],
    ["yellow onto green", snooker, lined("yellow", "green"), { game: "snooker", phase: "colours" }],
    ["the group onto the black", custom, lined("red", "black"), REDS],
    ["the group onto the 8", custom, lined("1", "8"), { game: "eight-ball", group: "solids" }],
    ["the opponent's ball first", custom, lined("yellow", "red", [["r", "red", 0.9, 0.2]]), REDS],
    ["the opponent's ball potted", custom, lined("red", "yellow", [["r", "red", 0.9, 0.2]]), REDS],
    [
      "a higher ball first in nine-ball",
      custom,
      lined("5", "9", [["r", "3", 0.9, 0.2]]),
      { game: "nine-ball" },
    ],
  ];
  test.each(illegal)("%s is never suggested", (_name, table, layout, state) => {
    const input = inputOf(table, layout, state);
    expect(combinations(input)).toEqual([]);
    const route = planRoute(input).best;
    expect(["combination", "carom"]).not.toContain(route?.steps[0]?.via?.kind);
    // Later steps may have a legal one (the 5 onto the 9 once the 3 is gone); none is a foul.
    if (route) replay(input, route.steps);
  });
});

describe("when they are looked for", () => {
  test("a position with a likely direct pot costs no more simulations", () => {
    const b = must(BENCHMARKS[0], "benchmark");
    const input: PlanInput = {
      table: b.table,
      balls: b.balls,
      cueBallId: "cue",
      state: b.state,
      level: STRONG,
      cloth: MEDIUM,
      run: runnerFor(b.table),
    };
    const ctx = makeContext(input);
    const direct = potCandidates(ctx, positionOf(input));
    const calls = ctx.calls;
    expect(indirectCandidates(ctx, positionOf(input), direct)).toEqual([]);
    expect(ctx.calls).toBe(calls);
  });

  test("candidates come best first, at most `maxPairs` shots of them", () => {
    const input = inputOf(custom, must(ONLY[0], "kick").layout, REDS);
    const ctx = makeContext(input);
    const found = indirectCandidates(ctx, positionOf(input), [], {
      ...DEFAULT_INDIRECT_OPTIONS,
      maxPairs: 1,
    });
    expect(found.length).toBeGreaterThan(0);
    expect(found.length).toBeLessThanOrEqual(DEFAULT_INDIRECT_OPTIONS.ways.length);
    for (let i = 1; i < found.length; i++) {
      expect(must(found[i - 1], "one").chance).toBeGreaterThanOrEqual(
        must(found[i], "next").chance,
      );
    }
  });
});

describe("bounce point", () => {
  test.each(NAMED)("on %s a ball leaves a rail at the angle it came in", (_name, table) => {
    const { widthM: W, lengthM: L } = table.playingArea;
    const rails = railsOf(table);
    expect(rails.map((r) => r.id).every((id) => id.startsWith("rail-"))).toBe(true);
    expect(rails).toHaveLength(6);
    const bottom = must(
      rails.find((r) => r.id === "rail-bottom"),
      "rail",
    );
    const r = 0.02;
    const at = must(
      bouncePoint({ x: W * 0.3, y: L * 0.2 }, { x: W * 0.8, y: L * 0.4 }, bottom, r),
      "bounce",
    );
    expect(at.y).toBeCloseTo(r, 12);
    expect((at.x - W * 0.3) / (L * 0.2 - r)).toBeCloseTo((W * 0.8 - at.x) / (L * 0.4 - r), 9);
    // Towards a point behind the rail, or into the pocket opening: no bounce.
    expect(bouncePoint({ x: W / 2, y: L / 2 }, { x: W / 2, y: 0 }, bottom, r)).toBeUndefined();
    expect(
      bouncePoint({ x: W * 0.01, y: L / 2 }, { x: W * 0.02, y: L / 2 }, bottom, r),
    ).toBeUndefined();
  });
});

/** Inverse of the normal distribution function, by bisection (test-only). */
function normalQuantile(p: number): number {
  let lo = -8;
  let hi = 8;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (normalCdf(mid) < p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Deterministic pseudo-random numbers for test layouts (a 32-bit LCG). */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

test("ways of playing a shot that the top speed makes the same are tried once", () => {
  const input = inputOf(custom, must(ONLY[1], "bank").layout, REDS);
  const ctx = makeContext(input);
  const pos = positionOf(input);
  const pair = must(
    indirectPairs(ctx, pos).find((p) => p.via.kind === "bank"),
    "a bank",
  );
  const shots = candidatesFor(ctx, pos, pair, {
    ...DEFAULT_INDIRECT_OPTIONS,
    maxSpeedMps: pair.leastSpeedMps * 1.2,
  }).map((c) => JSON.stringify([c.shot.speedMps, c.shot.tipOffset]));
  expect(new Set(shots).size).toBe(shots.length);
});

describe("a ball left in a pocket's mouth", () => {
  // Found by the review: after the first shot the 1 stops past the cushion line without
  // dropping, where no shot can start, and the search ended with an error.
  const at = (id: string, kind: BallKind, x: number, y: number) => ball(custom, id, kind, x, y);
  const balls = [
    at("cue", "cue", 0.888, 1.721),
    at("n1", "1", 0.524, 1.559),
    at("n2", "2", 0.259, 1.926),
    at("n3", "3", 0.071, 1.137),
    at("n6", "6", 0.255, 0.604),
  ];
  const input: PlanInput = {
    table: custom,
    balls,
    cueBallId: "cue",
    state: { game: "nine-ball" },
    level: must(getPlayerLevel("beginner"), "beginner"),
    cloth: MEDIUM,
    run: runnerFor(custom),
  };

  test("does not stop the search", () => {
    expect(planRoute(input).done).toBe(true);
  });

  const shot = { ballId: "cue", aimAngleRad: 1, speedMps: 1, tipOffset: { side: 0, vertical: 0 } };

  /** The balls after a shot that stops the 1 and the 2 at given places. */
  const after = (
    from: readonly PlanBall[],
    places: Record<string, { x: number; y: number }>,
  ): PlanBall[] => {
    const result = input.run(from, shot);
    const moved: typeof result = {
      ...result,
      tracks: result.tracks.map((t) => {
        const to = places[t.id];
        if (!to) return t;
        const last = must(t.segments.at(-1), "segment");
        const still = { ...last, state: "stationary" as const, r0: to };
        return { ...t, segments: [{ ...still, v0: { x: 0, y: 0 }, a: { x: 0, y: 0 } }] };
      }),
    };
    const judgement = judgeShot(result, from, "cue", input.state);
    return afterShot(moved, from, "cue", input.state, custom, judgement).balls;
  };

  test("is played from just inside, clear of the others", () => {
    const next = after(balls, { n1: { x: 0.02, y: 0.045 }, n2: { x: 0.0285, y: 0.05 } });
    expect(next.map((b) => b.id)).toEqual(balls.map((b) => b.id));
    expect(() => input.run(next, shot)).not.toThrow();
  });

  test.each(["n1", "n2"])("the less certain of two balls gives way (%s)", (unsure) => {
    // The 1 past the cushion line, touching the 2: once it is inside, one of them must move.
    const places = { n1: { x: 0.02, y: 0.5 }, n2: { x: 0.02 + 0.05716, y: 0.5 } };
    const from = balls.map((b) => (b.id === unsure ? { ...b, confidence: 0.4 } : b));
    const next = after(from, places);
    const byId = (id: string) =>
      must(
        next.find((b) => b.id === id),
        id,
      );
    expect(byId(unsure).confidence).toBe(0.4);
    if (unsure === "n1") {
      expect(byId("n2")).toMatchObject(places.n2);
    } else {
      expect(byId("n1").y).toBe(places.n1.y);
      expect(byId("n2").x).toBeGreaterThan(places.n2.x);
    }
    expect(() => input.run(next, shot)).not.toThrow();
  });
});

test("a simulation stopped at its limits is not taken for a pot", () => {
  const input = inputOf(custom, must(ONLY[1], "bank").layout, REDS);
  const cutOff: PlanInput = {
    ...input,
    run: (balls, shot) => ({ ...input.run(balls, shot), status: "eventLimit" }),
  };
  const pos = positionOf(input);
  expect(indirectCandidates(makeContext(input), pos, [])).not.toEqual([]);
  expect(indirectCandidates(makeContext(cutOff), pos, [])).toEqual([]);
});

describe("a pot counts only when it went the way the shot says", () => {
  /** The ways to play a kind of shot when the simulator tells another story of them. */
  const told = (
    kind: string,
    layout: Layout,
    change: (events: readonly SimEvent[]) => SimEvent[],
  ) => {
    const input = inputOf(custom, layout, REDS);
    const ctx = makeContext({
      ...input,
      run: (balls, shot) => {
        const result = input.run(balls, shot);
        return { ...result, events: change(result.events) };
      },
    });
    const pos = positionOf(input);
    return indirectPairs(ctx, pos)
      .filter(
        (p) => kindOf(p.via) === kind && p.geometricChance >= DEFAULT_INDIRECT_OPTIONS.minChance,
      )
      .flatMap((pair) => [...candidatesFor(ctx, pos, pair)]);
  };
  const layoutOf = (kind: string): Layout =>
    must(
      [...ONLY, ...LONGER].find((o) => o.kind === kind),
      kind,
    ).layout;
  const hit = (ballId: string, otherBallId: string): SimEvent => ({
    type: "ball-ball",
    t: 0,
    ballId,
    otherBallId,
    point: { x: 0, y: 0 },
  });
  const same = (events: readonly SimEvent[]) => [...events];

  test.each(["kick", "kick 2"])("a %s off other cushions does not", (kind) => {
    const layout = layoutOf(kind);
    expect(told(kind, layout, same)).not.toEqual([]);
    const elsewhere = (events: readonly SimEvent[]) =>
      events.map((e) =>
        e.type === "ball-cushion" && e.ballId === "cue" ? { ...e, cushionId: "rail-other" } : e,
      );
    expect(told(kind, layout, elsewhere)).toEqual([]);
  });

  test.each(["kick", "bank"])("a %s that meets another ball first does not", (kind) => {
    // A legal ball, so that it is no foul: only not the shot that was announced.
    const layout: Layout = [...layoutOf(kind), ["r9", "red", 0.5, 0.05]];
    const by = (events: readonly SimEvent[]) => [hit("cue", "r9"), ...events];
    expect(told(kind, layout, same)).not.toEqual([]);
    expect(told(kind, layout, by)).toEqual([]);
  });

  test("a combination whose last ball was set off by another does not", () => {
    const layout: Layout = [...layoutOf("combination 3"), ["r9", "red", 0.5, 0.05]];
    expect(told("combination 3", layout, same)).not.toEqual([]);
    const other = (events: readonly SimEvent[]) => {
      const at = events.findIndex(
        (e) => e.type === "ball-ball" && (e.ballId === "r2" || e.otherBallId === "r2"),
      );
      return at < 0 ? [...events] : [...events.slice(0, at), hit("r2", "r9"), ...events.slice(at)];
    };
    expect(told("combination 3", layout, other)).toEqual([]);
  });
});

test("a carom is found to either side of the ball it goes off", () => {
  const { layout } = must(
    LONGER.find((o) => o.kind === "carom"),
    "carom",
  );
  for (const mirrored of [false, true]) {
    const input = inputOf(
      custom,
      layout.map(([id, kind, x, y]) => [id, kind, mirrored ? 1 - x : x, y] as const),
      REDS,
    );
    const pairs = indirectPairs(makeContext(input), positionOf(input));
    expect(pairs.some((p) => p.via.kind === "carom" && p.target.id === "r2")).toBe(true);
  }
});

describe("chances are honest", () => {
  const cases = [
    { table: 0, level: "club" },
    { table: 1, level: "pro" },
    { table: 2, level: "strong" },
  ] as const;
  test.each(cases)("they agree with replays (table $table, $level)", (cs) => {
    const table = must(TABLES[cs.table], "table");
    const level = must(getPlayerLevel(cs.level), "level");
    const rand = lcg(20261222);
    const N = 48;
    const aimZ = Array.from({ length: N }, (_, i) => normalQuantile((i + 0.5) / N));
    // Speed errors paired with aim errors in a fixed scrambled order.
    const speedZ = aimZ.map((_, i) => must(aimZ[(i * 29 + 7) % N], "z"));
    const seen = {
      kick: 0,
      "kick 2": 0,
      bank: 0,
      "bank 2": 0,
      combination: 0,
      "combination 3": 0,
      carom: 0,
    };
    // Straight-line estimates against the simulator's chances, for each kind.
    const lines = new Map<string, { estimate: number; chance: number }>();
    const gaps: number[] = [];
    const bins = new Map<number, { p: number; o: number; n: number }>();
    for (let k = 0; k < 150; k++) {
      // The third ball near the second, so that combinations come up.
      const [ax, ay] = [0.15 + 0.7 * rand(), 0.15 + 0.7 * rand()];
      const input = inputOf(
        table,
        [
          ["cue", "cue", 0.15 + 0.7 * rand(), 0.1 + 0.4 * rand()],
          ["a", "3", ax, ay],
          ["b", "4", ax + 0.1 * (rand() < 0.5 ? -1 : 1), ay + 0.06],
          ["c", "5", ax + (ax < 0.5 ? 0.2 : -0.2), ay + 0.1],
        ],
        { game: "straight" },
        level,
      );
      const ctx = makeContext(input);
      const pos = positionOf(input);
      for (const kind of Object.keys(seen) as (keyof typeof seen)[]) {
        if (seen[kind] >= 7) continue;
        const pair = indirectPairs(ctx, pos).find(
          (p) => kindOf(p.via) === kind && p.geometricChance >= DEFAULT_INDIRECT_OPTIONS.minChance,
        );
        // The way the planner would suggest.
        const c = pair && [...candidatesFor(ctx, pos, pair)].sort((a, b) => b.chance - a.chance)[0];
        const sum = lines.get(kind) ?? { estimate: 0, chance: 0 };
        // Also where the simulator found no way to play it.
        if (pair) {
          lines.set(kind, {
            estimate: sum.estimate + pair.geometricChance,
            chance: sum.chance + (c?.chance ?? 0),
          });
        }
        if (!c) continue;
        seen[kind]++;
        let hits = 0;
        for (let i = 0; i < N; i++) {
          const result = input.run(input.balls, {
            ballId: "cue",
            aimAngleRad: c.shot.aimAngleRad + must(aimZ[i], "z") * level.aimErrorRad,
            speedMps: c.shot.speedMps * (1 + must(speedZ[i], "z") * level.speedError),
            tipOffset: c.shot.tipOffset,
          });
          const j = judgeShot(result, input.balls, "cue", input.state, {
            targetId: c.targetId,
            pocketId: c.pocketId,
          });
          if (j.intendedPotted && !j.foul) hits++;
        }
        const b = Math.min(4, Math.floor(c.chance * 5));
        const e = bins.get(b) ?? { p: 0, o: 0, n: 0 };
        gaps.push(Math.abs(c.chance - hits / N));
        bins.set(b, { p: e.p + c.chance, o: e.o + hits / N, n: e.n + 1 });
      }
    }
    // Every kind is in the sample; three balls in a row are rarely on for the best player.
    for (const [kind, n] of Object.entries(seen)) {
      expect(n, kind).toBeGreaterThanOrEqual(kind === "combination 3" ? 1 : 3);
    }
    // The straight-line estimate, which decides what is simulated at all, does not promise much
    // more than the simulator finds, for any kind (without `SHARE_OF_LINES` up to 2.1 times).
    for (const [kind, l] of lines) expect(l.estimate / l.chance, kind).toBeLessThan(1.6);
    // Average gap in bins of predicted chance (0-0.2, ..., 0.8-1).
    let gap = 0;
    for (const e of bins.values()) gap += Math.abs(e.p - e.o) / e.n;
    gap /= bins.size;
    console.log("calibration", cs.level, JSON.stringify(seen), "mean bin gap", gap.toFixed(3));
    expect(gap).toBeLessThanOrEqual(0.1);
    // And shot by shot, where errors one way cannot make up for errors the other way.
    expect(gaps.reduce((a, g) => a + g, 0) / gaps.length).toBeLessThanOrEqual(0.1);
  });
});
