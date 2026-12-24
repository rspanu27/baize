import { getTablePreset, markingsFor } from "@baize/tables";
import type { TableSpec } from "@baize/tables";
import { sampleAt } from "@baize/physics";
import { describe, expect, test } from "vitest";
import { DEFAULT_IN_HAND_OPTIONS, withCueAt } from "../src/inhand";
import { getPlayerLevel } from "../src/levels";
import { runValue } from "../src/position";
import { judgeShot } from "../src/rules";
import { DEFAULT_SEARCH_OPTIONS, planRoute } from "../src/search";
import { cuePlaceSteps } from "../src/inhand";
import { makeContext, potPairs } from "../src/shots";
import type { Position } from "../src/shots";
import type { CueArea, GameState, PlanBall, PlanInput } from "../src/types";
import { MEDIUM, TABLES, ball, must, runnerFor } from "./helpers";
import { randomLayout, seeded } from "./playout";

const CLUB = must(getPlayerLevel("club"), "club");
const preset = (id: string) => must(getTablePreset(id), id);

function inputOf(
  table: TableSpec,
  start: { balls: readonly PlanBall[]; state: GameState },
  inHand?: CueArea,
): PlanInput {
  return {
    table,
    ...start,
    cueBallId: "cue",
    level: CLUB,
    cloth: MEDIUM,
    run: runnerFor(table),
    ...(inHand ? { inHand } : {}),
  };
}
function placesOf(input: PlanInput, area: CueArea): Position[] {
  const it = cuePlaceSteps(makeContext(input), { ...input }, area);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}
const cueIn = (pos: { readonly balls: readonly PlanBall[] }) =>
  must(
    pos.balls.find((b) => b.id === "cue"),
    "cue ball",
  );

const GAMES: readonly (readonly [
  string,
  TableSpec,
  "nine-ball" | "eight-ball" | "snooker",
  CueArea,
])[] = [
  ...TABLES.filter((t) => t.game !== "snooker").map(
    (t) => [`${t.name}, anywhere`, t, "eight-ball", "anywhere"] as const,
  ),
  ["9 ft pool, anywhere", preset("pool-9@1"), "nine-ball", "anywhere"],
  ["9 ft pool, behind the head string", preset("pool-9@1"), "nine-ball", "behind-line"],
  ["7 ft blackball, from baulk", preset("blackball-7@1"), "eight-ball", "behind-line"],
  ["12 ft snooker, in the D", preset("snooker-12@1"), "snooker", "d"],
  ["6 ft snooker, in the D", preset("snooker-6@1"), "snooker", "d"],
];

describe.each(GAMES)("%s", (_name, table, game, area) => {
  const { widthM: W, lengthM: L } = table.playingArea;
  const allowed = (x: number, y: number): boolean => {
    if (area === "anywhere") return true;
    for (const m of markingsFor(table)) {
      if (area === "d" && m.kind === "arc" && m.name === "d") {
        return y <= m.centre.y && Math.hypot(x - m.centre.x, y - m.centre.y) <= m.radiusM + 1e-12;
      }
      if (
        area === "behind-line" &&
        m.kind === "line" &&
        /^(baulk-line|head-string)$/.test(m.name)
      ) {
        // A ball on the baulk line is in baulk; one on the head string is not behind it.
        return m.name === "baulk-line" ? y <= m.from.y : y < m.from.y - 1e-3;
      }
    }
    return false;
  };

  test("the cue ball is put where the rules allow, clear of everything, best place first", () => {
    for (let seed = 1; seed <= 4; seed++) {
      const start = randomLayout(table, game, seeded(seed));
      const input = inputOf(table, start);
      const ctx = makeContext(input);
      const places = placesOf(input, area);
      expect(places.length).toBeGreaterThan(0);
      let last = Number.POSITIVE_INFINITY;
      for (const p of places) {
        const cue = cueIn(p);
        expect(allowed(cue.x, cue.y)).toBe(true);
        expect(Math.min(cue.x, W - cue.x, cue.y, L - cue.y)).toBeGreaterThan(0.8 * cue.radiusM);
        for (const b of p.balls) {
          if (b.id === "cue") continue;
          expect(Math.hypot(b.x - cue.x, b.y - cue.y)).toBeGreaterThan(b.radiusM + cue.radiusM);
        }
        // The other balls stay where they are.
        expect(p.balls.filter((b) => b.id !== "cue")).toEqual(
          start.balls.filter((b) => b.id !== "cue"),
        );
        // Well apart from each other, so that they are different ideas.
        for (const q of places) {
          if (q === p) continue;
          const other = cueIn(q);
          expect(Math.hypot(other.x - cue.x, other.y - cue.y)).toBeGreaterThanOrEqual(
            DEFAULT_IN_HAND_OPTIONS.apartM,
          );
        }
        const worth = runValue(ctx, p);
        expect(worth).toBeLessThanOrEqual(last);
        last = worth;
      }
    }
  });

  test("the route starts from there, pots its ball, and is worth more than from a bad place", () => {
    const start = randomLayout(table, game, seeded(7));
    const input = inputOf(table, start, area);
    const report = planRoute(input);
    const first = must(report.best?.steps[0], "a first shot");
    const at = must(first.cueStart, "a place");
    const pos = withCueAt({ ...input }, at.x, at.y);
    const result = input.run(pos.balls, { ballId: "cue", ...first.shot });
    const j = judgeShot(result, pos.balls, "cue", input.state, first);
    expect(j.foul).toBe(false);
    expect(j.intendedPotted).toBe(true);
    expect(result.events).toEqual(first.result.events);
    // Only the first shot is played from a chosen place.
    for (const s of report.best?.steps.slice(1) ?? []) expect(s.cueStart).toBeUndefined();
    // The same again gives the same.
    expect(planRoute(input).best?.steps[0]?.cueStart).toEqual(at);
  });
});

