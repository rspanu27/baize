import type { ImagePoint } from "../types";

/**
 * Which ball is which blob, for all balls together. Taking the best match first is wrong where
 * it matters most: when a ball hits another and stops, the ball it hit is nearest to where the
 * first was heading. Only the choice for both balls at once tells them apart, so the first
 * choice is improved by moving one ball at a time to another place, together with the ball that
 * is in the way there, for as long as that lowers the total cost. Deterministic.
 */

/** A place a ball could be, and what choosing it costs. */
export interface Match {
  /** Index of the ball; ties are settled in favour of the lower one. */
  readonly ball: number;
  /** Index of the blob it would be in. */
  readonly blob: number;
  readonly cost: number;
  readonly at: ImagePoint;
  /** Radius of the ball there, pixels. */
  readonly radiusPx: number;
  /** The area the ball is expected to cover (disc and streak), pixels. */
  readonly expectedPx: number;
}

/** Leaving a ball without a place costs this much; a place that costs more is not taken. */
export const NO_PLACE_COST = 1.9;
/** A blob may hold balls whose expected areas add up to this many times its own. */
export const SHARE_SLACK = 1.4;
const MAX_ROUNDS = 20;

/** Two balls that touch in the picture are told apart from this many radii on. */
const SEPARATE_RADII = 1.2;

/** Whether two places are far enough apart for two balls to be seen there. */
export const separate = (p: Match, q: Match): boolean =>
  Math.hypot(p.at.u - q.at.u, p.at.v - q.at.v) >= SEPARATE_RADII * Math.min(p.radiusPx, q.radiusPx);

/** The balls that would have to give way for `m`; undefined when that is more than one of a blob. */
const conflict = (
  m: Match,
  others: readonly Match[],
  blobPx: readonly number[],
): Match[] | undefined => {
  // One ball often shows as several blobs (a stripe, a reflection): a place that a ball has
  // through one of them is not free for another ball.
  const near = others.filter(
    (o) =>
      o.blob !== m.blob &&
      Math.hypot(o.at.u - m.at.u, o.at.v - m.at.v) < Math.min(o.radiusPx, m.radiusPx),
  );
  // Balls in one blob: told apart, or balls of one colour in a blob large enough for them.
  const inBlob = others.filter((o) => o.blob === m.blob);
  const same = inBlob.filter((o) => !separate(o, m));
  if (same.length === 0) return near;
  const area = inBlob.reduce((a, o) => a + o.expectedPx, m.expectedPx);
  if (area <= SHARE_SLACK * (blobPx[m.blob] as number)) return near;
  // One ball less may be enough; more is not tried.
  return same.length === 1 ? [...near, same[0] as Match] : undefined;
};

/** The chosen place of each ball that has one, by ball index. */
export function assign(matches: readonly Match[], blobPx: readonly number[]): Map<number, Match> {
  const sorted = matches
    .filter((m) => m.cost < NO_PLACE_COST)
    .sort((p, q) => p.cost - q.cost || p.ball - q.ball || p.blob - q.blob);
  const chosen = new Map<number, Match>();
  const without = (...balls: number[]) =>
    [...chosen.values()].filter((o) => !balls.includes(o.ball));
  for (const m of sorted) {
    if (chosen.has(m.ball)) continue;
    if (conflict(m, without(m.ball), blobPx)?.length === 0) chosen.set(m.ball, m);
  }
  const costOf = (ball: number) => chosen.get(ball)?.cost ?? NO_PLACE_COST;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    let better = false;
    for (const m of sorted) {
      if (chosen.get(m.ball) === m) continue;
      const inTheWay = conflict(m, without(m.ball), blobPx);
      if (!inTheWay || inTheWay.length > 1) continue;
      const other = inTheWay[0];
      if (!other) {
        if (m.cost < costOf(m.ball) - 1e-9) {
          chosen.set(m.ball, m);
          better = true;
        }
        continue;
      }
      // The ball in the way takes its best other place, or none.
      const rest = [...without(m.ball, other.ball), m];
      const next = sorted.find(
        (o) => o.ball === other.ball && conflict(o, rest, blobPx)?.length === 0,
      );
      const now = costOf(m.ball) + other.cost;
      if (m.cost + (next?.cost ?? NO_PLACE_COST) < now - 1e-9) {
        chosen.set(m.ball, m);
        if (next) chosen.set(other.ball, next);
        else chosen.delete(other.ball);
        better = true;
      }
    }
    if (!better) break;
  }
  return chosen;
}
