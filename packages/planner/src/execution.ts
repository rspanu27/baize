import { CUE_SHAFT_RADIUS_M } from "@baize/tables";
import { sinCos } from "@baize/physics";
import type { CushionSegment, Vec2 } from "@baize/physics";
import type { PlanBall, PlayerLevel, ShotParams } from "./types";

/**
 * How hard a shot is to strike well, apart from its geometry: power, spin, and what stands in
 * the way of the cue behind the cue ball. A player's aim error is for an easy stroke; this
 * widens it, and says how low on the ball the cue can get.
 *
 * UNVERIFIED. The shapes follow what players and coaches agree on (harder, more spin and an
 * awkward bridge all cost accuracy); no measured source for the sizes was found (2026-12-23), so
 * the numbers are this project's estimates, like the player levels.
 */

/** Farthest from the middle the tip may strike, as a share of the radius: just inside the
 * simulator's miscue limit of one half. */
export const MAX_TIP = 0.499;

/** The aim error grows by half at this speed, with the square of the speed, m/s. */
const HARD_SPEED_MPS = 6;
/** Growth of the aim error per unit of side and of follow or draw (shares of the radius). */
const SIDE_COST = 1;
const VERTICAL_COST = 0.4;
/** Growth of the aim error per unit of slope of the cue, when it has to be raised. */
const RAISED_COST = 2.5;
/** Steepest cue the planner uses, about 35 degrees. */
const MAX_SLOPE = 0.7;

/** Something the cue has to pass over: how high, and how far behind the point it strikes. */
interface Obstacle {
  readonly heightM: number;
  readonly behindM: number;
}

/** What is behind the cue ball for a shot in this direction. */
function obstaclesBehind(
  cue: PlanBall,
  balls: readonly PlanBall[],
  rails: readonly CushionSegment[],
  noseHeightM: number,
  aimRad: number,
): Obstacle[] {
  const { sin, cos } = sinCos(aimRad);
  const back: Vec2 = { x: -cos, y: -sin };
  const out: Obstacle[] = [];
  for (const rail of rails) {
    const towards = back.x * rail.normal.x + back.y * rail.normal.y;
    if (towards >= -1e-9) continue;
    const height = (cue.x - rail.a.x) * rail.normal.x + (cue.y - rail.a.y) * rail.normal.y;
    const t = height / -towards;
    const ex = rail.b.x - rail.a.x;
    const ey = rail.b.y - rail.a.y;
    const along = (cue.x + back.x * t - rail.a.x) * ex + (cue.y + back.y * t - rail.a.y) * ey;
    if (along < 0 || along > ex * ex + ey * ey) continue;
    out.push({ heightM: noseHeightM, behindM: t - cue.radiusM });
  }
  for (const b of balls) {
    if (b.id === cue.id) continue;
    const dx = b.x - cue.x;
    const dy = b.y - cue.y;
    const along = dx * back.x + dy * back.y;
    if (along <= 0) continue;
    const aside = Math.abs(dx * back.y - dy * back.x);
    if (aside >= b.radiusM + CUE_SHAFT_RADIUS_M) continue;
    out.push({ heightM: 2 * b.radiusM, behindM: along - cue.radiusM });
  }
  return out;
}

/**
 * The slope the cue needs for a stroke at this height over every obstacle. The tip offset is taken
 * from the line of the cue, as the physics does: a cue raised over
 * something still points at the middle of the ball for a centre-ball stroke. That line passes
 * the middle of the ball at the offset and rises from there backwards.
 */
function slopeNeeded(cue: PlanBall, obstacles: readonly Obstacle[], vertical: number): number {
  let slope = 0;
  for (const o of obstacles) {
    const rise = o.heightM + CUE_SHAFT_RADIUS_M - cue.radiusM * (1 + vertical);
    slope = Math.max(slope, rise / (Math.max(0, o.behindM) + cue.radiusM));
  }
  return slope;
}

/** Room for the cue behind the cue ball, for shots in one direction. */
export interface Cueing {
  /** Lowest stroke the cue can make, as a share of the radius: 0 (centre ball) at the highest. */
  readonly lowest: number;
  /**
   * How much a raised cue widens the aim error at this height. `slope` (the tangent of its angle)
   * is how far the player raises it themself, if more than what stands behind asks for.
   */
  growth(vertical: number, slope?: number): number;
}

export function cueingAt(
  table: { readonly cushion: { readonly noseHeightM: number } },
  rails: readonly CushionSegment[],
  cue: PlanBall,
  balls: readonly PlanBall[],
  aimRad: number,
): Cueing {
  const obstacles = obstaclesBehind(cue, balls, rails, table.cushion.noseHeightM, aimRad);
  let lowest = -MAX_TIP;
  for (const o of obstacles) {
    // The height at which the slope needed is MAX_SLOPE. The middle counts as always in reach.
    const room = Math.max(0, o.behindM) + cue.radiusM;
    const height = (o.heightM + CUE_SHAFT_RADIUS_M - MAX_SLOPE * room) / cue.radiusM - 1;
    lowest = Math.max(lowest, Math.min(0, height));
  }
  return {
    lowest,
    growth: (vertical, slope = 0) =>
      1 + RAISED_COST * Math.min(MAX_SLOPE, Math.max(slope, slopeNeeded(cue, obstacles, vertical))),
  };
}

/** How much harder than an easy stroke this one is, for its power and spin alone (1 or more). */
export function strokeGrowth(speedMps: number, tip: ShotParams["tipOffset"]): number {
  const power = speedMps / HARD_SPEED_MPS;
  return (
    (1 + 0.5 * power * power) *
    (1 + SIDE_COST * Math.abs(tip.side) + VERTICAL_COST * Math.abs(tip.vertical))
  );
}

/** The slope of a cue raised by this angle. */
function slopeOf(elevationRad: number): number {
  const { sin, cos } = sinCos(elevationRad);
  return sin / cos;
}

/** The spread of the cue ball's direction for this player playing this shot, radians. */
export function aimErrorFor(level: PlayerLevel, cueing: Cueing, shot: ShotParams): number {
  return (
    level.aimErrorRad *
    strokeGrowth(shot.speedMps, shot.tipOffset) *
    cueing.growth(shot.tipOffset.vertical, slopeOf(shot.elevationRad ?? 0))
  );
}
