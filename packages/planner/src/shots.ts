import { STANDARD_GRAVITY } from "@baize/physics";
import type { CushionSegment, SimResult, Vec2 } from "@baize/physics";
import { MAX_TIP, aimErrorFor, cueingAt } from "./execution";
import type { Cueing } from "./execution";
import { chanceInWindow, estimatePot, pathClear, pocketTargets, railsOf } from "./geometry";
import type { PocketTarget, PotEstimate } from "./geometry";
import { atan2 } from "./math";
import { ballsLeftFor, ballsOn, judgeShot, potValue } from "./rules";
import type { ShotJudgement } from "./rules";
import type {
  GameState,
  PlanBall,
  PlanInput,
  PlayerLevel,
  PotVia,
  ShotParams,
  ShotRunner,
} from "./types";

/**
 * Pot shots for one position, played through the simulator (task 6.4).
 *
 * For each ball on and each pocket it can reach, ranked by the geometric estimate, the aim is
 * refined with the simulator until the object ball leaves along the pocket line (so throw and
 * squirt are allowed for), the window of aims that still pot is found by searching each side,
 * and the aim is moved to the window's middle. Variants of speed and tip are then re-aimed
 * and played at three speeds standing for the player's speed error.
 */

/** A position: where the balls are and what the player is on. */
export interface Position {
  readonly balls: readonly PlanBall[];
  readonly cueBallId: string;
  readonly state: GameState;
  /**
   * The cue ball was in hand behind the head string, at this `y` (metres), for the shot to come:
   * see `judgeShot`. Not set for any later shot.
   */
  readonly behindY?: number;
}

/** What every step of a planning run shares. `calls` counts runner calls (the budget). */
export interface PlanContext {
  readonly table: PlanInput["table"];
  readonly pockets: readonly PocketTarget[];
  readonly rails: readonly CushionSegment[];
  readonly level: PlayerLevel;
  readonly cloth: PlanInput["cloth"];
  readonly run: ShotRunner;
  calls: number;
}

export function makeContext(input: PlanInput): PlanContext {
  const ctx: PlanContext = {
    table: input.table,
    pockets: pocketTargets(input.table),
    rails: railsOf(input.table),
    level: input.level,
    cloth: input.cloth,
    calls: 0,
    run: (balls, shot) => {
      ctx.calls++;
      return input.run(balls, shot);
    },
  };
  return ctx;
}

/** A ball on, a pocket, and the straight-line picture of the pot. */
export interface PotPair {
  readonly target: PlanBall;
  readonly pocket: PocketTarget;
  readonly estimate: PotEstimate;
  /** The player's aim error for the easiest stroke that plays it, radians. */
  readonly aimErrorRad: number;
  /** Geometric pot chance with that aim error, and no throw, squirt or speed error. */
  readonly geometricChance: number;
  readonly value: number;
}

export function cueOf(pos: Position): PlanBall {
  const cue = pos.balls.find((b) => b.id === pos.cueBallId);
  if (!cue) throw new Error(`no cue ball ${pos.cueBallId}`);
  return cue;
}

/** The room for the cue behind the cue ball, for a shot in this direction. */
export function cueingFor(ctx: PlanContext, pos: Position, aimRad: number): Cueing {
  return cueingAt(ctx.table, ctx.rails, cueOf(pos), pos.balls, aimRad);
}

/** The spread of the cue ball's direction when this player plays this shot from here, radians. */
export function aimErrorOf(ctx: PlanContext, pos: Position, shot: ShotParams): number {
  return aimErrorFor(ctx.level, cueingFor(ctx, pos, shot.aimAngleRad), shot);
}

/** The tip heights of a list that the cue can reach, with the lowest it can where some are not. */
export function playableVerticals(verticals: readonly number[], lowest: number): number[] {
  const out = verticals.filter((v) => v >= lowest);
  if (out.length < verticals.length && !out.includes(lowest)) out.unshift(lowest);
  return out;
}

/** cos(80 degrees): thinner cuts are not tried (ARCHITECTURE section 10). */
export const MIN_CUT_COS = 0.17364817766693033;

