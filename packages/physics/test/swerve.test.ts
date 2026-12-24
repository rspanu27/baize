import {
  BALL_BALL_FRICTION,
  TABLE_PRESETS,
  cueEndMassKg,
  getBallSet,
  resolveCustomTable,
} from "@baize/tables";
import type { ClothSpec, TableSpec } from "@baize/tables";
import { describe, expect, test } from "vitest";
import {
  MAX_ELEVATION_RAD,
  SimInputError,
  frictionalBallBall,
  mathavanCushion,
  sampleAt,
  simulate,
  strike,
} from "../src/index";
import type { ShotInput, SimInput, Vec2 } from "../src/index";
import {
  FAST,
  MEDIUM,
  M_POOL,
  POOL_9,
  POOL_BALLS,
  R_POOL,
  SLOW,
  checkInvariants,
  poolBall,
} from "./helpers";

/** A raised cue (task 3.10): the strike, and the bent path it gives through the ordinary physics. */

const DEG = Math.PI / 180;

function shot(over: Partial<ShotInput> = {}): ShotInput {
  return {
    ballId: "cue",
    aimAngleRad: Math.PI / 2,
    speedMps: 2,
    tipOffset: { side: 0, vertical: 0 },
    ...over,
  };
}

/** The cue ball alone in the middle of the table, up to its first cushion. */
function roll(s: ShotInput, cloth: ClothSpec = MEDIUM) {
  const input: SimInput = {
    table: POOL_9,
    cloth,
    balls: [poolBall("cue", 0.635, 0.5)],
    ballRestitution: POOL_BALLS.restitution,
    shot: s,
    models: { ballBall: frictionalBallBall(BALL_BALL_FRICTION), cushion: mathavanCushion },
  };
  const result = simulate(input);
  checkInvariants(result, input);
  return result;
}

/** Angle from the aim (straight up the table) to a direction, degrees, positive to the left. */
const leftDeg = (v: Vec2) => Math.atan2(-v.x, v.y) / DEG;

/** Where the ball is heading once it rolls. */
function rollingDeg(s: ShotInput, cloth?: ClothSpec): number {
  const result = roll(s, cloth);
  const rolling = result.tracks[0]?.segments.find((seg) => seg.state === "rolling");
  if (!rolling) throw new Error("it never rolls");
  return leftDeg(rolling.v0);
}

