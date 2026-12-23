import { STANDARD_GRAVITY, cushionContactDistance } from "@baize/physics";
import type { CushionSegment, SimResult, Vec2 } from "@baize/physics";
import {
  MAX_WINDOW_RAD,
  bouncePoint,
  chanceInWindow,
  cutCos,
  ghostBall,
  laneHalfWidthM,
  pathClear,
} from "./geometry";
import type { PocketTarget } from "./geometry";
import { GEOMETRIC_WINDOW_SCALE } from "./position";
import { ballsLeftFor, ballsOn, potValue } from "./rules";
import {
  MIN_CUT_COS,
  SPEED_NODES,
  SPEED_NODE_Z,
  aimAt,
  aimErrorOf,
  cueOf,
  cueingFor,
  playPot,
  windowAround,
} from "./shots";
import type { PlanContext, PotCandidate, Position, ShotOutcome } from "./shots";
import type { PlanBall, PotVia, ShotParams } from "./types";

/**
 * Pots that are not direct (task 9.5): kicks (the cue ball off one cushion, then onto the
 * ball), banks (the ball off one cushion into the pocket) and combinations (the cue ball onto a
 * ball that is on, which pots another).
 *
 * Straight lines, with the cushion as a mirror, only say which shots are worth trying, rank them
 * and give a first aim. A cushion is no mirror (the rebound depends on speed and spin) and every
 * contact throws the ball a little, so the aim is then corrected with the simulator until the
 * ball drops, and the window of aims is measured there, for each way of playing the shot on its
 * own: the rebound changes with speed, so the ways do not share a window as direct pots do.
 */

/**
 * When these shots are looked for, and how many go to the simulator. The defaults come from
 * random layouts on four tables (2026-12-22):
 *
 * - `below`: where the best direct pot was less likely than 0.4, a kick, bank or combination beat
 *   it in 94 of 182 positions, adding 0.16 to the chance on average; above 0.4 in 35 of 298,
 *   adding 0.01. It is also where the search starts to suggest safeties.
 * - `maxPairs`: with no direct pot on, trying 12 pairs found nothing better than trying 4.
 * - `ways`: seven ways (three speeds, three tips) added under 0.02 on average to these four on
 *   every table but one (0.04).
 */
export interface IndirectOptions {
  /** Looked for when no direct pot of the position is at least this likely. */
  readonly below: number;
  /** Shots (kind, balls, pocket and cushion) that go to the simulator, best first. */
  readonly maxPairs: number;
  /** Shots less likely than this by the geometric estimate are not tried. */
  readonly minChance: number;
  /** The ways each is played: multiples of the least speed, and tip heights. */
  readonly ways: readonly { readonly speedFactor: number; readonly vertical: number }[];
  /** How many the search follows from a position, next to its direct pots. */
  readonly keep: number;
  /** No shot faster than this. */
  readonly maxSpeedMps: number;
}

export const DEFAULT_INDIRECT_OPTIONS: IndirectOptions = {
  below: 0.4,
  maxPairs: 4,
  minChance: 0.05,
  ways: [
    { speedFactor: 1.3, vertical: 0 },
    { speedFactor: 1.3, vertical: 0.3 },
    { speedFactor: 2, vertical: 0 },
    { speedFactor: 2, vertical: -0.3 },
  ],
  keep: 2,
  maxSpeedMps: 8,
};

/** A point one of the balls must pass through, and how to find its path in a simulated shot. */
interface Leg {
  readonly ballId: string;
  /** Where the path starts: when the ball leaves this other ball, or this rail. */
  readonly after: { readonly ballId: string } | { readonly railId: string };
  readonly through: Vec2;
}

/** A kick, bank or combination that is on in straight lines. */
export interface IndirectPair {
  readonly via: PotVia;
  /** The ball to pot. */
  readonly target: PlanBall;
  readonly pocket: PocketTarget;
  /** The cushion used (kicks and banks). */
  readonly railId?: string;
  /** Aim to start from. */
  readonly aimRad: number;
  /** Half-width of the straight-line aim window, radians. */
  readonly halfWindowRad: number;
  /** Chance for the player's level in that window, widened by `GEOMETRIC_WINDOW_SCALE`. */
  readonly geometricChance: number;
  readonly value: number;
  /** Least cue ball speed that gets the ball to the pocket with a little pace left. */
  readonly leastSpeedMps: number;
  /** What the aim is corrected on, in turn. */
  readonly legs: readonly Leg[];
}

