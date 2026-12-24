import { DEFAULT_INDIRECT_OPTIONS, indirectCandidateSteps } from "./indirect";
import type { IndirectOptions } from "./indirect";
import { DEFAULT_IN_HAND_OPTIONS, cuePlaceSteps } from "./inhand";
import type { InHandOptions } from "./inhand";
import { leaveValue, positionAfter, runValue } from "./position";
import { DEFAULT_SAFETY_OPTIONS, safetyShotSteps } from "./safety";
import type { SafetyOptions } from "./safety";
import {
  DEFAULT_SHOT_OPTIONS,
  cueOf,
  improveShotSteps,
  makeContext,
  potCandidateSteps,
  remeasureChance,
  withErrors,
} from "./shots";
import type { PlanContext, PotCandidate, Position, ShotOptions } from "./shots";
import type { PlanInput, PlanProgress, PlannedShot, Route } from "./types";

/**
 * Search over shot sequences (task 6.6, reworked in 10.2).
 *
 * A node is a pot played from a position, with the position it leaves. It is worth its chance
 * times (its value plus what is left to come). What is to come is first an estimate: the rest
 * of the run as it looks from the places the cue ball may stop at, over the player's errors
 * (`leaveValue`). When the position it plans for is searched further, that estimate is
 * corrected by how much better or worse the best shot found there is than the estimate said for
 * that one position, by the share that position has in it. A route planned to the inch is
 * therefore not taken for more than it is; looking ahead mostly shows how the run goes on.
 *
 * The search carries on the most promising route found so far from its end, until that one
 * needs no more. It stops at a number of
 * positions and a budget of simulator calls, never at a time, so the result is the same on
 * every machine.
 */

export interface SearchOptions {
  readonly maxDepth: number;
  /** Positions searched for each shot after the first, at most. */
  readonly beamWidth: number;
  /** How many pots of each node are followed. */
  readonly branching: number;
  /** How many of them are improved by small steps in speed and tip, and in how many steps. */
  readonly improve: number;
  readonly improveRounds: number;
  /** Simulator calls allowed in all. */
  readonly budget: number;
  readonly shot: ShotOptions;
  /** Kicks, banks and combinations, looked for where the direct pots are poor. */
  readonly indirect: IndirectOptions;
  /** Where to put a cue ball in hand (`PlanInput.inHand`). */
  readonly inHand: InHandOptions;
  /** Safeties are looked for when the best route's first pot is less likely than this. */
  readonly safetyBelow: number;
  readonly safety: SafetyOptions;
}

export const DEFAULT_SEARCH_OPTIONS: SearchOptions = {
  maxDepth: 3,
  beamWidth: 4,
  branching: 4,
  improve: 2,
  improveRounds: 2,
  budget: 20_000,
  shot: DEFAULT_SHOT_OPTIONS,
  indirect: DEFAULT_INDIRECT_OPTIONS,
  inHand: DEFAULT_IN_HAND_OPTIONS,
  safetyBelow: 0.4,
  safety: DEFAULT_SAFETY_OPTIONS,
};

interface Node {
  readonly pos: Position;
  /** The pot that led here. */
  readonly step: PlannedShot;
  readonly depth: number;
  /** Estimated value of the rest of the run, over the player's errors, given the pot. */
  readonly leave: number;
  /** The same estimate for the planned position alone. */
  readonly planned: number;
  /** The rack is over: nothing follows. */
  readonly terminal: boolean;
  /** The pots found from here, once this position has been searched. */
  children?: Node[];
}

/**
 * How much what is found from the planned position counts: it is one of the five places the
 * estimate of the rest of the run is taken from (`withErrors`). Counting it in full made the
 * choice of the first shot worse than not looking ahead at all (test/playout.ts).
 */
const PLANNED_SHARE = 1 / 5;

/** What a node is worth, with everything found after it. */
function worthOf(n: Node): number {
  const { chance, value } = n.step;
  if (n.terminal || !n.children) return chance * (value + n.leave);
  const next = n.children.reduce((best, c) => Math.max(best, worthOf(c)), 0);
  return chance * (value + Math.max(0, n.leave + PLANNED_SHARE * (next - n.planned)));
}

/** The best of some nodes; the first of equals. */
function bestOf(nodes: readonly Node[]): Node | undefined {
  let best: Node | undefined;
  let worth = Number.NEGATIVE_INFINITY;
  for (const n of nodes) {
    const w = worthOf(n);
    if (w > worth) {
      best = n;
      worth = w;
    }
  }
  return best;
}