/**
 * Every pot that is on in straight lines: lines to the contact and to the pocket clear, a cut
 * of at most 80 degrees, a lane the ball fits. Best first (geometric chance times value), ties in
 * ball order then pocket order.
 */
export function potPairs(ctx: PlanContext, pos: Position): PotPair[] {
  const cue = cueOf(pos);
  const on = ballsOn(pos.balls, pos.cueBallId, pos.state);
  const objectBallsLeft = ballsLeftFor(pos.balls, pos.cueBallId, pos.state);
  const pairs: PotPair[] = [];
  for (const target of on) {
    // Straight at a ball behind the line the cue ball is played from: a foul.
    if (pos.behindY !== undefined && target.y < pos.behindY) continue;
    const value = potValue(target.kind, pos.state, objectBallsLeft);
    for (const pocket of ctx.pockets) {
      const estimate = estimatePot({
        cue,
        target,
        cueRadiusM: cue.radiusM,
        targetRadiusM: target.radiusM,
        pocket,
      });
      if (estimate.aimHalfWindowRad <= 0 || estimate.cutCos < MIN_CUT_COS) continue;
      const ids = [cue.id, target.id];
      if (!pathClear(cue, estimate.ghost, cue.radiusM, pos.balls, ids)) continue;
      if (!pathClear(target, pocket.aim, target.radiusM, pos.balls, ids)) continue;
      const cueing = cueingFor(ctx, pos, aimAt(cue, estimate.ghost));
      const w = estimate.aimHalfWindowRad;
      // Centre ball, or with follow where that needs a less raised cue.
      const speedMps = leastSpeedMps(estimate, ctx.cloth);
      const errorAt = (vertical: number) =>
        aimErrorFor(ctx.level, cueing, {
          aimAngleRad: 0,
          speedMps,
          tipOffset: { side: 0, vertical },
        });
      const aimErrorRad = Math.min(errorAt(0), errorAt(0.3));
      pairs.push({
        target,
        pocket,
        estimate,
        aimErrorRad,
        geometricChance: chanceInWindow(w, w, aimErrorRad),
        value,
      });
    }
  }
  // Stable sort keeps ball order then pocket order among equals.
  return pairs
    .map((p, i) => ({ p, i }))
    .sort((a, b) => b.p.geometricChance * b.p.value - a.p.geometricChance * a.p.value || a.i - b.i)
    .map(({ p }) => p);
}

export const SPEED_NODE_Z = Math.sqrt(3);

/** Directions from the player's speed error: 3-point Gauss-Hermite nodes and weights. */
export const SPEED_NODES: readonly { readonly z: number; readonly weight: number }[] = [
  { z: -SPEED_NODE_Z, weight: 1 / 6 },
  { z: 0, weight: 2 / 3 },
  { z: SPEED_NODE_Z, weight: 1 / 6 },
];

/** One way of playing a pot, with what happens at the three speeds. */
export interface PotCandidate {
  /** The ball potted. */
  readonly targetId: string;
  /** Set when the pot is a kick, a bank or a combination (`indirect.ts`). */
  readonly via?: PotVia;
  readonly pocketId: PocketTarget["id"];
  readonly shot: ShotParams;
  /** Chance of the pot: inside the aim window, and dropping at the speeds the player may hit. */
  readonly chance: number;
  /** Points or balls the pot is worth. */
  readonly value: number;
  /** Half-width of the aim window that pots, radians. */
  readonly halfWindowRad: number;
  /** The shot at the planned speed, then at the slower and faster speed nodes. */
  readonly outcomes: readonly ShotOutcome[];
  /** Direct pots: how to aim another way of playing the same pot (see `improveShot`). */
  readonly aiming?: AimModel;
}

/** What it takes to re-aim a pot for another speed or tip. */
export interface AimModel {
  /** Change in the object ball's direction per radian of aim. */
  readonly slope: number;
  /** The pocket line, and the wanted departure from it, radians. */
  readonly desired: Vec2;
  readonly wantedRad: number;
}

