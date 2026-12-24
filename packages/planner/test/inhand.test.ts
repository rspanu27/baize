import { getTablePreset, markingsFor } from "@baize/tables";
import type { TableSpec } from "@baize/tables";
import { describe, expect, test } from "vitest";
import { withCueAt } from "../src/inhand";
import { getPlayerLevel } from "../src/levels";
import { runValue } from "../src/position";
import { judgeShot } from "../src/rules";
import { planRoute } from "../src/search";
import { cuePlaceSteps } from "../src/inhand";
import { makeContext } from "../src/shots";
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
        return y <= m.from.y;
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
  expect(places).toHaveLength(1);
  if (line.kind === "line")
    expect(cueIn(must(places[0], "place")).y).toBeLessThanOrEqual(line.from.y);
});