/** The route from a first shot on, by the best shot at each place. */
function lineOf(first: Node): Node[] {
  const line = [first];
  for (let n = bestOf(first.children ?? []); n; n = bestOf(n.children ?? [])) line.push(n);
  return line;
}

/**
 * The estimate of the rest of a run is on the cautious side: routes were worth about a tenth more
 * than it said when played out (test/playout.ts). Routes that end the rack have no such rest.
 */
const CLOSE = 1.1;

/**
 * A route's worth when it is compared with others: more if the rest of its run is estimated, unless
 * it was looked for from the end of the route and nothing was found there.
 */
function promiseOf(first: Node): number {
  const end = lineOf(first).at(-1);
  return worthOf(first) * (end?.terminal || end?.children ? 1 : CLOSE);
}

/** Whether a route has been carried on as far as it goes. */
function isDone(end: Node, maxDepth: number): boolean {
  return end.terminal || end.depth >= maxDepth || end.children !== undefined;
}

function plannedShot(ctx: PlanContext, pos: Position, c: PotCandidate): PlannedShot {
  const planned = c.outcomes[0];
  if (!planned) throw new Error("a candidate without its planned outcome");
  const after = positionAfter(ctx, pos, planned);
  const cue = after.balls.find((b) => b.id === pos.cueBallId);
  return {
    kind: "pot",
    targetId: c.targetId,
    ...(c.via ? { via: c.via } : {}),
    pocketId: c.pocketId,
    shot: c.shot,
    chance: c.chance,
    value: c.value,
    result: planned.result,
    cueStop: cue ? { x: cue.x, y: cue.y } : { x: Number.NaN, y: Number.NaN },
  };
}

/**
 * The children of a node: its best pots, by chance times (value plus the position left). The
 * shots kept have their chance measured again with their own window. Yields between pieces of
 * work so a caller on the page can pause.
 */
function* expand(
  ctx: PlanContext,
  node: { readonly pos: Position; readonly depth: number },
  options: SearchOptions,
): Generator<undefined, Node[], undefined> {
  const direct = yield* potCandidateSteps(ctx, node.pos, options.shot);
  const best = function* (candidates: readonly PotCandidate[], keep: number) {
    const scored: { c: PotCandidate; leave: number; s: number; i: number }[] = [];
    for (const [i, c] of candidates.entries()) {
      if (i > 0 && i % 20 === 0) yield;
      const leave = leaveValue(ctx, node.pos, c.outcomes);
      scored.push({ c, leave, s: c.chance * (c.value + leave), i });
    }
    return scored.sort((a, b) => b.s - a.s || a.i - b.i).slice(0, keep);
  };
  // The best variants overall, whatever pot they play: one per pot would hide position play.
  const bestDirect = yield* best(direct, options.branching);
  const worth = (c: PotCandidate) => c.chance * (c.value + leaveValue(ctx, node.pos, c.outcomes));
  const settle = (k: (typeof bestDirect)[number], c: PotCandidate): (typeof bestDirect)[number] => {
    const leave = leaveValue(ctx, node.pos, withErrors(ctx, node.pos, c));
    return { ...k, c, leave, s: c.chance * (c.value + leave) };
  };
  const kept: typeof bestDirect = [];
  for (const [i, k] of bestDirect.entries()) {
    yield;
    let one = settle(k, remeasureChance(ctx, node.pos, k.c));
    if (i < options.improve) {
      const { improveRounds, shot } = options;
      const c = yield* improveShotSteps(ctx, node.pos, k.c, worth, improveRounds, shot.maxSpeedMps);
      yield;
      // The small steps go by the shared window and the speed error alone: the shot they lead to
      // is taken only if it is still the better one by its own window and all the errors.
      const other = c === k.c ? one : settle(k, remeasureChance(ctx, node.pos, c));
      if (other.s > one.s) one = other;
    }
    kept.push(one);
  }
  // Kicks, banks and combinations are looked for by what the direct pots are really worth, so
  // after those have their own windows. They come on top of them, not in their place: the ways
  // of playing one combination on the 9 would otherwise push out the run it has to beat.
  const indirect = yield* indirectCandidateSteps(
    ctx,
    node.pos,
    kept.map((k) => k.c),
    options.indirect,
  );
  const bestIndirect = yield* best(
    indirect,
    Math.max(options.indirect.keep, options.branching - bestDirect.length),
  );
  // These have their own window measured already. After the direct pots, so that at the same
  // expected value the direct one comes first.
  for (const k of bestIndirect) kept.push({ ...settle(k, k.c), i: direct.length + k.i });
  kept.sort((a, b) => b.s - a.s || a.i - b.i);
  return kept.map(({ c, leave }) => {
    const planned = c.outcomes[0];
    if (!planned) throw new Error("a candidate without its planned outcome");
    const pos = positionAfter(ctx, node.pos, planned);
    const over = planned.judgement.finished;
    return {
      pos,
      step: plannedShot(ctx, node.pos, c),
      depth: node.depth + 1,
      leave: over ? 0 : leave,
      planned: over ? 0 : runValue(ctx, pos),
      terminal: over,
    };
  });
}