function distance(a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return Math.sqrt(dx * dx + dy * dy);
}

/** Pace left at the pocket, m/s: as for direct pots (`leastSpeedMps`). */
const ARRIVAL_MPS = 0.25;
/** A ball that starts sliding rolls on at 5/7 of its speed. */
const SLIDE_LOSS = 1.4;
/** Share of the striking ball's speed along the line of centres that the struck ball takes. */
const TRANSFER = 0.975;

/**
 * Every kick, bank and combination that is on in straight lines, with one cushion or two object
 * balls: lines clear, cuts of at most 80 degrees, a lane the ball fits, and a potted ball that
 * scores in this game state. Best first (geometric chance times value), ties in a fixed order.
 */
export function indirectPairs(ctx: PlanContext, pos: Position): IndirectPair[] {
  const cue = cueOf(pos);
  const on = ballsOn(pos.balls, pos.cueBallId, pos.state);
  const left = ballsLeftFor(pos.balls, pos.cueBallId, pos.state);
  const { rails } = ctx;
  const noseM = ctx.table.cushion.noseHeightM;
  const slowing = 2 * ctx.cloth.rollingResistance * STANDARD_GRAVITY;
  /** Speed at the start of a rolling path that ends with `speed`. */
  const before = (speed: number, pathM: number) => Math.sqrt(speed * speed + slowing * pathM);
  /** Speed into a cushion that rolls on with `speed` afterwards. */
  const intoRail = (speed: number) => (SLIDE_LOSS * speed) / ctx.table.cushion.restitution;
  /** Speed into a contact that sends the other ball rolling with `speed`. */
  const intoBall = (speed: number, cut: number) =>
    (SLIDE_LOSS * speed) / (TRANSFER * Math.max(0.2, cut));

  const out: IndirectPair[] = [];
  const add = (
    p: Omit<IndirectPair, "geometricChance" | "value" | "aimRad" | "leastSpeedMps">,
    aimPoint: Vec2,
    speedAtStart: number,
  ): void => {
    const w = p.halfWindowRad * GEOMETRIC_WINDOW_SCALE;
    if (w <= 0) return;
    const cueing = cueingFor(ctx, pos, aimAt(cue, aimPoint));
    if (cueing.lowest === undefined) return;
    const vertical = Math.max(0, cueing.lowest);
    out.push({
      ...p,
      aimRad: aimAt(cue, aimPoint),
      geometricChance: chanceInWindow(w, w, ctx.level.aimErrorRad * cueing.growth(vertical)),
      value: potValue(p.target.kind, pos.state, left),
      leastSpeedMps: 1.2 * speedAtStart,
    });
  };
  const clear = (ball: PlanBall, from: Vec2, to: Vec2, ignore: readonly string[]) =>
    pathClear(from, to, ball.radiusM, pos.balls, ignore);

  const kick = (target: PlanBall, pocket: PocketTarget, rail: CushionSegment): void => {
    const s = cue.radiusM + target.radiusM;
    const ghost = ghostBall(target, pocket.aim, s);
    const bounce = bouncePoint(cue, ghost, rail, cushionContactDistance(cue.radiusM, noseM));
    if (!bounce) return;
    const cut = cutCos(bounce, ghost, target, pocket.aim);
    if (cut < MIN_CUT_COS) return;
    const travel = { x: pocket.aim.x - target.x, y: pocket.aim.y - target.y };
    const lane = laneHalfWidthM(pocket, travel, target.radiusM);
    if (lane <= 0) return;
    const ids = [cue.id, target.id];
    // On its way to the cushion the cue ball must miss the target too.
    if (!clear(cue, cue, bounce, [cue.id])) return;
    if (!clear(cue, bounce, ghost, ids) || !clear(target, target, pocket.aim, ids)) return;
    const toRail = distance(cue, bounce);
    const toBall = distance(bounce, ghost);
    const toPocket = distance(target, pocket.aim);
    const speedAtBall = intoBall(before(ARRIVAL_MPS, toPocket), cut);
    add(
      {
        via: { kind: "kick" },
        target,
        pocket,
        railId: rail.id,
        halfWindowRad: Math.min(MAX_WINDOW_RAD, ((lane / toPocket) * s * cut) / (toRail + toBall)),
        legs: [
          { ballId: cue.id, after: { railId: rail.id }, through: ghost },
          { ballId: target.id, after: { ballId: cue.id }, through: pocket.aim },
        ],
      },
      bounce,
      before(intoRail(before(speedAtBall, toBall)), toRail),
    );
  };

  const bank = (target: PlanBall, pocket: PocketTarget, rail: CushionSegment): void => {
    const contactM = cushionContactDistance(target.radiusM, noseM);
    const bounce = bouncePoint(target, pocket.aim, rail, contactM);
    if (!bounce) return;
    const s = cue.radiusM + target.radiusM;
    const ghost = ghostBall(target, bounce, s);
    const cut = cutCos(cue, ghost, target, bounce);
    if (cut < MIN_CUT_COS) return;
    const travel = { x: pocket.aim.x - bounce.x, y: pocket.aim.y - bounce.y };
    const lane = laneHalfWidthM(pocket, travel, target.radiusM);
    if (lane <= 0) return;
    const ids = [cue.id, target.id];
    if (!clear(cue, cue, ghost, ids) || !clear(target, target, bounce, ids)) return;
    if (!clear(target, bounce, pocket.aim, ids)) return;
    const toBall = distance(cue, ghost);
    const toRail = distance(target, bounce);
    const toPocket = distance(bounce, pocket.aim);
    const speedAtRail = intoRail(before(ARRIVAL_MPS, toPocket));
    add(
      {
        via: { kind: "bank" },
        target,
        pocket,
        railId: rail.id,
        halfWindowRad: Math.min(
          MAX_WINDOW_RAD,
          ((lane / (toRail + toPocket)) * s * cut) / Math.max(toBall, 1e-9),
        ),
        legs: [{ ballId: target.id, after: { railId: rail.id }, through: pocket.aim }],
      },
      ghost,
      before(intoBall(before(speedAtRail, toRail), cut), toBall),
    );
  };

  const combination = (first: PlanBall, target: PlanBall, pocket: PocketTarget): void => {
    const s1 = cue.radiusM + first.radiusM;
    const s2 = first.radiusM + target.radiusM;
    const travel = { x: pocket.aim.x - target.x, y: pocket.aim.y - target.y };
    const lane = laneHalfWidthM(pocket, travel, target.radiusM);
    if (lane <= 0) return;
    const toPocket = distance(target, pocket.aim);
    const turn = lane / toPocket;
    const apart = distance(first, target);
    // How far off the pocket line the two balls stand (the sine of the angle).
    const off =
      Math.abs((target.x - first.x) * travel.y - (target.y - first.y) * travel.x) /
      (apart * toPocket);
    // Two balls already lined up with the pocket: the first is sent along their line of centres.
    // A plant (touching or nearly) has to be played so: the point behind the target is then
    // next to the first ball, in no useful direction.
    const linedUp =
      off <= turn / 2 && (target.x - first.x) * travel.x + (target.y - first.y) * travel.y > 0;
    const beyond = { x: 2 * target.x - first.x, y: 2 * target.y - first.y };
    const through = ghostBall(target, linedUp ? beyond : pocket.aim, s2);
    const cut2 = linedUp ? 1 : cutCos(first, through, target, pocket.aim);
    if (cut2 < MIN_CUT_COS) return;
    const towards = linedUp ? target : through;
    const ghost = ghostBall(first, towards, s1);
    const cut1 = cutCos(cue, ghost, first, towards);
    if (cut1 < MIN_CUT_COS) return;
    const ids = [cue.id, first.id, target.id];
    if (!clear(cue, cue, ghost, [cue.id, first.id])) return;
    if (!clear(first, first, through, ids) || !clear(target, target, pocket.aim, ids)) return;
    const toFirst = distance(cue, ghost);
    const toTarget = distance(first, through);
    const firstTurn = Math.min(
      MAX_WINDOW_RAD,
      ((linedUp ? turn - off : turn) * s2 * cut2) / Math.max(toTarget, 1e-9),
    );
    const speedAtTarget = intoBall(before(ARRIVAL_MPS, toPocket), cut2);
    add(
      {
        via: { kind: "combination", firstBallId: first.id },
        target,
        pocket,
        halfWindowRad: Math.min(MAX_WINDOW_RAD, (firstTurn * s1 * cut1) / Math.max(toFirst, 1e-9)),
        legs: [
          { ballId: first.id, after: { ballId: cue.id }, through },
          { ballId: target.id, after: { ballId: first.id }, through: pocket.aim },
        ],
      },
      ghost,
      before(intoBall(before(speedAtTarget, toTarget), cut1), toFirst),
    );
  };

  for (const target of on) {
    for (const pocket of ctx.pockets) {
      for (const rail of rails) {
        kick(target, pocket, rail);
        bank(target, pocket, rail);
      }
    }
  }
  // Which balls may be potted off a ball that is on. The rules judge every shot as played too;
  // this leaves out what could never be legal or worth something: after a red the colour potted
  // must be the one hit, in snooker and eight-ball the potted ball must be on itself (red onto
  // red, own group onto own group), and in the other pool games any ball may drop.
  const { state } = pos;
  if (state.game !== "snooker" || state.phase !== "colour") {
    const targets =
      state.game === "snooker" || state.game === "eight-ball"
        ? on
        : pos.balls.filter((b) => b.id !== cue.id && potValue(b.kind, state, left) > 0);
    for (const first of on) {
      for (const target of targets) {
        if (target.id === first.id) continue;
        for (const pocket of ctx.pockets) combination(first, target, pocket);
      }
    }
  }
  return out
    .map((p, i) => ({ p, i }))
    .sort((a, b) => b.p.geometricChance * b.p.value - a.p.geometricChance * a.p.value || a.i - b.i)
    .map(({ p }) => p);
}