describe("the strike with a raised cue", () => {
  test("a cue raised by nothing is a level cue, to the bit; by next to nothing, nearly", () => {
    const tip = { side: 0.3, vertical: -0.2 };
    for (const mass of [undefined, cueEndMassKg(M_POOL)]) {
      const s = shot({ tipOffset: tip, ...(mass ? { cueEndMassKg: mass } : {}) });
      const level = strike(R_POOL, s, M_POOL);
      expect(strike(R_POOL, { ...s, elevationRad: 0 }, M_POOL)).toEqual(level);
      const nearly = strike(R_POOL, { ...s, elevationRad: 1e-7 }, M_POOL);
      expect(nearly.velocity.x).toBeCloseTo(level.velocity.x, 6);
      expect(nearly.velocity.y).toBeCloseTo(level.velocity.y, 6);
      expect(nearly.spin.x).toBeCloseTo(level.spin.x, 4);
      expect(nearly.spin.y).toBeCloseTo(level.spin.y, 4);
      expect(nearly.spin.z).toBeCloseTo(level.spin.z, 4);
    }
  });

  test("the speed asked for is the ball's, whatever the cue does", () => {
    for (const elevationRad of [0.05, 0.2, MAX_ELEVATION_RAD]) {
      const s = shot({
        elevationRad,
        tipOffset: { side: 0.4, vertical: 0.1 },
        cueEndMassKg: cueEndMassKg(M_POOL),
      });
      const { velocity } = strike(R_POOL, s, M_POOL);
      expect(Math.hypot(velocity.x, velocity.y)).toBeCloseTo(2, 12);
    }
  });

  test.each([
    ["without squirt, below centre", [0.3, -0.25], undefined],
    ["with squirt, below centre", [0.3, -0.25], cueEndMassKg(M_POOL)],
    ["with squirt, above centre on the left", [-0.35, 0.2], cueEndMassKg(M_POOL)],
  ] as const)("the spin is that of the impulse at the point struck, %s", (_name, tip, endMass) => {
    // Worked out here with plain vectors, aim along +x: r x F, with I = 2/5 m R^2.
    const e = 20 * DEG;
    const [s, b] = tip;
    const c = Math.sqrt(1 - s * s - b * b);
    const along = [Math.cos(e), 0, -Math.sin(e)];
    const up = [Math.sin(e), 0, Math.cos(e)];
    const at = [0, 1, 2].map(
      (i) => R_POOL * (-c * (along[i] ?? 0) + (i === 1 ? -s : 0) + b * (up[i] ?? 0)),
    ) as [number, number, number];
    const speed = 3;
    // Squirt: a push to the side away from the tip, in this share of the push along the cue.
    const squirt = endMass ? (2.5 * s * c) / (1 + M_POOL / endMass + 2.5 * c * c) : 0;
    const push = [along[0] ?? 0, squirt, along[2] ?? 0];
    const across = Math.hypot(push[0] ?? 0, push[1] ?? 0);
    const f = push.map((a) => (a * speed) / across) as [number, number, number];
    const inertia = 0.4 * R_POOL * R_POOL;
    const want = {
      x: (at[1] * f[2] - at[2] * f[1]) / inertia,
      y: (at[2] * f[0] - at[0] * f[2]) / inertia,
      z: (at[0] * f[1] - at[1] * f[0]) / inertia,
    };
    const got = strike(
      R_POOL,
      shot({
        aimAngleRad: 0,
        speedMps: speed,
        elevationRad: e,
        tipOffset: { side: s, vertical: b },
        ...(endMass ? { cueEndMassKg: endMass } : {}),
      }),
      M_POOL,
    );
    expect(got.velocity.x).toBeCloseTo(f[0], 12);
    expect(got.velocity.y).toBeCloseTo(f[1], 12);
    expect(got.spin.x).toBeCloseTo(want.x, 9);
    expect(got.spin.y).toBeCloseTo(want.y, 9);
    expect(got.spin.z).toBeCloseTo(want.z, 9);
  });

  test("a cue below level, too steep or not a number is refused", () => {
    for (const elevationRad of [-0.01, MAX_ELEVATION_RAD + 0.01, Number.NaN]) {
      let code: string | undefined;
      try {
        strike(R_POOL, shot({ elevationRad }));
      } catch (err) {
        if (err instanceof SimInputError) code = err.code;
      }
      expect(code).toBe("elevation-out-of-range");
    }
  });
});

