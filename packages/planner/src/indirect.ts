import { STANDARD_GRAVITY, cushionContactDistance } from "@baize/physics";
import type { CushionSegment, SimResult, Vec2 } from "@baize/physics";
import {
  MAX_WINDOW_RAD,
  bouncePoints,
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
 * Pots that are not direct (tasks 9.5 and 10.5): kicks (the cue ball off one or two cushions, then
 * onto the ball), banks (the ball off one or two cushions into the pocket), combinations (the cue
 * ball onto a ball that is on, which pots another, itself or through a third) and caroms (the cue
 * ball off a ball that is on, onto the ball it pots).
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
  /** Where the path starts: when the ball leaves this other ball, or the last of these rails. */
  readonly after: { readonly ballId: string } | { readonly railIds: readonly string[] };
  readonly through: Vec2;
}

/** A shot of one of these kinds that is on in straight lines. */
export interface IndirectPair {
  readonly via: PotVia;
  /** The ball to pot. */
  readonly target: PlanBall;
  readonly pocket: PocketTarget;
  /** The cushions used, in turn (kicks and banks). */
  readonly railIds?: readonly string[];
  /** Aim to start from. */
  readonly aimRad: number;
  /** Half-width of the straight-line aim window, radians. */
  readonly halfWindowRad: number;
  /**
   * Chance for the player's level in that window, widened by `GEOMETRIC_WINDOW_SCALE`, times what
   * shots of the kind keep of it in the simulator.
   */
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

/**
 * What the simulator made of each kind, as a share of its chance in straight lines: on 200 random
 * layouts on five tables (2026-12-24, 15 to 550 shots a kind). Long ways round lose most, and the
 * cue ball off a ball that hangs over a pocket does better than its line says.
 */
const SHARE_OF_LINES = {
  kick: [1, 0.65],
  bank: [0.6, 0.3],
  combination: [0.65, 0.25],
  carom: [1.3, 1.3],
} as const;

function shareOfLines(via: PotVia): number {
  const longer = "cushions" in via ? via.cushions === 2 : "secondBallId" in via;
  return SHARE_OF_LINES[via.kind][longer ? 1 : 0];
}

/** Pace left at the pocket, m/s: as for direct pots (`leastSpeedMps`). */
const ARRIVAL_MPS = 0.25;
/** A ball that starts sliding rolls on at 5/7 of its speed. */
const SLIDE_LOSS = 1.4;
/** A cue ball that keeps less than this share of its speed after a contact goes nowhere. */
const LEAST_LEFT = 0.2;
/** Share of the striking ball's speed along the line of centres that the struck ball takes. */
const TRANSFER = 0.975;

/**
 * The part of a combination from one of its balls on: where the ball has to go, how far off that
 * line it may start, and how fast it has to leave.
 */
interface Link {
  readonly ball: PlanBall;
  readonly towards: Vec2;
  /** Half-width of the directions that still work, radians. */
  readonly turn: number;
  readonly speedMps: number;
  /** The points the balls from this one on go through. */
  readonly through: readonly Vec2[];
  /** The balls from this one on. */
  readonly balls: readonly PlanBall[];
}

/**
 * Every kick, bank, combination and carom that is on in straight lines, with one or two cushions
 * or up to three object balls: lines clear, cuts of at most 80 degrees, a lane the ball fits, and
 * a potted ball that scores in this game state. Best first (geometric chance times value), ties
 * in a fixed order.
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
    out.push({
      ...p,
      aimRad: aimAt(cue, aimPoint),
      geometricChance: Math.min(
        1,
        shareOfLines(p.via) * chanceInWindow(w, w, ctx.level.aimErrorRad * cueing.growth(0)),
      ),
      value: potValue(p.target.kind, pos.state, left),
      leastSpeedMps: 1.2 * speedAtStart,
    });
  };
  const clear = (ball: PlanBall, from: Vec2, to: Vec2, ignore: readonly string[]) =>
    pathClear(from, to, ball.radiusM, pos.balls, ignore);

  /** Whether a ball can go from point to point along this path. */
  const open = (ball: PlanBall, path: readonly Vec2[], ignore: readonly string[]) =>
    path.every((p, i) => i === 0 || clear(ball, path[i - 1] as Vec2, p, ignore));
  const lengths = (path: readonly Vec2[]) =>
    path.slice(1).map((p, i) => distance(path[i] as Vec2, p));
  /** Speed at the start of a path off cushions that ends with `speed`, given its lengths. */
  const beforeRails = (speed: number, parts: readonly number[]) => {
    let v = speed;
    for (let i = parts.length - 1; i >= 0; i--) {
      v = before(v, parts[i] as number);
      if (i > 0) v = intoRail(v);
    }
    return v;
  };
  const total = (parts: readonly number[]) => parts.reduce((sum, p) => sum + p, 0);