type Event = SimResult["events"][number];

function touches(e: Event, a: string, b: string): boolean {
  return (
    e.type === "ball-ball" &&
    ((e.ballId === a && e.otherBallId === b) || (e.ballId === b && e.otherBallId === a))
  );
}

/** Whether the event changes this ball's course: a contact with a ball or a cushion, or a drop. */
function turns(e: Event, ballId: string): boolean {
  if (e.type === "ball-ball") return e.ballId === ballId || e.otherBallId === ballId;
  return (e.type === "ball-cushion" || e.type === "pocket") && e.ballId === ballId;
}

/**
 * How far to the side of the leg's point the ball passes, metres (signed), from the line it is on
 * when its path ends: at the next contact, or where it stops. Undefined when the shot did not go
 * that way (another ball or cushion came first).
 */
function missOf(result: SimResult, leg: Leg, cueId: string): number | undefined {
  const { after } = leg;
  const start = result.events.findIndex((e) => {
    if ("railId" in after) return e.type === "ball-cushion" && e.ballId === leg.ballId;
    // The first contact of the ball that does the hitting: the cue ball, or the ball it hit.
    return e.type === "ball-ball" && turns(e, after.ballId === cueId ? cueId : leg.ballId);
  });
  const from = result.events[start];
  if (!from) return undefined;
  if ("railId" in after) {
    if (from.type !== "ball-cushion" || from.cushionId !== after.railId) return undefined;
    // A kick reaches the cushion before any ball.
    if (leg.ballId === cueId && result.events.slice(0, start).some((e) => e.type === "ball-ball"))
      return undefined;
  } else if (!touches(from, after.ballId, leg.ballId)) return undefined;
  const end = result.events.find((e) => e.t > from.t + 1e-9 && turns(e, leg.ballId));
  const endT = end?.t ?? result.durationS;
  const track = result.tracks.find((t) => t.id === leg.ballId);
  let miss: number | undefined;
  for (const seg of track?.segments ?? []) {
    if (seg.t0 < from.t - 1e-9) continue;
    if (seg.t0 >= endT) break;
    const speed0 = Math.sqrt(seg.v0.x * seg.v0.x + seg.v0.y * seg.v0.y);
    if (speed0 < 1e-6) continue;
    // The direction at the end of the segment; a ball that stops there keeps its direction.
    const tau = Math.min(seg.duration, endT - seg.t0);
    let v: Vec2 = { x: seg.v0.x + seg.a.x * tau, y: seg.v0.y + seg.a.y * tau };
    let speed = Math.sqrt(v.x * v.x + v.y * v.y);
    if (speed < 1e-3 * speed0) {
      v = seg.v0;
      speed = speed0;
    }
    const x = seg.r0.x + seg.v0.x * tau + (seg.a.x * tau * tau) / 2;
    const y = seg.r0.y + seg.v0.y * tau + (seg.a.y * tau * tau) / 2;
    miss = ((y - leg.through.y) * v.x - (x - leg.through.x) * v.y) / speed;
  }
  return miss;
}