export interface ShotOutcome {
  readonly weight: number;
  readonly speedMps: number;
  readonly result: SimResult;
  readonly judgement: ShotJudgement;
  /** The intended ball dropped and there was no foul. */
  readonly success: boolean;
}

/** The ways of playing each pot that the generator tries. Defaults are set in `DEFAULT_SHOT_OPTIONS`. */
export interface ShotOptions {
  /** How many pots (ball and pocket) go on to the simulator. */
  readonly maxPairs: number;
  /** Speeds tried, as multiples of the least speed that reaches the pocket. */
  readonly speedFactors: readonly number[];
  /** Tip heights tried with no side (fractions of the radius; negative is draw). */
  readonly verticals: readonly number[];
  /** Side tried, at the `sideVerticals` heights and the middle speed factors. */
  readonly sides: readonly number[];
  readonly sideVerticals: readonly number[];
  /** No shot faster than this. */
  readonly maxSpeedMps: number;
}

export const DEFAULT_SHOT_OPTIONS: ShotOptions = {
  maxPairs: 6,
  speedFactors: [1.3, 1.8, 2.6, 3.8],
  verticals: [-0.4, -0.2, 0, 0.2, 0.4],
  sides: [-0.25, 0.25],
  sideVerticals: [-0.2, 0.2],
  maxSpeedMps: 8,
};

/** The pot's aim, refined and centred in its window. */
interface CentredPot {
  /** Aim at which the object ball leaves along the pocket line. */
  readonly aimRad: number;
  /** Middle of the window that pots. */
  readonly centreRad: number;
  readonly halfWindowRad: number;
  /** Change in the object ball's direction per radian of aim. */
  readonly slope: number;
  readonly desired: Vec2;
}

/** The object ball's departure direction against the wanted one, radians (signed). */
export function departureError(
  result: SimResult,
  cueId: string,
  targetId: string,
  desired: Vec2,
): number | undefined {
  const first = result.events.find(
    (e) => e.type === "ball-ball" && (e.ballId === cueId || e.otherBallId === cueId),
  );
  if (!first || first.type !== "ball-ball") return undefined;
  const other = first.ballId === cueId ? first.otherBallId : first.ballId;
  if (other !== targetId) return undefined;
  const track = result.tracks.find((t) => t.id === targetId);
  const seg = track?.segments.find((s) => s.t0 >= first.t - 1e-12);
  if (!seg) return undefined;
  const v = seg.v0;
  return atan2(desired.x * v.y - desired.y * v.x, desired.x * v.x + desired.y * v.y);
}

const AIM_TOLERANCE_RAD = 2e-5;
/** Tips tried in turn for the shot the window is measured on: stun, follow, draw. */
const BASE_VERTICALS = [0, 0.3, -0.3] as const;
const MAX_REFINE = 5;
const EDGE_BISECTIONS = 6;
const MAX_EDGE_RAD = 0.1;

/** The least cue ball speed that sends the object ball to the pocket with a little pace left. */
export function leastSpeedMps(
  estimate: PotEstimate,
  cloth: PlanInput["cloth"],
  arrivalMps = 0.25,
): number {
  const a = cloth.rollingResistance * STANDARD_GRAVITY;
  // A ball that starts sliding rolls on at 5/7 of its speed, so it needs 7/5 of the rolling
  // speed that carries it the distance.
  const objectSpeed = 1.4 * Math.sqrt(arrivalMps * arrivalMps + 2 * a * estimate.targetDistanceM);
  const atContact = objectSpeed / (0.975 * Math.max(0.2, estimate.cutCos));
  return 1.2 * Math.sqrt(atContact * atContact + 2 * a * estimate.cueDistanceM);
}

export function aimAt(from: Vec2, to: Vec2): number {
  return atan2(to.y - from.y, to.x - from.x);
}

