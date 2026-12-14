import { describe, expect, it } from "vitest";
import { restyleBalls } from "../src/ballStyle";
import { carryLayout } from "../src/carry";
import { sanitizeLayout } from "../src/layout";
import { spotsFor } from "../src/markings";
import { getBallSet } from "../src/presets/balls";
import { TABLE_PRESETS, getTablePreset } from "../src/presets/tables";
import { rackFits, rackLayout, racksFor } from "../src/racks";
import { resolveCustomTable } from "../src/validate";
import type { BallSetSpec, LayoutBall, TableSpec } from "../src/types";

function setOf(table: TableSpec): BallSetSpec {
  const set = getBallSet(table.defaultBallSetId);
  if (!set) throw new Error(`no set for ${table.id}`);
  return set;
}

function on(table: TableSpec) {
  return { table, ballSet: setOf(table) };
}

function expectSamePlaces(a: readonly LayoutBall[], b: readonly LayoutBall[], tolM: number) {
  expect(a.map((x) => x.kind)).toEqual(b.map((x) => x.kind));
  a.forEach((x, i) => {
    const y = b[i] as LayoutBall;
    expect(Math.abs(x.x - y.x), `${x.kind} x`).toBeLessThanOrEqual(tolM);
    expect(Math.abs(x.y - y.y), `${x.kind} y`).toBeLessThanOrEqual(tolM);
  });
}

/** A custom table of a game, longer or shorter than its presets. */
function custom(game: TableSpec["game"], lengthM: number, ballSetId: string): TableSpec {
  const set = getBallSet(ballSetId) as BallSetSpec;
  return {
    ...resolveCustomTable(
      {
        game,
        lengthM,
        widthM: lengthM / 2,
        cornerMouthM: 2 * set.object.diameterM,
        middleMouthM: 2.2 * set.object.diameterM,
      },
      set.object.diameterM,
    ),
    defaultBallSetId: ballSetId,
  };
}