/**
 * Plans a route step by step. Each value yielded reports the search so far, with the best
 * route found yet; the last one has `done: true`. A caller in a worker can post each one.
 */
export function* planRoutes(
  input: PlanInput,
  options: SearchOptions = DEFAULT_SEARCH_OPTIONS,
): Generator<PlanProgress, PlanProgress> {
  const ctx = makeContext(input);
  const root = {
    pos: { balls: input.balls, cueBallId: input.cueBallId, state: input.state },
    depth: 0,
  };
  let firsts: Node[] = [];
  let depth = 0;

  // The route shown: the best of those carried on as far as they go, if there are any; until
  // then the best of the longest, so that it does not get shorter while the search looks at
  // another first shot.
  const shown = (): Route | undefined => {
    let line: Node[] | undefined;
    for (const first of firsts) {
      const other = lineOf(first);
      const end = other.at(-1);
      const whole = end !== undefined && isDone(end, options.maxDepth);
      const now = line?.at(-1);
      const wholeNow = now !== undefined && isDone(now, options.maxDepth);
      const longer =
        Number(whole) - Number(wholeNow) || (whole ? 0 : other.length - (line?.length ?? 0));
      const better = line?.[0] === undefined || promiseOf(first) > promiseOf(line[0]);
      if (longer > 0 || (longer === 0 && better)) line = other;
    }
    if (!line?.[0]) return undefined;
    return { steps: line.map((n) => n.step), expectedValue: worthOf(line[0]) };
  };
  const progress = (done: boolean): PlanProgress => {
    const best = shown();
    return { depth, runnerCalls: ctx.calls, ...(best ? { best } : {}), done };
  };

  /** Runs a piece of work, reporting the search so far at each of its pauses. */
  const reporting = function* <T>(it: Generator<undefined, T>): Generator<PlanProgress, T> {
    for (let r = it.next(); ; r = it.next()) {
      if (r.done) return r.value;
      yield progress(false);
    }
  };
  const search = (node: Node | typeof root) => reporting(expand(ctx, node, options));
  /** The positions the first shot may be played from: one, or the best few for a ball in hand. */
  const starts = input.inHand
    ? yield* reporting(cuePlaceSteps(ctx, root.pos, input.inHand, options.inHand))
    : [root.pos];
  const placed = (pos: Position, step: PlannedShot): PlannedShot => {
    if (!input.inHand) return step;
    const { x, y } = cueOf(pos);
    return { ...step, cueStart: { x, y } };
  };
  if (options.maxDepth > 0) {
    for (const pos of starts) {
      // The best place always gets its shots, whatever the budget.
      if (firsts.length > 0 && ctx.calls >= options.budget) break;
      const found = yield* search({ pos, depth: 0 });
      firsts = [...firsts, ...found.map((n) => ({ ...n, step: placed(pos, n.step) }))];
      yield progress(false);
    }
    depth = 1;
  }
  const most = options.beamWidth * (options.maxDepth - 1);
  for (let k = 0; k < most && ctx.calls < options.budget; k++) {
    // The next to look into: the most promising route.
    let first: Node | undefined;
    let promise = Number.NEGATIVE_INFINITY;
    for (const n of firsts) {
      const p = promiseOf(n);
      if (p > promise) {
        first = n;
        promise = p;
      }
    }
    const end = first && lineOf(first).at(-1);
    if (!end) break;
    if (isDone(end, options.maxDepth)) break;
    end.children = yield* search(end);
    depth = Math.max(depth, end.depth + (end.children.length > 0 ? 1 : 0));
    yield progress(false);
  }
  const best = shown();
  const first = best?.steps[0];
  if (!first || first.chance < options.safetyBelow) {
    const [from] = starts;
    const found = from ? yield* reporting(safetyShotSteps(ctx, from, options.safety)) : [];
    if (from && found.length > 0) {
      return { ...progress(true), safeties: found.map((step) => placed(from, step)) };
    }
  }
  return progress(true);
}

/** Runs the search to the end and returns the best route, if any pot was found. */
export function planRoute(
  input: PlanInput,
  options: SearchOptions = DEFAULT_SEARCH_OPTIONS,
): PlanProgress {
  const it = planRoutes(input, options);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}