/**
 * Whether a shot that potted the ball did it the way the pair says, not by a fluke. The potted
 * ball of a kick or a combination may still brush a cushion on its way: a ball close to a rail
 * often does.
 */
function playedAs(result: SimResult, pair: IndirectPair, cueId: string): boolean {
  const { via, target } = pair;
  const events = result.events;
  const hit = events.findIndex((e) => e.type === "ball-ball" && turns(e, target.id));
  const drop = events.findIndex((e) => e.type === "pocket" && e.ballId === target.id);
  const contact = events[hit];
  if (!contact || drop < hit) return false;
  const cushions = (ballId: string, from: number, to: number) =>
    events
      .slice(from, to)
      .flatMap((e) => (e.type === "ball-cushion" && e.ballId === ballId ? [e.cushionId] : []));
  if (via.kind === "combination") {
    const first = events.find((e) => e.type === "ball-ball" && turns(e, cueId));
    return (
      // The cue ball's own first contact: not a third ball that started it all.
      first !== undefined &&
      touches(first, cueId, via.firstBallId) &&
      touches(contact, via.firstBallId, target.id) &&
      cushions(cueId, 0, hit).length === 0 &&
      cushions(via.firstBallId, 0, hit).length === 0
    );
  }
  if (!touches(contact, cueId, target.id)) return false;
  const cueCushions = cushions(cueId, 0, hit);
  if (via.kind === "kick") return cueCushions.length === 1 && cueCushions[0] === pair.railId;
  // The jaws may still guide the ball in.
  const rails = cushions(target.id, hit, drop).filter((id) => id.startsWith("rail-"));
  return cueCushions.length === 0 && rails.length === 1 && rails[0] === pair.railId;
}