  const kick = (target: PlanBall, pocket: PocketTarget, via: readonly CushionSegment[]): void => {
    const s = cue.radiusM + target.radiusM;
    const ghost = ghostBall(target, pocket.aim, s);
    const bounces = bouncePoints(cue, ghost, via, cushionContactDistance(cue.radiusM, noseM));
    const last = bounces?.at(-1);
    if (!bounces?.[0] || !last) return;
    const cut = cutCos(last, ghost, target, pocket.aim);
    if (cut < MIN_CUT_COS) return;
    const travel = { x: pocket.aim.x - target.x, y: pocket.aim.y - target.y };
    const lane = laneHalfWidthM(pocket, travel, target.radiusM);
    if (lane <= 0) return;
    const ids = [cue.id, target.id];
    // On its way to the cushions the cue ball must miss the target too.
    if (!open(cue, [cue, ...bounces], [cue.id])) return;
    if (!clear(cue, last, ghost, ids) || !clear(target, target, pocket.aim, ids)) return;
    const parts = lengths([cue, ...bounces, ghost]);
    const toPocket = distance(target, pocket.aim);
    const speedAtBall = intoBall(before(ARRIVAL_MPS, toPocket), cut);
    const railIds = via.map((r) => r.id);
    add(
      {
        via: { kind: "kick", cushions: via.length === 2 ? 2 : 1 },
        target,
        pocket,
        railIds,
        halfWindowRad: Math.min(MAX_WINDOW_RAD, ((lane / toPocket) * s * cut) / total(parts)),
        legs: [
          { ballId: cue.id, after: { railIds }, through: ghost },
          { ballId: target.id, after: { ballId: cue.id }, through: pocket.aim },
        ],
      },
      bounces[0],
      beforeRails(speedAtBall, parts),
    );
  };

  const bank = (target: PlanBall, pocket: PocketTarget, via: readonly CushionSegment[]): void => {
    const contactM = cushionContactDistance(target.radiusM, noseM);
    const bounces = bouncePoints(target, pocket.aim, via, contactM);
    const [bounce] = bounces ?? [];
    const last = bounces?.at(-1);
    if (!bounces || !bounce || !last) return;
    const s = cue.radiusM + target.radiusM;
    const ghost = ghostBall(target, bounce, s);
    const cut = cutCos(cue, ghost, target, bounce);
    if (cut < MIN_CUT_COS) return;
    const travel = { x: pocket.aim.x - last.x, y: pocket.aim.y - last.y };
    const lane = laneHalfWidthM(pocket, travel, target.radiusM);
    if (lane <= 0) return;
    const ids = [cue.id, target.id];
    if (!clear(cue, cue, ghost, ids)) return;
    const path = [target, ...bounces, pocket.aim];
    if (!open(target, path, ids)) return;
    const toBall = distance(cue, ghost);
    const parts = lengths(path);
    const railIds = via.map((r) => r.id);
    add(
      {
        via: { kind: "bank", cushions: via.length === 2 ? 2 : 1 },
        target,
        pocket,
        railIds,
        halfWindowRad: Math.min(
          MAX_WINDOW_RAD,
          ((lane / total(parts)) * s * cut) / Math.max(toBall, 1e-9),
        ),
        legs: [{ ballId: target.id, after: { railIds }, through: pocket.aim }],
      },
      ghost,
      before(intoBall(beforeRails(ARRIVAL_MPS, parts), cut), toBall),
    );
  };

  /** The last link of a combination: the ball to pot, on its way to the pocket. */
  const lastLink = (target: PlanBall, pocket: PocketTarget): Link | undefined => {
    const travel = { x: pocket.aim.x - target.x, y: pocket.aim.y - target.y };
    const lane = laneHalfWidthM(pocket, travel, target.radiusM);
    if (lane <= 0) return undefined;
    const toPocket = distance(target, pocket.aim);
    return {
      ball: target,
      towards: pocket.aim,
      turn: lane / toPocket,
      speedMps: before(ARRIVAL_MPS, toPocket),
      through: [pocket.aim],
      balls: [target],
    };
  };

