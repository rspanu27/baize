import { markingsFor, noseContactDistanceM } from "@baize/tables";
import type { TableSpec } from "@baize/tables";
import { ghostBall, laneHalfWidthM, pathClear } from "./geometry";
import { positionValue, runValue } from "./position";
import { ballsOn } from "./rules";
import { cueOf } from "./shots";
import type { PlanContext, Position } from "./shots";
import type { CueArea, PlanBall } from "./types";

/**
 * Where to put the cue ball when it is in hand (task 10.6).
 *
 * Good places lie behind the balls that are on: on the line into a pocket, or a little to either
 * side of it, which is what takes the cue ball to the next one. Those within the area the rules
 * allow are ranked by what the position is worth (`runValue`), and the search plays pots from the
 * best few, well apart from each other, as it does from any position.
 */

export interface InHandOptions {
  /** How far from the contact the cue ball is put, metres. */
  readonly distancesM: readonly number[];
  /** The cuts tried, as cosine and sine of the angle, each to both sides. */
  readonly cuts: readonly (readonly [cos: number, sin: number])[];
  /** Points of a grid over a small area (the D, or behind the line), each way. */
  readonly grid: number;
  /** Places whose whole run is estimated, by their best pot first. */
  readonly estimated: number;
  /** Places the search plays from, and how far apart they are at least, metres. */
  readonly keep: number;
  readonly apartM: number;
}

export const DEFAULT_IN_HAND_OPTIONS: InHandOptions = {
  distancesM: [0.15, 0.3, 0.5, 0.8],
  // 0, 10, 20, 30 and 45 degrees.
  cuts: [
    [1, 0],
    [0.984807753012208, 0.17364817766693033],
    [0.9396926207859084, 0.3420201433256687],
    [0.8660254037844387, 0.5],
    [0.7071067811865476, 0.7071067811865475],
  ],
  grid: 9,
  estimated: 60,
  keep: 6,
  apartM: 0.12,
};

/** Room left to the cushions and the other balls, so that the ball can be put down and struck. */
const CLEAR_M = 0.005;