/** First step of a correction, at most; a finer shot starts with its own window. */
const PROBE_RAD = 5e-4;
/** Largest single correction: beyond this the straight-line picture of the correction is off. */
const MAX_STEP_RAD = 0.08;
/** Corrections per leg. */
const MAX_CORRECTIONS = 5;
/** A ball that passes this close to the point and still does not drop will not drop. */
const ON_LINE_M = 2e-4;
/** An early leg need only bring the balls together, near enough to correct the next one. */
const NEAR_LINE_M = 5e-3;

/**
 * The aim at which the ball drops, started from `aimRad` and corrected leg by leg with secant
 * steps on how far the ball passes from the leg's point. Undefined when no such aim is found.
 */
function solveAim(
  ctx: PlanContext,
  pos: Position,
  pair: IndirectPair,
  aimRad: number,
  playAt: (aimRad: number) => ReturnType<typeof playPot>,
): number | undefined {
  const drops = (r: ReturnType<typeof playPot>) =>
    r.success && playedAs(r.result, pair, pos.cueBallId);
  let aim = aimRad;
  let shot = playAt(aim);
  for (let k = 0; k < pair.legs.length; k++) {
    const leg = pair.legs[k] as Leg;
    const near = k === pair.legs.length - 1 ? ON_LINE_M : NEAR_LINE_M;
    if (drops(shot)) return aim;
    let miss = missOf(shot.result, leg, pos.cueBallId);
    if (miss === undefined) return undefined;
    let step = Math.min(PROBE_RAD, pair.halfWindowRad);
    for (let i = 0; i <= MAX_CORRECTIONS && Math.abs(miss) > near; i++) {
      const next = playAt(aim + step);
      if (drops(next)) return aim + step;
      const after = missOf(next.result, leg, pos.cueBallId);
      if (after === undefined || after === miss) return undefined;
      const slope: number = (after - miss) / step;
      aim += step;
      shot = next;
      miss = after;
      step = Math.max(-MAX_STEP_RAD, Math.min(MAX_STEP_RAD, -miss / slope));
    }
  }
  return drops(shot) ? aim : undefined;
}

/** The pairs worth simulating next to the direct pots found for the position. */
function wanted(
  pairs: readonly IndirectPair[],
  direct: readonly PotCandidate[],
  options: IndirectOptions,
): IndirectPair[] {
  let likeliest = 0;
  let bestWorth = 0;
  let bestValue = 0;
  for (const c of direct) {
    likeliest = Math.max(likeliest, c.chance);
    bestWorth = Math.max(bestWorth, c.chance * c.value);
    bestValue = Math.max(bestValue, c.value);
  }
  return pairs.filter(
    (p) =>
      p.geometricChance >= options.minChance &&
      (likeliest < options.below ||
        (p.value > bestValue && p.geometricChance * p.value > bestWorth)),
  );
}

