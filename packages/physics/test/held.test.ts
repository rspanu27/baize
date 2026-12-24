import { BALL_BALL_FRICTION } from "@baize/tables";
import type { ClothSpec } from "@baize/tables";
import { describe, expect, test } from "vitest";
import { frictionalBallBall, mathavanCushion, sampleAt, simulate } from "../src/index";
import type { SimInput } from "../src/index";
import {
  FAST,
  MEDIUM,
  POOL_9,
  POOL_BALLS,
  R_POOL,
  SLOW,
  checkInvariants,
  poolBall,
} from "./helpers";

/**
 * A ball almost at rest with a lot of spin, held by the balls around it (known issue K1). The
 * cloth drives it into two of them at once. Each scene took from 15,000 events to the limit of
 * 20,000; found by random scenes of this kind (2026-12-24).
 */

/** Balls touching `held` in the directions `around` (radians), and its spin and velocity. */
function heldBall(
  around: readonly number[],
  spin: readonly [number, number, number],
  velocity: readonly [number, number],
  cloth: ClothSpec,
): SimInput {
  const at = { x: 0.6, y: 1 };
  return {
    table: POOL_9,
    cloth,
    balls: [
      {
        ...poolBall("held", at.x, at.y),
        velocity: { x: velocity[0], y: velocity[1] },
        spin: { x: spin[0], y: spin[1], z: spin[2] },
      },
      ...around.map((a, i) =>
        poolBall(`o${String(i)}`, at.x + 2 * R_POOL * Math.cos(a), at.y + 2 * R_POOL * Math.sin(a)),
      ),
    ],
    ballRestitution: POOL_BALLS.restitution,
    models: { ballBall: frictionalBallBall(BALL_BALL_FRICTION), cushion: mathavanCushion },
  };
}

describe("a spinning ball held by its neighbours", () => {
  test.each([
    ["driven between two balls", [3.125, -1.037, 0.397], [-96, 243, 2], [0, 0], SLOW],
    ["driven nearly straight at one", [0.231, 2.225, -2.775], [-169, -250, 15], [0, 0], SLOW],
    ["with side spin too", [-2.056, 2.336, 0.837], [-352, -15, 48], [0, 0], MEDIUM],
    ["creeping", [-1.725, -2.941, 1.979], [373, -295, -18], [-0.00005, 0.00026], FAST],
    ["creeping, on another cloth", [-0.503, 1.234, -2.035], [134, 124, 2], [5e-5, 1.5e-4], MEDIUM],
  ] as const)("%s, it pushes them apart in few events", (_name, around, spin, velocity, cloth) => {
    const input = heldBall(around, spin, velocity, cloth);
    const result = simulate(input);
    expect(result.status).toBe("complete");
    expect(result.events.length).toBeLessThan(500);
    checkInvariants(result, input);
    // It does push: the ball it is driven into rolls away.
    const end = sampleAt(result, result.durationS);
    const moved = end.map((b, i) => {
      const from = input.balls[i];
      return from ? Math.hypot(b.position.x - from.x, b.position.y - from.y) : 0;
    });
    expect(Math.max(...moved.slice(1))).toBeGreaterThan(0.005);
  });

  test("with a neighbour that spins too, it still gets going", () => {
    // Many small contacts: stopped at each of them, the ball would stay where it is. Found by the
    // review of task 9.9; integrated in steps of 4 microseconds, o1 rolls 13 mm in this time.
    const ballAt = (id: string, x: number, y: number) => poolBall(id, x, y);
    const input: SimInput = {
      table: POOL_9,
      cloth: FAST,
      balls: [
        {
          ...ballAt("held", 0.625768, 0.751705),
          velocity: { x: -0.00518, y: 0.008846 },
          spin: { x: -50.53, y: 234.6, z: 11.84 },
        },
        ballAt("o0", 0.5702, 0.76506),
        { ...ballAt("o1", 0.678622, 0.729966), spin: { x: -11.49, y: -81.91, z: -6.81 } },
        ballAt("o2", 0.592354, 0.705341),
      ],
      ballRestitution: 0.96,
    };
    const result = simulate(input);
    expect(result.status).toBe("complete");
    expect(result.events.length).toBeLessThan(100);
    const o1 = sampleAt(result, 0.2).find((b) => b.id === "o1");
    if (!o1) throw new Error("no o1");
    expect(Math.hypot(o1.position.x - 0.678622, o1.position.y - 0.729966)).toBeGreaterThan(0.01);
  });
});