function play(
  ctx: PlanContext,
  pos: Position,
  pair: PotPair,
  aimRad: number,
  speedMps: number,
  tip: ShotParams["tipOffset"],
): { result: SimResult; judgement: ShotJudgement; success: boolean } {
  return playPot(ctx, pos, pair.target.id, pair.pocket.id, aimRad, speedMps, tip);
}

export function playPot(
  ctx: PlanContext,
  pos: Position,
  targetId: string,
  pocketId: PocketTarget["id"],
  aimRad: number,
  speedMps: number,
  tip: ShotParams["tipOffset"],
): { result: SimResult; judgement: ShotJudgement; success: boolean } {
  const result = ctx.run(pos.balls, {
    ballId: pos.cueBallId,
    aimAngleRad: aimRad,
    speedMps,
    tipOffset: tip,
  });
  const intended = { targetId, pocketId };
  const judgement = judgeShot(result, pos.balls, pos.cueBallId, pos.state, intended, pos.behindY);
  // A simulation stopped at its limits left balls still moving: nothing is known of its end.
  const success = result.status === "complete" && judgement.intendedPotted && !judgement.foul;
  return { result, judgement, success };
}

/**
 * The candidate's chance with its own window: the aim window is searched again with the
 * candidate's own speed and tip, around its own aim (which may sit off the window's middle).
 * The generator measures one window per pot and shares it among that pot's variants, which can
 * overstate a variant's chance; the search calls this for the shots it keeps.
 */
export function remeasureChance(ctx: PlanContext, pos: Position, c: PotCandidate): PotCandidate {
  const { aimAngleRad, speedMps, tipOffset } = c.shot;
  const w = windowAround(
    (a) => playPot(ctx, pos, c.targetId, c.pocketId, a, speedMps, tipOffset).success,
    aimAngleRad,
    Math.max(2e-4, c.halfWindowRad / 2),
  );
  let speedShare = 0;
  for (const o of c.outcomes) if (o.success) speedShare += o.weight;
  return {
    ...c,
    chance: chanceInWindow(w.low, w.high, aimErrorOf(ctx, pos, c.shot)) * speedShare,
    halfWindowRad: (w.low + w.high) / 2,
  };
}

/**
 * Refines the aim for one way of playing the pot, then finds the window of aims that pot and
 * its middle. Undefined when the pot does not drop even at the refined aim.
 */
function centrePot(
  ctx: PlanContext,
  pos: Position,
  pair: PotPair,
  speedMps: number,
  tip: ShotParams["tipOffset"],
): CentredPot | undefined {
  const cue = cueOf(pos);
  const dx = pair.pocket.aim.x - pair.target.x;
  const dy = pair.pocket.aim.y - pair.target.y;
  const l = Math.sqrt(dx * dx + dy * dy);
  const desired = { x: dx / l, y: dy / l };
  const err = (aim: number): number | undefined =>
    departureError(
      play(ctx, pos, pair, aim, speedMps, tip).result,
      pos.cueBallId,
      pair.target.id,
      desired,
    );

  // Secant steps on the departure error, starting from the ghost-ball line.
  let a0 = aimAt(cue, pair.estimate.ghost);
  let f0 = err(a0);
  if (f0 === undefined) return undefined;
  let a1 = a0 + 1e-4;
  let f1 = err(a1);
  if (f1 === undefined) return undefined;
  let slope = (f1 - f0) / (a1 - a0);
  for (let i = 0; i < MAX_REFINE && Math.abs(f1) > AIM_TOLERANCE_RAD; i++) {
    if (f1 === f0 || slope === 0) break;
    const a2 = a1 - f1 / slope;
    const f2 = err(a2);
    if (f2 === undefined) break;
    a0 = a1;
    f0 = f1;
    a1 = a2;
    f1 = f2;
    slope = (f1 - f0) / (a1 - a0);
  }
  if (!Number.isFinite(slope) || slope === 0) return undefined;
  const aimRad = a1;
  if (!play(ctx, pos, pair, aimRad, speedMps, tip).success) return undefined;

  const { low, high } = windowAround(
    (aim) => play(ctx, pos, pair, aim, speedMps, tip).success,
    aimRad,
    Math.max(2e-4, pair.estimate.aimHalfWindowRad / 2),
  );
  return {
    aimRad,
    centreRad: aimRad + (high - low) / 2,
    halfWindowRad: (high + low) / 2,
    slope,
    desired,
  };
}

