import { ballSizeOf } from "./layout";
import { spotsFor } from "./markings";
import type { BallKind, BallSetSpec, TableSpec } from "./types";

/*
 * Moving a layout to another table (another size, or another kind of pool table).
 *
 * Scaling every position with the playing area keeps the shape of a spread-out layout, but it
 * pulls touching balls apart on a bigger table and pushes them into each other on a smaller one,
 * so a rack stops being a rack. Instead, balls that touch or nearly touch move as one group:
 *  - a group with a ball on a spot the new table also has (the apex of a pool rack on the foot
 *    spot, the black of a blackball rack, a snooker colour) is placed so that ball is on the new
 *    spot;
 *  - any other group keeps its centre at the same share of the length and width;
 *  - inside a group the balls keep their places relative to each other, scaled only by the change
 *    of ball size, so touching balls still touch.
 * A ball on its own is a group of one: it moves to the new spot if it was on one, else it keeps
 * its share of the length and width, as before.
 */

/**
 * Balls closer than this, surface to surface, move together (metres). Design choice: 2 mm holds
 * touching balls and the snooker pack (1 mm from the pink) together; balls set apart on purpose,
 * as in the drills, are further apart and move on their own.
 */
export const CLUSTER_GAP_M = 0.002;

/** A ball centre this close to a spot is on the spot (metres). Design tolerance; links keep 0.01 mm. */
export const ON_SPOT_M = 0.001;

export interface TableWithBalls {
  table: TableSpec;
  ballSet: BallSetSpec;
}

/**
 * The balls' places on another table. Order and every other field are kept. Balls may end up off
 * the new table or overlapping when it is much smaller; run the result through `sanitizeLayout`.
 * Deterministic: groups and anchors are chosen by input order.
 */
export function carryLayout<T extends { readonly kind: BallKind; x: number; y: number }>(
  balls: readonly T[],
  from: TableWithBalls,
  to: TableWithBalls,
): T[] {
  const n = balls.length;
  const radius = balls.map((b) => ballSizeOf(from.ballSet, b.kind).diameterM / 2);

  // Groups of touching balls (union-find; the smaller index is the root).
  const parent = balls.map((_, i) => i);
  const find = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r] as number;
    return r;
  };
  for (let i = 0; i < n; i++) {
    const a = balls[i] as T;
    for (let j = i + 1; j < n; j++) {
      const b = balls[j] as T;
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const gap = Math.sqrt(dx * dx + dy * dy) - (radius[i] as number) - (radius[j] as number);
      if (gap <= CLUSTER_GAP_M) {
        const ri = find(i);
        const rj = find(j);
        if (ri !== rj) parent[Math.max(ri, rj)] = Math.min(ri, rj);
      }
    }
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    const g = groups.get(r);
    if (g) g.push(i);
    else groups.set(r, [i]);
  }

  const fromArea = from.table.playingArea;
  const toArea = to.table.playingArea;
  const sx = toArea.widthM / fromArea.widthM;
  const sy = toArea.lengthM / fromArea.lengthM;
  const sizeRatio = to.ballSet.object.diameterM / from.ballSet.object.diameterM;
  const fromSpots = spotsFor(from.table);
  const toSpots = new Map(spotsFor(to.table).map((s) => [s.name, s]));

  const out = balls.slice();
  for (const members of groups.values()) {
    // The anchor: the first ball on a spot the new table also has, else the group's centre.
    let anchor: { x: number; y: number } | undefined;
    let target: { x: number; y: number } | undefined;
    for (const i of members) {
      const b = balls[i] as T;
      const spot = fromSpots.find(
        (s) => toSpots.has(s.name) && Math.hypot(b.x - s.x, b.y - s.y) <= ON_SPOT_M,
      );
      if (spot) {
        // The old spot maps to the new one; every ball keeps its offset from the spot.
        const next = toSpots.get(spot.name) as { x: number; y: number };
        anchor = { x: spot.x, y: spot.y };
        target = { x: next.x, y: next.y };
        break;
      }
    }
    if (!anchor || !target) {
      let cx = 0;
      let cy = 0;
      for (const i of members) {
        cx += (balls[i] as T).x;
        cy += (balls[i] as T).y;
      }
      anchor = { x: cx / members.length, y: cy / members.length };
      target = { x: anchor.x * sx, y: anchor.y * sy };
    }
    for (const i of members) {
      const b = balls[i] as T;
      out[i] = {
        ...b,
        x: target.x + (b.x - anchor.x) * sizeRatio,
        y: target.y + (b.y - anchor.y) * sizeRatio,
      };
    }
  }
  return out;
}