describe("swerve", () => {
  test("without side a raised cue does not bend the path", () => {
    for (const vertical of [-0.4, 0, 0.4]) {
      const s = shot({ elevationRad: 0.3, tipOffset: { side: 0, vertical } });
      const end = sampleAt(roll(s), 1)[0];
      expect(end?.position.x).toBeCloseTo(0.635, 9);
    }
  });

  test("the ball bends to the side that was hit, the other way round for the other side", () => {
    const e = { elevationRad: 10 * DEG };
    const right = rollingDeg(shot({ ...e, tipOffset: { side: 0.4, vertical: 0 } }));
    const left = rollingDeg(shot({ ...e, tipOffset: { side: -0.4, vertical: 0 } }));
    expect(right).toBeLessThan(-3);
    expect(left).toBeCloseTo(-right, 9);
    // More for a steeper cue.
    const steeper = rollingDeg(
      shot({ elevationRad: 20 * DEG, tipOffset: { side: 0.4, vertical: 0 } }),
    );
    expect(steeper).toBeLessThan(right);
  });

  test("where it ends up heading does not depend on the speed or the cloth (Coriolis)", () => {
    // Rolling starts at v - 2/7 of the slip, so tan = side tan(e) / (1 + vertical / cos(e)).
    for (const [side, vertical, e] of [
      [0.4, 0, 10],
      [0.3, -0.3, 15],
      [0.2, 0.3, 25],
    ] as const) {
      const want = -Math.atan2(side * Math.tan(e * DEG), 1 + vertical / Math.cos(e * DEG)) / DEG;
      for (const speedMps of [0.7, 1.5, 2.5]) {
        for (const cloth of [SLOW, MEDIUM, FAST]) {
          const s = shot({ speedMps, elevationRad: e * DEG, tipOffset: { side, vertical } });
          expect(rollingDeg(s, cloth)).toBeCloseTo(want, 6);
        }
      }
    }
  });

  test("squirt sends the ball off first, swerve brings it back later the harder it is hit", () => {
    // What players know: with side and a slightly raised cue the ball starts to the other side
    // of the aim and comes back across it, on a hard shot only after a long way.
    const across = (speedMps: number): number => {
      const s = shot({
        speedMps,
        elevationRad: 6 * DEG,
        tipOffset: { side: 0.4, vertical: 0 },
        cueEndMassKg: cueEndMassKg(M_POOL),
      });
      const result = roll(s);
      expect(leftDeg(strike(R_POOL, s, M_POOL).velocity)).toBeGreaterThan(1);
      for (let t = 0.02; t < 2; t += 0.01) {
        const at = sampleAt(result, t)[0]?.position;
        if (at && at.x > 0.635) return at.y - 0.5;
        if (at && at.y > POOL_9.playingArea.lengthM - 0.05) break;
      }
      return Number.POSITIVE_INFINITY;
    };
    const soft = across(1);
    expect(soft).toBeLessThan(0.5);
    expect(across(2)).toBeGreaterThan(2 * soft);
  });

  test("every invariant holds for raised cues on every kind of table", () => {
    const custom = resolveCustomTable(
      { game: "pool", lengthM: 2.137, widthM: 1.093, cornerMouthM: 0.121, middleMouthM: 0.137 },
      0.05715,
    );
    const tables: TableSpec[] = [...TABLE_PRESETS, custom];
    let k = 0;
    const next = (n: number) => ((k = (k * 7919 + 104729) % 1000003) % n) / n;
    for (let i = 0; i < 3 * tables.length; i++) {
      const table = tables[i % tables.length] as TableSpec;
      const set = getBallSet(table.defaultBallSetId) ?? POOL_BALLS;
      const { widthM: W, lengthM: L } = table.playingArea;
      const { diameterM, massKg } = set.object;
      const at = (id: string, x: number, y: number) => ({
        id,
        x: W * x,
        y: L * y,
        radiusM: diameterM / 2,
        massKg,
      });
      const input: SimInput = {
        table,
        cloth: MEDIUM,
        balls: [at("cue", 0.3, 0.2 + 0.1 * next(97)), at("a", 0.6, 0.5), at("b", 0.4, 0.75)],
        ballRestitution: set.restitution,
        shot: {
          ballId: "cue",
          aimAngleRad: 2 * Math.PI * next(991),
          speedMps: 0.5 + 6 * next(101),
          elevationRad: MAX_ELEVATION_RAD * next(103),
          tipOffset: { side: 0.6 * (next(89) - 0.5), vertical: 0.6 * (next(83) - 0.5) },
          cueEndMassKg: cueEndMassKg(massKg),
        },
        models: { ballBall: frictionalBallBall(BALL_BALL_FRICTION), cushion: mathavanCushion },
      };
      const result = simulate(input);
      checkInvariants(result, input);
      expect(simulate(input)).toEqual(result);
    }
  });
});