/**
 * The window of aims around `aimRad` at which `success` holds (it must hold at `aimRad`): each
 * edge is found by stepping out from `startRad` (at most half of `MAX_EDGE_RAD`), doubling,
 * until it fails, then bisecting. Returns how far each edge is from `aimRad` (both positive or
 * zero), at most `MAX_EDGE_RAD`.
 */
export function windowAround(
  success: (aimRad: number) => boolean,
  aimRad: number,
  startRad: number,
): { low: number; high: number } {
  const edge = (sign: number): number => {
    let inside = 0;
    let outside = Math.min(startRad, MAX_EDGE_RAD / 2);
    while (success(aimRad + sign * outside)) {
      inside = outside;
      // A window this wide is as good as certain for any player: report the cap.
      if (outside >= MAX_EDGE_RAD) return MAX_EDGE_RAD;
      outside = Math.min(MAX_EDGE_RAD, outside * 2);
    }
    for (let i = 0; i < EDGE_BISECTIONS; i++) {
      const mid = (inside + outside) / 2;
      if (success(aimRad + sign * mid)) inside = mid;
      else outside = mid;
    }
    return (inside + outside) / 2;
  };
  return { high: edge(1), low: edge(-1) };
}

/** The speeds and tips tried for a pot, in a fixed order. */
function variants(
  least: number,
  topSpeed: number,
  options: ShotOptions,
  lowest: number,
): { speedMps: number; tip: ShotParams["tipOffset"] }[] {
  const out: { speedMps: number; tip: ShotParams["tipOffset"] }[] = [];
  const speeds = options.speedFactors.map((f) => Math.min(topSpeed, f * least));
  for (const speedMps of speeds) {
    for (const vertical of playableVerticals(options.verticals, lowest)) {
      out.push({ speedMps, tip: { side: 0, vertical } });
    }
  }
  const middle = speeds.slice(1, -1);
  for (const speedMps of middle) {
    for (const vertical of playableVerticals(options.sideVerticals, lowest)) {
      for (const side of options.sides) {
        if (side * side + vertical * vertical > MAX_TIP * MAX_TIP) continue;
        out.push({ speedMps, tip: { side, vertical } });
      }
    }
  }
  return out;
}

/** One way of playing a direct pot, before it is aimed. */
interface Variant {
  readonly targetId: string;
  readonly pocketId: PocketTarget["id"];
  readonly value: number;
  readonly halfWindowRad: number;
  readonly aiming: AimModel;
  /** Where to start aiming. */
  readonly aimRad: number;
  readonly speedMps: number;
  readonly tip: ShotParams["tipOffset"];
  readonly cueing: Cueing;
}

/**
 * Aims one way of playing a pot so that its object ball leaves in the wanted direction, and plays
 * it at the speeds the player may hit. Undefined when it does not drop at the planned speed.
 */
function playVariant(ctx: PlanContext, pos: Position, v: Variant): PotCandidate | undefined {
  const { aiming, speedMps, tip } = v;
  const playAt = (aim: number, speed: number) =>
    playPot(ctx, pos, v.targetId, v.pocketId, aim, speed, tip);
  const probe = playAt(v.aimRad, speedMps);
  const f = departureError(probe.result, pos.cueBallId, v.targetId, aiming.desired);
  if (f === undefined) return undefined;
  const aimAngleRad = v.aimRad + (aiming.wantedRad - f) / aiming.slope;
  const outcomes: ShotOutcome[] = SPEED_NODES.map((node) => {
    const speed = speedMps * (1 + node.z * ctx.level.speedError);
    const r =
      node.z === 0 && Math.abs(aimAngleRad - v.aimRad) < 1e-9 ? probe : playAt(aimAngleRad, speed);
    return { weight: node.weight, speedMps: speed, ...r };
  });
  // Planned speed first.
  outcomes.sort((a, b) => (a.weight === b.weight ? a.speedMps - b.speedMps : b.weight - a.weight));
  if (outcomes[0]?.success !== true) return undefined;
  let speedShare = 0;
  for (const o of outcomes) if (o.success) speedShare += o.weight;
  const shot: ShotParams = { aimAngleRad, speedMps, tipOffset: tip };
  const w = v.halfWindowRad;
  return {
    targetId: v.targetId,
    pocketId: v.pocketId,
    shot,
    chance: chanceInWindow(w, w, aimErrorFor(ctx.level, v.cueing, shot)) * speedShare,
    value: v.value,
    halfWindowRad: w,
    outcomes,
    aiming,
  };
}