  /** A combination with one more ball in front, which has to send the next one its way. */
  const inFront = (first: PlanBall, next: Link): Link | undefined => {
    const target = next.ball;
    const s = first.radiusM + target.radiusM;
    const travel = { x: next.towards.x - target.x, y: next.towards.y - target.y };
    const apart = distance(first, target);
    // How far off the next ball's line the two balls stand (the sine of the angle).
    const off =
      Math.abs((target.x - first.x) * travel.y - (target.y - first.y) * travel.x) /
      (apart * distance(target, next.towards));
    // Two balls already lined up: the first is sent along their line of centres. A plant
    // (touching or nearly) has to be played so: the point behind the target is then next to the
    // first ball, in no useful direction.
    const linedUp =
      off <= next.turn / 2 && (target.x - first.x) * travel.x + (target.y - first.y) * travel.y > 0;
    const beyond = { x: 2 * target.x - first.x, y: 2 * target.y - first.y };
    const through = ghostBall(target, linedUp ? beyond : next.towards, s);
    const cut = linedUp ? 1 : cutCos(first, through, target, next.towards);
    if (cut < MIN_CUT_COS) return undefined;
    const reach = distance(first, through);
    return {
      ball: first,
      towards: linedUp ? target : through,
      turn: Math.min(
        MAX_WINDOW_RAD,
        ((linedUp ? next.turn - off : next.turn) * s * cut) / Math.max(reach, 1e-9),
      ),
      speedMps: before(intoBall(next.speedMps, cut), reach),
      through: [through, ...next.through],
      balls: [first, ...next.balls],
    };
  };

  const combination = (chain: Link, pocket: PocketTarget): void => {
    const first = chain.ball;
    const target = chain.balls.at(-1);
    if (!target) return;
    const s = cue.radiusM + first.radiusM;
    const ghost = ghostBall(first, chain.towards, s);
    const cut = cutCos(cue, ghost, first, chain.towards);
    if (cut < MIN_CUT_COS) return;
    const ids = [cue.id, ...chain.balls.map((b) => b.id)];
    if (!clear(cue, cue, ghost, [cue.id, first.id])) return;
    if (!chain.balls.every((b, i) => clear(b, b, chain.through[i] as Vec2, ids))) return;
    const toFirst = distance(cue, ghost);
    const [, second] = chain.balls;
    add(
      {
        via: {
          kind: "combination",
          firstBallId: first.id,
          ...(second && second !== target ? { secondBallId: second.id } : {}),
        },
        target,
        pocket,
        halfWindowRad: Math.min(MAX_WINDOW_RAD, (chain.turn * s * cut) / Math.max(toFirst, 1e-9)),
        legs: chain.balls.map((b, i) => ({
          ballId: b.id,
          after: { ballId: chain.balls[i - 1]?.id ?? cue.id },
          through: chain.through[i] as Vec2,
        })),
      },
      ghost,
      before(intoBall(chain.speedMps, cut), toFirst),
    );
  };

  /**
   * The cue ball off the first ball onto the target. A cue ball without spin leaves at a right
   * angle to the line of centres; the simulator corrects for the roll it has by then.
   */
  const carom = (first: PlanBall, target: PlanBall, pocket: PocketTarget): void => {
    const s1 = cue.radiusM + first.radiusM;
    const s2 = cue.radiusM + target.radiusM;
    const onto = ghostBall(target, pocket.aim, s2);
    const d = distance(first, onto);
    if (d <= s1) return;
    const travel = { x: pocket.aim.x - target.x, y: pocket.aim.y - target.y };
    const lane = laneHalfWidthM(pocket, travel, target.radiusM);
    if (lane <= 0) return;
    // The two points around the first ball from which the way on is square to the contact.
    const u = { x: (onto.x - first.x) / d, y: (onto.y - first.y) / d };
    const c = s1 / d;
    const h = Math.sqrt(1 - c * c);
    for (const side of [1, -1]) {
      const ghost = {
        x: first.x + s1 * (c * u.x - side * h * u.y),
        y: first.y + s1 * (c * u.y + side * h * u.x),
      };
      const toFirst = distance(cue, ghost);
      const reach = distance(ghost, onto);
      if (toFirst < 1e-9 || reach < 1e-9) continue;
      const cut1 = cutCos(cue, ghost, first, {
        x: 2 * first.x - ghost.x,
        y: 2 * first.y - ghost.y,
      });
      // What is left of the cue ball's speed, and that it goes on rather than back.
      const on =
        ((ghost.x - cue.x) * (onto.x - ghost.x) + (ghost.y - cue.y) * (onto.y - ghost.y)) /
        (toFirst * reach);
      if (cut1 < MIN_CUT_COS || on < LEAST_LEFT) continue;
      const cut2 = cutCos(ghost, onto, target, pocket.aim);
      if (cut2 < MIN_CUT_COS) continue;
      if (!clear(cue, cue, ghost, [cue.id, first.id])) continue;
      if (!clear(cue, ghost, onto, [cue.id, first.id, target.id])) continue;
      if (!clear(target, target, pocket.aim, [cue.id, target.id])) continue;
      const toPocket = distance(target, pocket.aim);
      const turn = Math.min(MAX_WINDOW_RAD, ((lane / toPocket) * s2 * cut2) / reach);
      const speedAtTarget = intoBall(before(ARRIVAL_MPS, toPocket), cut2);
      add(
        {
          via: { kind: "carom", firstBallId: first.id },
          target,
          pocket,
          halfWindowRad: Math.min(MAX_WINDOW_RAD, (turn * s1 * cut1) / toFirst),
          legs: [
            { ballId: cue.id, after: { ballId: first.id }, through: onto },
            { ballId: target.id, after: { ballId: cue.id }, through: pocket.aim },
          ],
        },
        ghost,
        before((SLIDE_LOSS * before(speedAtTarget, reach)) / on, toFirst),
      );
    }
  };