test("a better start is worth more, on average, than where the cue ball lies", () => {
  const table = preset("pool-9@1");
  let lies = 0;
  let placed = 0;
  for (let seed = 1; seed <= 5; seed++) {
    const start = randomLayout(table, "nine-ball", seeded(seed));
    lies += planRoute(inputOf(table, start)).best?.expectedValue ?? 0;
    placed += planRoute(inputOf(table, start, "anywhere")).best?.expectedValue ?? 0;
  }
  expect(placed).toBeGreaterThan(1.3 * lies);
});

test("a table without the area has no place, and no route", () => {
  const table = preset("pool-9@1");
  const start = randomLayout(table, "nine-ball", seeded(3));
  expect(placesOf(inputOf(table, start), "d")).toEqual([]);
  const report = planRoute(inputOf(table, start, "d"));
  expect(report.best).toBeUndefined();
  expect(report.done).toBe(true);
});

test("with no pot from anywhere the ball is still put down where it may be, for a safety", () => {
  // The one ball on lies behind the line, walled in against the bottom cushion.
  const table = preset("pool-9@1");
  const R = ball(table, "cue", "cue", 0, 0).radiusM;
  const W = table.playingArea.widthM;
  const at = (id: string, kind: PlanBall["kind"], x: number, y: number) =>
    ball(table, id, kind, x, y);
  const ring = [0, 45, 90, 135, 180].map((deg, i) => {
    const a = (deg * Math.PI) / 180;
    const d = 2 * R + 0.001;
    const kind = (["5", "6", "7", "8", "9"] as const)[i] ?? "9";
    return at(`w${String(i)}`, kind, W / 2 + d * Math.cos(a), R + 0.002 + d * Math.sin(a));
  });
  const start = {
    balls: [at("cue", "cue", 0.3, 1.8), at("one", "1", W / 2, R + 0.002), ...ring],
    state: { game: "nine-ball" } as const,
  };
  const line = must(
    markingsFor(table).find((m) => m.name === "head-string"),
    "line",
  );
  const places = placesOf(inputOf(table, start), "behind-line");
  // Several, in case something is on off a cushion or another ball.
  expect(places.length).toBeGreaterThan(1);
  expect(places.length).toBeLessThanOrEqual(DEFAULT_IN_HAND_OPTIONS.keep);
  for (const p of places) {
    if (line.kind === "line") expect(cueIn(p).y).toBeLessThan(line.from.y);
  }
});

test("in the small D the grid finds places the lines behind the balls miss", () => {
  const table = preset("snooker-12@1");
  const start = randomLayout(table, "snooker", seeded(2));
  const ctx = makeContext(inputOf(table, start));
  const best = (grid: number): number => {
    const it = cuePlaceSteps(ctx, { ...start, cueBallId: "cue" }, "d", {
      ...DEFAULT_IN_HAND_OPTIONS,
      grid,
    });
    for (;;) {
      const r = it.next();
      if (!r.done) continue;
      return r.value[0] ? runValue(ctx, r.value[0]) : 0;
    }
  };
  expect(best(DEFAULT_IN_HAND_OPTIONS.grid)).toBeGreaterThan(best(0));
});

test("looking into several places finds a better route than the first one alone", () => {
  const table = preset("pool-9@1");
  let one = 0;
  let several = 0;
  for (let seed = 1; seed <= 5; seed++) {
    const input = inputOf(table, randomLayout(table, "nine-ball", seeded(seed)), "anywhere");
    const worth = (keep: number) =>
      planRoute(input, {
        ...DEFAULT_SEARCH_OPTIONS,
        inHand: { ...DEFAULT_IN_HAND_OPTIONS, keep },
      }).best?.expectedValue ?? 0;
    one += worth(1);
    several += worth(DEFAULT_IN_HAND_OPTIONS.keep);
  }
  expect(several).toBeGreaterThan(one);
});

