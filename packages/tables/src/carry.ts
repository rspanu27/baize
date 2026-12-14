import { ballSizeOf } from "./layout";
import { spotsFor } from "./markings";
import { rackFits, rackLayout } from "./racks";
import type { BallKind, BallSetSpec, RackKind, TableSpec } from "./types";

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
 *
 * Pool and UK (blackball) tables share no spot names, so between them the place of the 8 or the
 * black in each table's own rack counts as a shared spot: a rack carried across stays a rack in
 * the rack's place, with its 8 or black where the new table's rack puts it.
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
  if (from.table.game !== to.table.game) {
    const a = rackKeySpot(from);
    const b = rackKeySpot(to);
    if (a && b) {
      fromSpots.push(a);
      toSpots.set(b.name, b);
    }
  }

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
    // A ball whose size changes by another ratio than the object balls (a UK cue ball is
    // smaller than its object balls, a pool one is not) would end up overlapping or apart from
    // the balls it touched: put it back against them at the same gaps. Against two touching
    // balls (a cue ball in the V of two) it goes where both distances hold, on the side it was
    // on; against one, along the line between the two centres. A ball wedged in a straight
    // line between two others cannot keep both gaps; it keeps the nearer one and
    // `sanitizeLayout` settles the other.
    for (const i of members) {
      const a = balls[i] as T;
      const own = ballSizeOf(to.ballSet, a.kind).diameterM / 2 / (radius[i] as number);
      if (Math.abs(own - sizeRatio) < 1e-9) continue;
      const near: { j: number; d: number; reach: number }[] = [];
      for (const j of members) {
        if (j === i) continue;
        const b = balls[j] as T;
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const d = Math.sqrt(dx * dx + dy * dy);
        const gap = d - (radius[i] as number) - (radius[j] as number);
        const reach =
          ballSizeOf(to.ballSet, a.kind).diameterM / 2 +
          ballSizeOf(to.ballSet, b.kind).diameterM / 2 +
          gap;
        near.push({ j, d, reach });
      }
      // Nearest first; ties by input order, so the result does not depend on anything else.
      near.sort((p, q) => p.d - q.d || p.j - q.j);
      const first = near[0];
      if (!first || first.d === 0) continue;
      const second = near[1];
      const bothTouch =
        second !== undefined &&
        second.d - (radius[i] as number) - (radius[second.j] as number) <= CLUSTER_GAP_M;
      const placed = bothTouch
        ? againstTwo(
            a,
            balls[first.j] as T,
            balls[second.j] as T,
            out[first.j] as T,
            out[second.j] as T,
            first.reach,
            second.reach,
          )
        : undefined;
      if (placed) {
        out[i] = { ...(out[i] as T), x: placed.x, y: placed.y };
        continue;
      }
      const b = balls[first.j] as T;
      const at = out[first.j] as T;
      out[i] = {
        ...(out[i] as T),
        x: at.x + ((a.x - b.x) / first.d) * first.reach,
        y: at.y + ((a.y - b.y) / first.d) * first.reach,
      };
    }
  }
  return out;
}

/** The rack whose 8 or black marks where a pool-type table's balls are racked. */
const KEY_RACK: Partial<Record<TableSpec["game"], RackKind>> = {
  pool: "pool-8ball",
  blackball: "blackball",
};

const RACK_KEY = "rack-8";

/** Where the table's own 8-ball or blackball rack puts its 8 or black, as a spot named `rack-8`. */
function rackKeySpot(on: TableWithBalls): { name: string; x: number; y: number } | undefined {
  const rack = KEY_RACK[on.table.game];
  if (!rack || !rackFits(on.table, on.ballSet, rack)) return undefined;
  const key = rackLayout(on.table, on.ballSet, rack).balls.find(
    (b) => b.kind === "8" || b.kind === "black",
  );
  return key ? { name: RACK_KEY, x: key.x, y: key.y } : undefined;
}

/**
 * The point at distance `r1` from `p1` and `r2` from `p2` (the new centres of two balls), on the
 * same side of the line from the first to the second as `a` was of the old line from `b1` to
 * `b2`; undefined when the two circles do not meet.
 */
function againstTwo(
  a: { x: number; y: number },
  b1: { x: number; y: number },
  b2: { x: number; y: number },
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  r1: number,
  r2: number,
): { x: number; y: number } | undefined {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const d = Math.sqrt(dx * dx + dy * dy);
  if (d === 0 || d > r1 + r2 || d < Math.abs(r1 - r2)) return undefined;
  const along = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
  const h2 = r1 * r1 - along * along;
  if (h2 <= 0) return undefined;
  const h = Math.sqrt(h2);
  const side = (b2.x - b1.x) * (a.y - b1.y) - (b2.y - b1.y) * (a.x - b1.x) >= 0 ? 1 : -1;
  const ux = dx / d;
  const uy = dy / d;
  return {
    x: p1.x + ux * along - uy * h * side,
    y: p1.y + uy * along + ux * h * side,
  };
}