  // One cushion, or two that face different ways.
  const routes = rails.flatMap((a) => [
    [a],
    ...rails
      .filter((b) => Math.abs(a.normal.x - b.normal.x) + Math.abs(a.normal.y - b.normal.y) > 1e-6)
      .map((b) => [a, b]),
  ]);
  for (const target of on) {
    for (const pocket of ctx.pockets) {
      for (const route of routes) {
        kick(target, pocket, route);
        bank(target, pocket, route);
      }
    }
  }
  // Which balls may be potted off a ball that is on. The rules judge every shot as played too;
  // this leaves out what could never be legal or worth something: after a red the colour potted
  // must be the one hit, in snooker and eight-ball the potted ball must be on itself (red onto
  // red, own group onto own group), and in the other pool games any ball may drop. A ball
  // between the two may be any: it only has to stay up.
  const { state } = pos;
  if (state.game !== "snooker" || state.phase !== "colour") {
    const objects = pos.balls.filter((b) => b.id !== cue.id);
    const targets =
      state.game === "snooker" || state.game === "eight-ball"
        ? on
        : objects.filter((b) => potValue(b.kind, state, left) > 0);
    for (const target of targets) {
      for (const pocket of ctx.pockets) {
        const end = lastLink(target, pocket);
        if (!end) continue;
        for (const first of on) {
          if (first.id === target.id) continue;
          const two = inFront(first, end);
          if (two) combination(two, pocket);
          carom(first, target, pocket);
        }
        for (const second of objects) {
          if (second.id === target.id) continue;
          const two = inFront(second, end);
          if (!two) continue;
          for (const first of on) {
            if (first.id === target.id || first.id === second.id) continue;
            const three = inFront(first, two);
            if (three) combination(three, pocket);
          }
        }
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
  const { events } = result;
  let start: number;
  if ("railIds" in after) {
    start = -1;
    for (const railId of after.railIds) {
      start = events.findIndex(
        (e, i) => i > start && e.type === "ball-cushion" && e.ballId === leg.ballId,
      );
      const e = events[start];
      if (e?.type !== "ball-cushion" || e.cushionId !== railId) return undefined;
    }
    // A kick reaches the cushions before any ball.
    if (leg.ballId === cueId && events.slice(0, start).some((e) => e.type === "ball-ball"))
      return undefined;
  } else {
    // The ball's first contact: the one that sends it on its way.
    start = events.findIndex((e) => e.type === "ball-ball" && turns(e, leg.ballId));
  }
  const from = events[start];
  if (!from) return undefined;
  if ("ballId" in after && !touches(from, after.ballId, leg.ballId)) return undefined;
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
  // The cue ball's own first contact: not a third ball that started it all.
  const first = events.find((e) => e.type === "ball-ball" && turns(e, cueId));
  if (via.kind === "combination") {
    const chain = [
      cueId,
      via.firstBallId,
      ...(via.secondBallId === undefined ? [] : [via.secondBallId]),
      target.id,
    ];
    return (
      first !== undefined &&
      touches(first, cueId, via.firstBallId) &&
      // Each ball's first contact is with the one before it.
      chain.slice(1).every((id, i) => {
        const met = events.find((e) => e.type === "ball-ball" && turns(e, id));
        return met !== undefined && touches(met, chain[i] as string, id);
      }) &&
      chain.slice(0, -1).every((id) => cushions(id, 0, hit).length === 0)
    );
  }
  if (!first || !touches(contact, cueId, target.id)) return false;
  const cueCushions = cushions(cueId, 0, hit);
  if (via.kind === "carom") {
    return touches(first, cueId, via.firstBallId) && cueCushions.length === 0;
  }
  // A kick or a bank meets nothing before its own ball.
  if (!touches(first, cueId, target.id)) return false;
  const same = (ids: readonly string[]) =>
    ids.length === pair.railIds?.length && ids.every((id, i) => id === pair.railIds?.[i]);
  if (via.kind === "kick") return same(cueCushions);
  // The jaws may still guide the ball in.
  const rails = cushions(target.id, hit, drop).filter((id) => id.startsWith("rail-"));
  return cueCushions.length === 0 && same(rails);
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
 * Kick, bank, combination and carom candidates for a position, next to the direct ones found for it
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
