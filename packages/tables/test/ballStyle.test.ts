import { describe, expect, it } from "vitest";
import {
  BALL_STYLES,
  ballStyleKinds,
  defaultBallStyle,
  restyleBalls,
  withBallStyle,
} from "../src/ballStyle";
import { drillLayout, drillsFor } from "../src/drills";
import { BALL_SETS, getBallSet } from "../src/presets/balls";
import { TABLE_PRESETS, getTablePreset } from "../src/presets/tables";
import { rackLayout } from "../src/racks";
import type { BallKind, BallSetSpec, BallStyle, TableSpec } from "../src/types";

const pool = getBallSet("pool-57@1") as BallSetSpec;
const blackball = getBallSet("blackball-51@1") as BallSetSpec;
const snooker = getBallSet("snooker-52@1") as BallSetSpec;

function kindsOf(balls: readonly { kind: BallKind }[]): BallKind[] {
  return balls.map((b) => b.kind);
}

describe("ball styles", () => {
  it("offers reds and yellows and spots and stripes", () => {
    expect(BALL_STYLES.map((s) => s.id)).toEqual(["reds-yellows", "spots-stripes"]);
  });

  it("defaults by game: blackball tables reds and yellows, pool tables spots and stripes", () => {
    expect(defaultBallStyle("blackball")).toBe("reds-yellows");
    expect(defaultBallStyle("pool")).toBe("spots-stripes");
    expect(defaultBallStyle("snooker")).toBeUndefined();
  });

  it("every pool-type preset set has the style of its table's game, and its kinds", () => {
    for (const set of BALL_SETS) {
      expect(set.style).toBe(defaultBallStyle(set.game));
      if (set.style) expect(set.kinds).toEqual(ballStyleKinds(set.style));
    }
  });

  it("every table preset's own balls are in its game's default style", () => {
    for (const t of TABLE_PRESETS) {
      expect(getBallSet(t.defaultBallSetId)?.style).toBe(defaultBallStyle(t.game));
    }
  });

  it("restyling a set changes its kinds only, never sizes, masses or restitution", () => {
    const ry = withBallStyle(pool, "reds-yellows");
    expect(ry.style).toBe("reds-yellows");
    expect(ry.kinds).toEqual(blackball.kinds);
    expect(ry.object).toBe(pool.object);
    expect(ry.restitution).toBe(pool.restitution);
    expect(ry.game).toBe("pool");

    const ss = withBallStyle(blackball, "spots-stripes");
    expect(ss.kinds).toEqual(pool.kinds);
    expect(ss.object).toBe(blackball.object);
    expect(ss.cue).toBe(blackball.cue);

    expect(withBallStyle(pool, "spots-stripes")).toBe(pool);
    expect(withBallStyle(snooker, "reds-yellows")).toBe(snooker);
  });
});

describe("restyleBalls", () => {
  it("maps solids to reds, the 8 to the black and stripes to yellows", () => {
    const balls = (["cue", "1", "7", "8", "9", "15"] as BallKind[]).map((kind, i) => ({
      kind,
      x: i,
      y: 0,
    }));
    const out = restyleBalls(balls, "reds-yellows");
    expect(kindsOf(out)).toEqual(["cue", "red", "red", "black", "yellow", "yellow"]);
    expect(out.map((b) => b.x)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(out[0]).toBe(balls[0]);
  });

  it("numbers reds 1 to 7 and yellows 9 to 15 in order, skipping numbers already used", () => {
    const balls = (["red", "yellow", "3", "red", "black", "yellow", "cue"] as BallKind[]).map(
      (kind) => ({ kind, confidence: 0.5 }),
    );
    const out = restyleBalls(balls, "spots-stripes");
    expect(kindsOf(out)).toEqual(["1", "9", "3", "2", "8", "10", "cue"]);
    expect(out.every((b) => b.confidence === 0.5)).toBe(true);
  });

  it("leaves a ball for which no number is left, and snooker colours, as they were", () => {
    const reds = Array.from({ length: 8 }, () => ({ kind: "red" as BallKind }));
    const out = restyleBalls([...reds, { kind: "green" as BallKind }], "spots-stripes");
    expect(kindsOf(out)).toEqual(["1", "2", "3", "4", "5", "6", "7", "red", "green"]);
  });

  it("a full rack goes to the other style and back to the same groups and places", () => {
    const rack = rackLayout(
      getTablePreset("blackball-7@1") as TableSpec,
      blackball,
      "blackball",
    ).balls;
    const numbered = restyleBalls(rack, "spots-stripes");
    expect(new Set(kindsOf(numbered)).size).toBe(16);
    expect(restyleBalls(numbered, "reds-yellows")).toEqual(rack);
  });
});

describe("racks and drills in either style", () => {
  const cases: [string, string, BallSetSpec, BallStyle][] = [
    ["blackball-7@1", "blackball", blackball, "spots-stripes"],
    ["pool-9@1", "pool-8ball", pool, "reds-yellows"],
  ];

  it.each(cases)("%s %s rack with the other style", (tableId, rack, base, style) => {
    const table = getTablePreset(tableId) as TableSpec;
    const set = withBallStyle(base, style);
    const own = rackLayout(table, base, rack as never).balls;
    const other = rackLayout(table, set, rack as never).balls;
    // Same places; kinds in the set's style, each within the set's counts.
    expect(other.map((b) => [b.x, b.y])).toEqual(own.map((b) => [b.x, b.y]));
    expect(other).toEqual(restyleBalls(own, style));
    for (const b of other) expect(set.kinds.some((k) => k.kind === b.kind)).toBe(true);
  });

  it("blackball rack with numbered balls: 8 on the black spot, a solid and a stripe in the back corners", () => {
    const table = getTablePreset("blackball-7@1") as TableSpec;
    const balls = rackLayout(table, withBallStyle(blackball, "spots-stripes"), "blackball").balls;
    expect(balls[5]?.kind).toBe("8");
    const back = balls.slice(1).slice(10);
    const solid = (k: BallKind | undefined) => Number(k) < 8;
    expect(solid(back[0]?.kind)).not.toBe(solid(back[4]?.kind));
  });

  it("9-ball and 15-ball racks need numbered balls", () => {
    const table = getTablePreset("pool-9@1") as TableSpec;
    const ry = withBallStyle(pool, "reds-yellows");
    expect(() => rackLayout(table, ry, "pool-9ball")).toThrow(/numbered/);
    expect(() => rackLayout(table, ry, "pool-15")).toThrow(/numbered/);
  });

  it("every drill of a pool-type table works in both styles, with the set's kinds", () => {
    for (const tableId of ["pool-9@1", "pool-7@1", "blackball-7@1", "blackball-6@1"]) {
      const table = getTablePreset(tableId) as TableSpec;
      const base = getBallSet(table.defaultBallSetId) as BallSetSpec;
      for (const style of ["reds-yellows", "spots-stripes"] as const) {
        const set = withBallStyle(base, style);
        for (const drill of drillsFor(table.game)) {
          const own = drillLayout(table, base, drill.id);
          const layout = drillLayout(table, set, drill.id);
          expect(layout === undefined).toBe(own === undefined);
          if (!layout) continue;
          for (const b of layout.balls) {
            expect(set.kinds.some((k) => k.kind === b.kind)).toBe(true);
          }
        }
      }
    }
  });
});