/** Steps tried around a shot to improve it: a factor on the speed, and shares of the radius. */
const SPEED_STEP = 1.14;
const VERTICAL_STEP = 0.1;
const SIDE_STEP = 0.12;

/**
 * Improves a direct pot by small steps in speed, tip height and side, as long as `worth` (called
 * with each way of playing it) goes up. The generator's grid is coarse; the cue ball's stopping
 * place is not. At most `rounds` steps; each round costs up to 24 simulations. Yields between
 * them, so a caller can pause.
 */
export function* improveShotSteps(
  ctx: PlanContext,
  pos: Position,
  candidate: PotCandidate,
  worth: (c: PotCandidate) => number,
  rounds: number,
  maxSpeedMps: number,
): Generator<undefined, PotCandidate, undefined> {
  const { aiming } = candidate;
  if (!aiming) return candidate;
  const topSpeed = maxSpeedMps / (1 + SPEED_NODE_Z * ctx.level.speedError);
  let best = candidate;
  let bestWorth = worth(candidate);
  for (let round = 0; round < rounds; round++) {
    const { speedMps, tipOffset, aimAngleRad } = best.shot;
    const { side, vertical } = tipOffset;
    const cueing = cueingFor(ctx, pos, aimAngleRad);
    const steps: { speedMps: number; tip: ShotParams["tipOffset"] }[] = [
      { speedMps: speedMps * SPEED_STEP, tip: tipOffset },
      { speedMps: speedMps / SPEED_STEP, tip: tipOffset },
      { speedMps, tip: { side, vertical: vertical + VERTICAL_STEP } },
      { speedMps, tip: { side, vertical: vertical - VERTICAL_STEP } },
      { speedMps, tip: { side: side + SIDE_STEP, vertical } },
      { speedMps, tip: { side: side - SIDE_STEP, vertical } },
    ];
    let next: PotCandidate | undefined;
    for (const [i, step] of steps.entries()) {
      if (i % 2 === 0) yield;
      const { tip } = step;
      if (step.speedMps > topSpeed || tip.vertical < cueing.lowest) continue;
      if (tip.side * tip.side + tip.vertical * tip.vertical > MAX_TIP * MAX_TIP) continue;
      const c = playVariant(ctx, pos, {
        targetId: best.targetId,
        pocketId: best.pocketId,
        value: best.value,
        halfWindowRad: best.halfWindowRad,
        aiming,
        aimRad: aimAngleRad,
        speedMps: step.speedMps,
        tip,
        cueing,
      });
      if (!c) continue;
      const w = worth(c);
      if (w <= bestWorth) continue;
      next = c;
      bestWorth = w;
    }
    if (!next) break;
    best = next;
  }
  return best;
}

/** Half of the eight corners of the three errors: enough for their means and spreads. */
const ERROR_CORNERS = [
  [1, 1, 1],
  [1, -1, -1],
  [-1, 1, -1],
  [-1, -1, 1],
] as const;
/** With a fifth of the weight in the middle, corners this far out keep the spread right. */
const CORNER_Z = Math.sqrt(5 / 4);

/**
 * The same shot with the player's errors in speed, tip height and aim all at once: the planned
 * shot and four corners, a fifth of the weight each. The aim error is kept inside the window, as
 * these say where the balls end up when the pot is made.
 */