/** Every way of playing one pair that drops, with its chance measured on its own window. */
export function candidatesFor(
  ctx: PlanContext,
  pos: Position,
  pair: IndirectPair,
  options: IndirectOptions = DEFAULT_INDIRECT_OPTIONS,
): PotCandidate[] {
  const out: PotCandidate[] = [];
  const topSpeed = options.maxSpeedMps / (1 + SPEED_NODE_Z * ctx.level.speedError);
  let start = pair.aimRad;
  const tried: { speedMps: number; vertical: number }[] = [];
  const { lowest } = cueingFor(ctx, pos, pair.aimRad);
  if (lowest === undefined) return [];
  for (const { speedFactor, vertical } of options.ways) {
    const way = { speedFactor, vertical: Math.max(lowest, vertical) };
    const speedMps = Math.min(topSpeed, way.speedFactor * pair.leastSpeedMps);
    // Held to the top speed, two ways can be one and the same.
    if (tried.some((w) => w.speedMps === speedMps && w.vertical === way.vertical)) continue;
    tried.push({ speedMps, vertical: way.vertical });
    const tipOffset: ShotParams["tipOffset"] = { side: 0, vertical: way.vertical };
    const playAt = (aimRad: number, speed = speedMps) =>
      playPot(ctx, pos, pair.target.id, pair.pocket.id, aimRad, speed, tipOffset);
    const drops = solveAim(ctx, pos, pair, start, playAt);
    if (drops === undefined) continue;
    const w = windowAround((a) => playAt(a).success, drops, Math.max(2e-4, pair.halfWindowRad / 2));
    // Aimed at the middle of its window, then played at the speeds the player may hit.
    const aimAngleRad = drops + (w.high - w.low) / 2;
    const halfWindowRad = (w.low + w.high) / 2;
    start = aimAngleRad;
    const outcomes: ShotOutcome[] = SPEED_NODES.map((node) => {
      const speed = speedMps * (1 + node.z * ctx.level.speedError);
      return { weight: node.weight, speedMps: speed, ...playAt(aimAngleRad, speed) };
    });
    // Planned speed first.
    outcomes.sort((a, b) => b.weight - a.weight || a.speedMps - b.speedMps);
    const planned = outcomes[0];
    if (!planned?.success || !playedAs(planned.result, pair, pos.cueBallId)) continue;
    let speedShare = 0;
    for (const o of outcomes) if (o.success) speedShare += o.weight;
    const shot: ShotParams = { aimAngleRad, speedMps, tipOffset };
    const aimError = aimErrorOf(ctx, pos, shot);
    out.push({
      targetId: pair.target.id,
      via: pair.via,
      pocketId: pair.pocket.id,
      shot,
      chance: chanceInWindow(halfWindowRad, halfWindowRad, aimError) * speedShare,
      value: pair.value,
      halfWindowRad,
      outcomes,
    });
  }
  return out;
}

/**
 * Kick, bank and combination candidates for a position, next to the direct ones found for it
 * (`direct`): only when the best direct pot is unlikely, or for a ball worth more than any
 * direct pot (the 9 off the ball on). Best chance-times-value first. Yields before each pair,
 * like `potCandidateSteps`.
 */
export function* indirectCandidateSteps(
  ctx: PlanContext,
  pos: Position,
  direct: readonly PotCandidate[],
  options: IndirectOptions = DEFAULT_INDIRECT_OPTIONS,
): Generator<undefined, PotCandidate[], undefined> {
  if (options.maxPairs <= 0) return [];
  const out: PotCandidate[] = [];
  for (const pair of wanted(indirectPairs(ctx, pos), direct, options).slice(0, options.maxPairs)) {
    yield;
    out.push(...candidatesFor(ctx, pos, pair, options));
  }
  return out
    .map((c, i) => ({ c, i }))
    .sort((a, b) => b.c.chance * b.c.value - a.c.chance * a.c.value || a.i - b.i)
    .map(({ c }) => c);
}

/** `indirectCandidateSteps` in one go. */
export function indirectCandidates(
  ctx: PlanContext,
  pos: Position,
  direct: readonly PotCandidate[],
  options: IndirectOptions = DEFAULT_INDIRECT_OPTIONS,
): PotCandidate[] {
  const it = indirectCandidateSteps(ctx, pos, direct, options);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}