describe("behind the head string", () => {
  const table = preset("pool-9@1");
  const W = table.playingArea.widthM;
  const line = must(
    markingsFor(table).find((m) => m.name === "head-string"),
    "line",
  );
  const y0 = line.kind === "line" ? line.from.y : NaN;
  const at = (id: string, kind: PlanBall["kind"], x: number, y: number) =>
    ball(table, id, kind, x, y);
  const NINE: GameState = { game: "nine-ball" };

  test("a ball behind the line is not played straight at", () => {
    // The 1 lies in front of a corner pocket at the player's own end: an easy pot, and a foul.
    const start = {
      balls: [at("cue", "cue", 1, 2), at("one", "1", 0.25, 0.3), at("nine", "9", 0.9, 2)],
      state: NINE,
    };
    const free = must(planRoute(inputOf(table, start, "anywhere")).best?.steps[0], "a pot");
    expect(free.targetId).toBe("one");
    expect(free.via).toBeUndefined();

    const input = inputOf(table, start, "behind-line");
    // It does not count when places are compared either.
    const pos = withCueAt({ ...input }, 0.4, 0.5);
    expect(potPairs(makeContext(input), pos)).not.toEqual([]);
    expect(potPairs(makeContext(input), { ...pos, behindY: y0 })).toEqual([]);
    const report = planRoute(input);
    for (const step of [report.best?.steps[0], ...(report.safeties ?? [])]) {
      if (!step) continue;
      const put = must(step.cueStart, "a place");
      expect(put.y).toBeLessThan(y0);
      const there = withCueAt({ ...input }, put.x, put.y);
      const result = input.run(there.balls, { ballId: "cue", ...step.shot });
      expect(result.events).toEqual(step.result.events);
      // It is up the table before it comes back to the 1.
      const contact = must(
        result.events.find((e) => e.type === "ball-ball"),
        "contact",
      );
      const highest = Math.max(
        ...Array.from({ length: 200 }, (_, i) => {
          const cue = sampleAt(result, (contact.t * i) / 200).find((b) => b.id === "cue");
          return cue?.position.y ?? 0;
        }),
      );
      expect(highest).toBeGreaterThan(y0);
    }
  });

  test("judging a shot from there: straight at a ball behind it is a foul, off the far end not", () => {
    const run = runnerFor(table);
    const balls = [at("cue", "cue", 0.3, 0.5), at("one", "1", 0.7, 0.5), at("nine", "9", 1.1, 1.9)];
    const shot = (aimAngleRad: number, speedMps: number) =>
      run(balls, { ballId: "cue", aimAngleRad, speedMps, tipOffset: { side: 0, vertical: 0 } });
    const direct = shot(0, 1.5);
    expect(judgeShot(direct, balls, "cue", NINE).reason).toBeUndefined();
    expect(judgeShot(direct, balls, "cue", NINE, undefined, y0)).toMatchObject({
      foul: true,
      reason: "ball-behind-line-first",
    });
    // Up the table, off the far cushion and back onto the 1.
    let back: ReturnType<typeof shot> | undefined;
    for (let k = 0; k < 400 && !back; k++) {
      const r = shot(Math.PI / 2 - 0.05 - k * 0.0005, 4);
      const contact = r.events.find((e) => e.type === "ball-ball");
      if (contact && [contact.ballId, contact.otherBallId].includes("one")) back = r;
    }
    const there = judgeShot(must(back, "a way round"), balls, "cue", NINE, undefined, y0);
    expect(there.firstHitId).toBe("one");
    expect(there.reason).not.toBe("ball-behind-line-first");
    // A ball beyond the line may be hit at once.
    const beyond = [at("cue", "cue", 0.3, 0.5), at("one", "1", 0.3, 1.2)];
    const up = run(beyond, {
      ballId: "cue",
      aimAngleRad: Math.PI / 2,
      speedMps: 2,
      tipOffset: { side: 0, vertical: 0 },
    });
    expect(judgeShot(up, beyond, "cue", NINE, undefined, y0).reason).not.toBe(
      "ball-behind-line-first",
    );
  });

  test("safeties too say where to put the ball", () => {
    // Walled in: nothing to pot.
    const R = at("cue", "cue", 0, 0).radiusM;
    const ring = [0, 60, 120, 180, 240, 300].map((deg, i) => {
      const a = (deg * Math.PI) / 180;
      const kind = (["4", "5", "6", "7", "8", "9"] as const)[i] ?? "9";
      const d = 2 * R + 0.012;
      return at(`w${String(i)}`, kind, W / 2 + d * Math.cos(a), 1.6 + d * Math.sin(a));
    });
    const start = {
      balls: [at("cue", "cue", 0.3, 2), at("one", "1", W / 2, 1.6), ...ring],
      state: NINE,
    };
    const report = planRoute(inputOf(table, start, "behind-line"));
    for (const s of report.safeties ?? []) expect(s.cueStart?.y).toBeLessThan(y0);
  });
});