export function withErrors(ctx: PlanContext, pos: Position, c: PotCandidate): ShotOutcome[] {
  const planned = c.outcomes[0];
  if (!planned) return [];
  const { aimAngleRad, speedMps, tipOffset } = c.shot;
  const aim = Math.min(CORNER_Z * aimErrorOf(ctx, pos, c.shot), 0.6 * c.halfWindowRad);
  const highest = Math.sqrt(Math.max(0, MAX_TIP * MAX_TIP - tipOffset.side * tipOffset.side));
  const out: ShotOutcome[] = [{ ...planned, weight: 1 / 5 }];
  for (const [a, b, d] of ERROR_CORNERS) {
    const speed = speedMps * (1 + a * CORNER_Z * ctx.level.speedError);
    const v = tipOffset.vertical + b * CORNER_Z * ctx.level.tipError;
    const vertical = Math.max(-highest, Math.min(highest, v));
    const tip = { side: tipOffset.side, vertical };
    const r = playPot(ctx, pos, c.targetId, c.pocketId, aimAngleRad + d * aim, speed, tip);
    out.push({ weight: 1 / 5, speedMps: speed, ...r });
  }
  return out;
}

/**
 * Pot candidates for a position: for the best `maxPairs` pots, every variant of speed and tip
 * that drops at the planned speed, with its chance. Best chance-times-value first.
 */
export function potCandidates(
  ctx: PlanContext,
  pos: Position,
  options: ShotOptions = DEFAULT_SHOT_OPTIONS,
): PotCandidate[] {
  const it = potCandidateSteps(ctx, pos, options);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}

/** `potCandidates` in pieces: yields between them, so a caller can pause. */
export function* potCandidateSteps(
  ctx: PlanContext,
  pos: Position,
  options: ShotOptions = DEFAULT_SHOT_OPTIONS,
): Generator<undefined, PotCandidate[], undefined> {
  const out: PotCandidate[] = [];
  for (const pair of potPairs(ctx, pos).slice(0, options.maxPairs)) {
    yield;
    const least = leastSpeedMps(pair.estimate, ctx.cloth);
    const cueing = cueingFor(ctx, pos, aimAt(cueOf(pos), pair.estimate.ghost));
    // The fastest planned speed leaves room for the player hitting it harder by mistake.
    const topSpeed = options.maxSpeedMps / (1 + SPEED_NODE_Z * ctx.level.speedError);
    const [slow = 1.3, middle = 1.8, quick = 2.6] = options.speedFactors;
    const verticals = playableVerticals(BASE_VERTICALS, cueing.lowest);
    // The window is measured on a stun shot; if that scratches or misses, on follow, then draw,
    // then the same at a lower and a higher speed.
    let base: CentredPot | undefined;
    for (const factor of [middle, slow, quick]) {
      const speedMps = Math.min(topSpeed, least * factor);
      for (const vertical of verticals) {
        if (base) break;
        base = centrePot(ctx, pos, pair, speedMps, { side: 0, vertical });
        yield;
      }
    }
    if (!base) continue;
    // The direction the object ball leaves in at the middle of the base window.
    const wanted = base.slope * (base.centreRad - base.aimRad);
    const aiming: AimModel = { slope: base.slope, desired: base.desired, wantedRad: wanted };
    for (const [i, v] of variants(least, topSpeed, options, cueing.lowest).entries()) {
      if (i > 0 && i % 8 === 0) yield;
      const c = playVariant(ctx, pos, {
        targetId: pair.target.id,
        pocketId: pair.pocket.id,
        value: pair.value,
        halfWindowRad: base.halfWindowRad,
        aiming,
        aimRad: base.centreRad,
        speedMps: v.speedMps,
        tip: v.tip,
        cueing,
      });
      if (c) out.push(c);
    }
  }
  return out
    .map((c, i) => ({ c, i }))
    .sort((a, b) => b.c.chance * b.c.value - a.c.chance * a.c.value || a.i - b.i)
    .map(({ c }) => c);
}