describe("carryLayout", () => {
  const byGame = (game: TableSpec["game"]) => [
    ...TABLE_PRESETS.filter((t) => t.game === game),
    custom(
      game,
      game === "snooker" ? 3.2 : 2.3,
      setOf(TABLE_PRESETS.find((t) => t.game === game)!).id,
    ),
  ];

  for (const game of ["pool", "blackball", "snooker"] as const) {
    it(`a ${game} rack moved to another table of the game is that table's own rack`, () => {
      const tables = byGame(game);
      for (const from of tables) {
        for (const to of tables) {
          for (const rack of racksFor(game)) {
            if (!rackFits(from, setOf(from), rack) || !rackFits(to, setOf(to), rack)) continue;
            const before = rackLayout(from, setOf(from), rack).balls;
            const carried = carryLayout(before, on(from), on(to));
            // Snooker: the pack's 1 mm gap from the pink scales with the ball size (at most a
            // tenth of a millimetre), and the cue ball, between the brown and yellow
            // spots rather than on one, keeps its share of the table like any loose ball (under
            // half a millimetre from the new table's rack). Everything else is exact.
            const fresh = rackLayout(to, setOf(to), rack).balls;
            const tol = game === "snooker" ? 2e-4 : 1e-9;
            expectSamePlaces(carried.slice(1), fresh.slice(1), tol);
            expectSamePlaces(
              carried.slice(0, 1),
              fresh.slice(0, 1),
              game === "snooker" ? 1e-3 : 1e-9,
            );
          }
        }
      }
    });
  }

  it("racked balls still touch on a much bigger or smaller table, and stay clean", () => {
    const pool9 = getTablePreset("pool-9@1") as TableSpec;
    const set = setOf(pool9);
    const rack = rackLayout(pool9, set, "pool-15").balls;
    for (const lengthM of [1.6, 3.2]) {
      const to = custom("pool", lengthM, set.id);
      const carried = carryLayout(rack, on(pool9), on(to));
      const objects = carried.slice(1);
      for (let i = 1; i < objects.length; i++) {
        const nearest = Math.min(
          ...objects.slice(0, i).map((o) => Math.hypot(o.x - objects[i]!.x, o.y - objects[i]!.y)),
        );
        expect(nearest).toBeCloseTo(set.object.diameterM, 9);
      }
      const clean = sanitizeLayout({ balls: carried }, to, set);
      expect(clean.moved).toEqual([]);
      expect(clean.removed).toEqual([]);
    }
  });

  it("a pool rack moved to a UK table keeps its shape, with balls of the new size", () => {
    const pool9 = getTablePreset("pool-9@1") as TableSpec;
    const uk = getTablePreset("blackball-7@1") as TableSpec;
    const rack = rackLayout(pool9, setOf(pool9), "pool-8ball").balls;
    const carried = carryLayout(restyleBalls(rack, "reds-yellows"), on(pool9), on(uk));
    const d = setOf(uk).object.diameterM;
    const objects = carried.slice(1);
    // The apex and its two neighbours in the second row touch at the new ball size.
    expect(Math.hypot(objects[0]!.x - objects[1]!.x, objects[0]!.y - objects[1]!.y)).toBeCloseTo(
      d,
      9,
    );
    expect(Math.hypot(objects[1]!.x - objects[2]!.x, objects[1]!.y - objects[2]!.y)).toBeCloseTo(
      d,
      9,
    );
  });

  it("a rack carried between pool and UK tables lands where the new table racks, in both directions", () => {
    const pools = TABLE_PRESETS.filter(
      (t) => t.game === "pool" && rackFits(t, setOf(t), "pool-8ball"),
    );
    const uks = TABLE_PRESETS.filter(
      (t) => t.game === "blackball" && rackFits(t, setOf(t), "blackball"),
    );
    expect(pools.length).toBeGreaterThan(0);
    expect(uks.length).toBeGreaterThan(0);
    const keyOf = (balls: readonly LayoutBall[]) =>
      balls.find((b) => b.kind === "8" || b.kind === "black") as LayoutBall;
    for (const pool of pools) {
      for (const uk of uks) {
        const poolRack = rackLayout(pool, setOf(pool), "pool-8ball").balls;
        const ukRack = rackLayout(uk, setOf(uk), "blackball").balls;
        const there = carryLayout(restyleBalls(poolRack, "reds-yellows"), on(pool), on(uk));
        const ukKey = keyOf(ukRack);
        expect(keyOf(there).x, `${pool.id} to ${uk.id}`).toBeCloseTo(ukKey.x, 9);
        expect(keyOf(there).y, `${pool.id} to ${uk.id}`).toBeCloseTo(ukKey.y, 9);
        const back = carryLayout(restyleBalls(ukRack, "spots-stripes"), on(uk), on(pool));
        const poolKey = keyOf(poolRack);
        expect(keyOf(back).x, `${uk.id} to ${pool.id}`).toBeCloseTo(poolKey.x, 9);
        expect(keyOf(back).y, `${uk.id} to ${pool.id}`).toBeCloseTo(poolKey.y, 9);
      }
    }
  });

  it("a cue ball frozen to an object ball still touches it after a change of ball sizes", () => {
    const pool9 = getTablePreset("pool-9@1") as TableSpec;
    const uk = getTablePreset("blackball-7@1") as TableSpec;
    const ukSet = setOf(uk);
    const poolSet = setOf(pool9);
    const touching = (set: BallSetSpec) =>
      set.object.diameterM / 2 + (set.cue ?? set.object).diameterM / 2;
    const red = { kind: "red" as const, x: 0.5, y: 1.0 };
    const cueAt = (d: number): LayoutBall => ({ kind: "cue", x: 0.5 + d * 0.6, y: 1.0 + d * 0.8 });
    // UK to pool: the cue ball grows more than the object balls.
    const there = carryLayout([red, cueAt(touching(ukSet))], on(uk), on(pool9));
    const d1 = Math.hypot(there[0]!.x - there[1]!.x, there[0]!.y - there[1]!.y);
    expect(d1).toBeCloseTo(touching(poolSet), 9);
    // Pool to UK: the reverse.
    const eight = { kind: "8" as const, x: 0.5, y: 1.0 };
    const back = carryLayout([eight, cueAt(touching(poolSet))], on(pool9), on(uk));
    const d2 = Math.hypot(back[0]!.x - back[1]!.x, back[0]!.y - back[1]!.y);
    expect(d2).toBeCloseTo(touching(ukSet), 9);
  });

  it("a cue ball in the V of two touching balls still touches both after a change of ball sizes", () => {
    const pool9 = getTablePreset("pool-9@1") as TableSpec;
    const uk = getTablePreset("blackball-7@1") as TableSpec;
    for (const [from, to] of [
      [uk, pool9],
      [pool9, uk],
    ] as const) {
      const fs = setOf(from);
      const ts = setOf(to);
      const R = fs.object.diameterM / 2;
      const rc = (fs.cue ?? fs.object).diameterM / 2;
      // Two object balls touching side by side, the cue ball resting against both from below.
      const p = { kind: "red" as const, x: 0.6 - R, y: 1.0 };
      const q = { kind: "yellow" as const, x: 0.6 + R, y: 1.0 };
      const drop = Math.sqrt((R + rc) * (R + rc) - R * R);
      const cue: LayoutBall = { kind: "cue", x: 0.6, y: 1.0 - drop };
      const out = carryLayout(
        [p, q, cue],
        { table: from, ballSet: fs },
        { table: to, ballSet: ts },
      );
      const want = ts.object.diameterM / 2 + (ts.cue ?? ts.object).diameterM / 2;
      for (const k of [0, 1]) {
        const d = Math.sqrt((out[2]!.x - out[k]!.x) ** 2 + (out[2]!.y - out[k]!.y) ** 2);
        expect(d, `${from.id} to ${to.id}, ball ${String(k)}`).toBeCloseTo(want, 9);
      }
      // Still on the side it was on.
      expect(out[2]!.y).toBeLessThan(out[0]!.y);
    }
  });

  it("loose balls keep their share of the length and width; balls on spots go to the new spots", () => {
    const pool9 = getTablePreset("pool-9@1") as TableSpec;
    const pool7 = getTablePreset("pool-7@1") as TableSpec;
    const head = spotsFor(pool9).find((s) => s.name === "head")!;
    const balls: LayoutBall[] = [
      { kind: "cue", x: head.x, y: head.y },
      { kind: "3", x: 0.3, y: 0.9 },
      { kind: "5", x: 0.9, y: 2.0, confidence: 0.4 },
    ];
    const out = carryLayout(balls, on(pool9), on(pool7));
    const head7 = spotsFor(pool7).find((s) => s.name === "head")!;
    expect(out[0]).toEqual({ kind: "cue", x: head7.x, y: head7.y });
    const sx = pool7.playingArea.widthM / pool9.playingArea.widthM;
    const sy = pool7.playingArea.lengthM / pool9.playingArea.lengthM;
    expect(out[1]!.x).toBeCloseTo(0.3 * sx, 12);
    expect(out[1]!.y).toBeCloseTo(0.9 * sy, 12);
    expect(out[2]).toMatchObject({ kind: "5", confidence: 0.4 });
    expect(out[2]!.x).toBeCloseTo(0.9 * sx, 12);
    // Input untouched, and the same input gives the same output.
    expect(balls[1]).toEqual({ kind: "3", x: 0.3, y: 0.9 });
    expect(carryLayout(balls, on(pool9), on(pool7))).toEqual(out);
  });

  it("a touching pair away from any spot keeps touching, centred at the same share", () => {
    const pool9 = getTablePreset("pool-9@1") as TableSpec;
    const pool7 = getTablePreset("pool-7@1") as TableSpec;
    const d = setOf(pool9).object.diameterM;
    const pair: LayoutBall[] = [
      { kind: "1", x: 0.4, y: 1.0 },
      { kind: "2", x: 0.4 + d, y: 1.0 },
    ];
    const out = carryLayout(pair, on(pool9), on(pool7));
    expect(out[1]!.x - out[0]!.x).toBeCloseTo(d, 12);
    expect((out[0]!.x + out[1]!.x) / 2).toBeCloseTo(
      ((0.4 + d / 2) * pool7.playingArea.widthM) / pool9.playingArea.widthM,
      12,
    );
  });
});