interface Box {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

interface Area {
  readonly box: Box;
  readonly allows: (x: number, y: number) => boolean;
  /** The head string the first shot is played from behind (`Position.behindY`). */
  readonly behindY?: number;
}

/** The part of the table an area allows the centre of the cue ball in; undefined: it has none. */
function areaOf(table: TableSpec, area: CueArea, radiusM: number): Area | undefined {
  const { widthM: W, lengthM: L } = table.playingArea;
  const m = noseContactDistanceM(radiusM, table.cushion.noseHeightM) + CLEAR_M;
  const whole: Box = { minX: m, maxX: W - m, minY: m, maxY: L - m };
  if (area === "anywhere") return { box: whole, allows: () => true };
  const markings = markingsFor(table);
  if (area === "d") {
    for (const d of markings) {
      if (d.kind !== "arc" || d.name !== "d") continue;
      const { centre: c, radiusM: r } = d;
      return {
        box: { minX: c.x - r, maxX: c.x + r, minY: Math.max(m, c.y - r), maxY: c.y },
        allows: (x, y) => y <= c.y && (x - c.x) * (x - c.x) + (y - c.y) * (y - c.y) <= r * r,
      };
    }
    return undefined;
  }
  // The line across the table: the baulk line, or the head string of a pool table.
  for (const line of markings) {
    if (line.kind !== "line" || (line.name !== "baulk-line" && line.name !== "head-string"))
      continue;
    const y0 = line.from.y;
    if (line.name === "baulk-line") {
      return { box: { ...whole, maxY: y0 }, allows: (_, y) => y <= y0 };
    }
    // A ball on the head string is not behind it (WPA Rules of Play, "bad cue ball placement").
    const maxY = y0 - CLEAR_M;
    return { box: { ...whole, maxY }, allows: (_, y) => y <= maxY, behindY: y0 };
  }
  return undefined;
}

/**
 * The head string the cue ball was put behind (`Position.behindY`), for a shot set up by hand with
 * the cue ball in hand; undefined where there is no such rule, or the ball does not lie behind it.
 */
export function behindYOf(table: TableSpec, area: CueArea | undefined, cue: PlanBall) {
  if (area !== "behind-line") return undefined;
  const y = areaOf(table, area, cue.radiusM)?.behindY;
  return y !== undefined && cue.y < y ? y : undefined;
}

/** The position with the cue ball put somewhere else. */
export function withCueAt(pos: Position, x: number, y: number): Position {
  return {
    ...pos,
    balls: pos.balls.map((b) => (b.id === pos.cueBallId ? { ...b, x, y } : b)),
  };
}

/**
 * The best places for the cue ball, best first: the position from each. When none leaves a direct
 * pot, a few places spread over the area; empty when the table has no such area or no room in it. Yields between
 * pieces of work.
 */
export function* cuePlaceSteps(
  ctx: PlanContext,
  pos: Position,
  area: CueArea,
  options: InHandOptions = DEFAULT_IN_HAND_OPTIONS,
): Generator<undefined, Position[], undefined> {
  const cue = cueOf(pos);
  const allowed = areaOf(ctx.table, area, cue.radiusM);
  if (!allowed) return [];
  const { box, allows, behindY } = allowed;
  const from = (x: number, y: number): Position => ({
    ...withCueAt(pos, x, y),
    ...(behindY === undefined ? {} : { behindY }),
  });
  const others = pos.balls.filter((b) => b.id !== cue.id);
  const free = (x: number, y: number) =>
    x >= box.minX &&
    x <= box.maxX &&
    y >= box.minY &&
    y <= box.maxY &&
    allows(x, y) &&
    pathClear({ x, y }, { x, y }, cue.radiusM, others, [], CLEAR_M);

  const places: { x: number; y: number }[] = [];
  const behind = (target: PlanBall): void => {
    for (const pocket of ctx.pockets) {
      const way = { x: pocket.aim.x - target.x, y: pocket.aim.y - target.y };
      if (laneHalfWidthM(pocket, way, target.radiusM) <= 0) continue;
      if (!pathClear(target, pocket.aim, target.radiusM, others, [target.id])) continue;
      const length = Math.sqrt(way.x * way.x + way.y * way.y);
      const back = { x: -way.x / length, y: -way.y / length };
      const ghost = ghostBall(target, pocket.aim, cue.radiusM + target.radiusM);
      for (const [cos, sin] of options.cuts) {
        for (const side of sin === 0 ? [1] : [1, -1]) {
          const dx = back.x * cos - side * back.y * sin;
          const dy = back.y * cos + side * back.x * sin;
          for (const d of options.distancesM) {
            places.push({ x: ghost.x + d * dx, y: ghost.y + d * dy });
          }
        }
      }
    }
  };
  for (const target of ballsOn(pos.balls, pos.cueBallId, pos.state)) behind(target);
  const n = options.grid;
  const grid = Array.from({ length: n * n }, (_, k) => ({
    x: box.minX + ((box.maxX - box.minX) * ((k % n) + 0.5)) / n,
    y: box.maxY - ((box.maxY - box.minY) * Math.floor(k / n)) / n,
  }));
  // A small area is mostly missed by those lines.
  if (area !== "anywhere") places.push(...grid);

  const ranked: { pos: Position; x: number; y: number; worth: number; i: number }[] = [];
  for (const [i, { x, y }] of places.entries()) {
    if (i > 0 && i % 25 === 0) yield;
    if (!free(x, y)) continue;
    const start = from(x, y);
    const worth = positionValue(ctx, start);
    if (worth > 0) ranked.push({ pos: start, x, y, worth, i });
  }
  const byWorth = (a: (typeof ranked)[number], b: (typeof ranked)[number]) =>
    b.worth - a.worth || a.i - b.i;
  const likely = ranked.sort(byWorth).slice(0, options.estimated);
  for (const [k, p] of likely.entries()) {
    if (k > 0 && k % 10 === 0) yield;
    p.worth = runValue(ctx, p.pos);
  }
  /** The first few of these places that lie apart from each other. */
  const spread = <T extends { readonly x: number; readonly y: number }>(of: readonly T[]): T[] => {
    const kept: T[] = [];
    for (const p of of) {
      if (kept.length >= options.keep) break;
      const near = kept.some(
        (o) =>
          (o.x - p.x) * (o.x - p.x) + (o.y - p.y) * (o.y - p.y) < options.apartM * options.apartM,
      );
      if (!near) kept.push(p);
    }
    return kept;
  };
  if (likely.length > 0) return spread(likely.sort(byWorth)).map((p) => p.pos);
  // No direct pot from anywhere: the ball still has to be put down, for a kick, a bank or a
  // safety. The grid comes first: it covers the area.
  return spread([...grid, ...places].filter((p) => free(p.x, p.y))).map((p) => from(p.x, p.y));
}
