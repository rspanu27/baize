import { chanceInWindow, laneHalfWidthM, pathClear } from "./geometry";
import { afterShot, coloursInOrder, endsRack, laterInPool, snookerValue } from "./rules";
import { potPairs } from "./shots";
import type { PlanContext, Position, ShotOutcome } from "./shots";
import type { PlanBall } from "./types";

/**
 * How good a position is for the next shot (task 6.5), without the simulator: the best pot by
 * the geometric estimate, chance times value. Direct pots only: a position whose only shots are
 * kicks, banks or combinations counts as nothing on.
 *
 * The straight-line window leaves out how the jaws funnel a ball in and how much of the drop
 * circle a ball may cross; against the simulator's own windows it is too narrow by a factor of
 * 1.5 to 2.2 at the median (test/calibration.test.ts measures this on the smallest and largest
 * presets and a custom table). It is widened by this factor so that the end-of-route estimate
 * and the simulated pot chances are on the same scale.
 */
export const GEOMETRIC_WINDOW_SCALE = 1.8;

/** The best next pot from a position, by the widened geometric estimate: chance times value. */
export function positionValue(ctx: PlanContext, pos: Position): number {
  let best = 0;
  for (const pair of potPairs(ctx, pos)) {
    const w = pair.estimate.aimHalfWindowRad * GEOMETRIC_WINDOW_SCALE;
    const v = chanceInWindow(w, w, pair.aimErrorRad) * pair.value;
    if (v > best) best = v;
  }
  return best;
}

/**
 * Where the cue ball is taken to be for a ball that is not next: this far off, at this cut. The
 * same on every table: a share of the table's length was tried and played no better.
 */
const TYPICAL_CUE_M = 0.7;
const TYPICAL_CUT_COS = 0.87;
/** Chance of a later ball with no way into any pocket as the balls lie now. */
const SHUT_CHANCE = 0.15;
/** Chance of leaving a playable angle on each later ball, on top of the chance of potting it. */
const CONTROL = 0.9;

/** How likely this ball is potted once the cue ball is reasonably placed for it. */
function easeOf(ctx: PlanContext, pos: Position, ball: PlanBall): number {
  const cue = pos.balls.find((b) => b.id === pos.cueBallId);
  const s = ball.radiusM + (cue?.radiusM ?? ball.radiusM);
  const ids = [ball.id, pos.cueBallId];
  let best = SHUT_CHANCE;
  for (const pocket of ctx.pockets) {
    const travel = { x: pocket.aim.x - ball.x, y: pocket.aim.y - ball.y };
    const lane = laneHalfWidthM(pocket, travel, ball.radiusM);
    if (lane <= 0 || !pathClear(ball, pocket.aim, ball.radiusM, pos.balls, ids)) continue;
    const d = Math.sqrt(travel.x * travel.x + travel.y * travel.y);
    const w = ((lane / d) * s * TYPICAL_CUT_COS * GEOMETRIC_WINDOW_SCALE) / TYPICAL_CUE_M;
    best = Math.max(best, chanceInWindow(w, w, ctx.level.aimErrorRad));
  }
  return CONTROL * best;
}

/** The order the balls after the next one are expected to go in, each with its worth. */
function laterBalls(
  pos: Position,
  nextId: string,
  ease: ReadonlyMap<string, number>,
): { chance: number; value: number }[] {
  const { state } = pos;
  const rest = pos.balls.filter((b) => b.id !== pos.cueBallId && b.id !== nextId);
  const easeFor = (b: PlanBall): number => ease.get(b.id) ?? 0;
  const easiestFirst = (list: readonly PlanBall[]): PlanBall[] =>
    list
      .map((b, i) => ({ b, i }))
      .sort((p, q) => easeFor(q.b) - easeFor(p.b) || p.i - q.i)
      .map(({ b }) => b);
  if (state.game !== "snooker") {
    return laterInPool(rest, state, easiestFirst).map((b) => ({ chance: easeFor(b), value: 1 }));
  }
  const reds = easiestFirst(rest.filter((b) => b.kind === "red"));
  const colours = coloursInOrder(rest);
  const inOrder = colours.map((b) => ({ chance: easeFor(b), value: snookerValue(b.kind) }));
  if (state.phase === "colours") return inOrder;
  // The colour taken after each red: the one worth most, chance and points together.
  const all = coloursInOrder(pos.balls);
  let pick = { chance: 0, value: 0 };
  for (const b of all) {
    const c = { chance: easeFor(b), value: snookerValue(b.kind) };
    if (c.chance * c.value > pick.chance * pick.value) pick = c;
  }
  const out: { chance: number; value: number }[] = [];
  if (state.phase === "red") out.push(pick);
  for (const red of reds) out.push({ chance: easeFor(red), value: 1 }, pick);
  return [...out, ...all.map((b) => ({ chance: easeFor(b), value: snookerValue(b.kind) }))];
}

/**
 * What a position is worth for the whole of the run, not only its next pot: the best next pot,
 * its chance times (its value and what is expected after it). The balls after it are taken in the
 * order the game asks for, or the easiest first where the player may choose, each with the
 * chance it has with the cue ball reasonably placed. So a position is worth more when the balls
 * left are open, and a ball stuck on a cushion or behind others counts against every route.
 */
export function runValue(ctx: PlanContext, pos: Position): number {
  const pairs = potPairs(ctx, pos);
  if (pairs.length === 0) return 0;
  const ease = new Map(
    pos.balls
      .filter((b) => b.id !== pos.cueBallId)
      .map((b) => [b.id, easeOf(ctx, pos, b)] as const),
  );
  const after = new Map<string, number>();
  let best = 0;
  for (const pair of pairs) {
    let later = after.get(pair.target.id);
    if (later === undefined) {
      later = 0;
      let reach = 1;
      if (!endsRack(pair.target.kind, pos)) {
        for (const b of laterBalls(pos, pair.target.id, ease)) {
          reach *= b.chance;
          later += reach * b.value;
        }
      }
      after.set(pair.target.id, later);
    }
    const w = pair.estimate.aimHalfWindowRad * GEOMETRIC_WINDOW_SCALE;
    const v = chanceInWindow(w, w, pair.aimErrorRad) * (pair.value + later);
    if (v > best) best = v;
  }
  return best;
}

/** The position after one outcome of a shot (balls moved, potted ones off, state moved on). */
export function positionAfter(ctx: PlanContext, pos: Position, outcome: ShotOutcome): Position {
  const next = afterShot(
    outcome.result,
    pos.balls,
    pos.cueBallId,
    pos.state,
    ctx.table,
    outcome.judgement,
  );
  return { balls: next.balls, cueBallId: pos.cueBallId, state: next.state };
}

/**
 * The value of the position a pot leaves, given that it drops: what the rest of the run is worth
 * (`runValue`), averaged over the outcomes given (by default the speeds the player may hit),
 * counting only those in which it drops. 0 when the shot ends the rack.
 */
export function leaveValue(
  ctx: PlanContext,
  pos: Position,
  outcomes: readonly ShotOutcome[],
): number {
  let total = 0;
  let weight = 0;
  for (const o of outcomes) {
    if (!o.success) continue;
    weight += o.weight;
    if (o.judgement.finished) continue;
    total += o.weight * runValue(ctx, positionAfter(ctx, pos, o));
  }
  return weight > 0 ? total / weight : 0;
}
