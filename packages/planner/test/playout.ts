import { spotsFor } from "@baize/tables";
import type { BallKind, TableSpec } from "@baize/tables";
import { afterShot, judgeShot } from "../src/rules";
import type { GameState, PlanBall, PlanInput, PlayerLevel, Route, ShotParams } from "../src/types";
import { MEDIUM, ball, must, runnerFor } from "./helpers";

/**
 * A yardstick for the planner: a simulated player who asks it for a shot, plays that shot with
 * errors, asks again from where the balls stop, and goes on until a miss. What counts is how
 * many balls go down, not what the planner says of itself. Layouts and errors come from a
 * seed, so two planners can be compared on the same ones.
 */

/** A small seeded generator (mulberry32), for the yardstick only. */
export function seeded(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Game = "nine-ball" | "eight-ball" | "snooker";

/** Random balls on a table, clear of each other, of the cushions' very edge and of the pockets. */
export function randomLayout(
  table: TableSpec,
  game: Game,
  rand: () => number,
): { balls: PlanBall[]; state: GameState } {
  const { widthM: W, lengthM: L } = table.playingArea;
  const balls: PlanBall[] = [];
  const free = (x: number, y: number, r: number) =>
    balls.every((b) => Math.hypot(b.x - x, b.y - y) > r + b.radiusM + 0.002) &&
    !(Math.min(x, W - x) < 0.1 && Math.min(y, L - y, Math.abs(y - L / 2)) < 0.1);
  const put = (id: string, kind: BallKind) => {
    for (;;) {
      const b = ball(table, id, kind, 0, 0);
      const x = b.radiusM + rand() * (W - 2 * b.radiusM);
      const y = b.radiusM + rand() * (L - 2 * b.radiusM);
      if (!free(x, y, b.radiusM)) continue;
      balls.push({ ...b, x, y });
      return;
    }
  };
  if (game === "snooker") {
    for (const kind of ["yellow", "green", "brown", "blue", "pink", "black"] as const) {
      const s = must(
        spotsFor(table).find((p) => p.name === kind),
        kind,
      );
      balls.push(ball(table, kind, kind, s.x, s.y));
    }
    for (let i = 0; i < 4; i++) put(`r${String(i)}`, "red");
    put("cue", "cue");
    return { balls, state: { game: "snooker", phase: "red" } };
  }
  put("cue", "cue");
  if (game === "nine-ball") {
    for (const k of ["5", "6", "7", "8", "9"] as const) put(k, k);
    return { balls, state: { game: "nine-ball" } };
  }
  const uk = table.game === "blackball";
  for (const k of ["1", "2", "3", "4"] as const) put(`a${k}`, uk ? "red" : k);
  for (const k of ["9", "10", "11"] as const) put(`b${k}`, uk ? "yellow" : k);
  put("8", uk ? "black" : "8");
  return { balls, state: { game: "eight-ball", group: uk ? "reds" : "solids" } };
}

/** What the simulated player does to the shot they were told to play. */
export type Execution = (
  shot: ShotParams,
  at: { balls: readonly PlanBall[]; table: TableSpec; level: PlayerLevel },
  gauss: () => number,
) => ShotParams;

/** Errors in aim and speed only, the same for every shot. */
export const plainErrors: Execution = (shot, { level }, gauss) => ({
  aimAngleRad: shot.aimAngleRad + gauss() * level.aimErrorRad,
  speedMps: Math.max(0.05, shot.speedMps * (1 + gauss() * level.speedError)),
  tipOffset: shot.tipOffset,
});

/** How far behind the cue ball something stands in the cue's way, and how high, metres. */
function inTheWay(
  table: TableSpec,
  cue: PlanBall,
  balls: readonly PlanBall[],
  aimRad: number,
): { gapM: number; topM: number } | undefined {
  const { widthM: W, lengthM: L } = table.playingArea;
  for (let gapM = 0; gapM < 0.4; gapM += 0.004) {
    const x = cue.x - (cue.radiusM + gapM) * Math.cos(aimRad);
    const y = cue.y - (cue.radiusM + gapM) * Math.sin(aimRad);
    if (balls.some((b) => b.id !== "cue" && Math.hypot(b.x - x, b.y - y) < b.radiusM + 0.004)) {
      return { gapM, topM: 2 * cue.radiusM };
    }
    if (x < 0 || x > W || y < 0 || y > L) return { gapM, topM: table.cushion.noseHeightM };
  }
  return undefined;
}

/**
 * The player as people play: errors grow with power, spin and an awkward bridge, the tip is not
 * always at the height meant, and a tip that the cue cannot reach over a cushion or a ball
 * is played as low as it can be. The same kinds of error as the planner allows for
 * (`execution.ts`), as those are the ones people know, but with its own shapes, numbers and
 * reach rule. A planner that is right about them gains by it, and one that is wrong does not;
 * `plainErrors` is the other end, a player for whom every stroke is as easy.
 */
export const humanErrors: Execution = (shot, { balls, table, level }, gauss) => {
  const cue = must(
    balls.find((b) => b.id === "cue"),
    "cue ball",
  );
  const { side, vertical } = shot.tipOffset;
  const way = inTheWay(table, cue, balls, shot.aimAngleRad);
  const R = cue.radiusM;
  // To get low the cue goes no steeper than about 30 degrees; near the middle, as steep as it takes.
  const lowest = way ? Math.min(0.05, (way.topM + 0.006 - 0.6 * (way.gapM + R)) / R - 1) : -0.5;
  const reached = Math.max(vertical, lowest);
  const steep = way ? Math.max(0, way.topM + 0.006 - R * (1 + reached)) / (way.gapM + R) : 0;
  const harder =
    (1 + 0.07 * shot.speedMps) *
    (1 + 0.8 * Math.hypot(side, 0.6 * vertical)) *
    (1 + 2 * steep) *
    (lowest > -0.2 ? 1.2 : 1);
  const highest = Math.sqrt(Math.max(0, 0.24 - side * side));
  const struck = reached + gauss() * level.tipError;
  return {
    aimAngleRad: shot.aimAngleRad + gauss() * level.aimErrorRad * harder,
    speedMps: Math.max(0.05, shot.speedMps * (1 + gauss() * level.speedError)),
    tipOffset: { side, vertical: Math.max(-highest, Math.min(highest, struck)) },
  };
};

/** How many balls (or points) a planner's advice is worth to a player, measured. */
export interface RunValue {
  /** Expected value of the visit: balls in pool, points in snooker. */
  value: number;
  /** The first shot: how often it was made, and how often the planner said it would be. */
  made: number;
  promised: number;
}

/** Times each advised shot is played to see how often it is made. */
const TRIES = 60;

/**
 * What a visit from this position is worth with a planner's advice, over up to `shots` shots. The
 * advised shot is played many times with errors, which gives its real chance; the visit goes on
 * from `follow` of the times it was made. Much less a matter of luck than playing visits out.
 */
export function valueOfAdvice(
  table: TableSpec,
  start: { balls: readonly PlanBall[]; state: GameState },
  level: PlayerLevel,
  advise: (input: PlanInput) => Route | undefined,
  execute: Execution,
  noise: () => number,
  shots: number,
  follow = 2,
): RunValue {
  const { balls, state } = start;
  const run = runnerFor(table);
  const step = advise({ table, balls, cueBallId: "cue", state, level, cloth: MEDIUM, run })
    ?.steps[0];
  if (!step) return { value: 0, made: 0, promised: 0 };
  const gauss = () => Math.sqrt(-2 * Math.log(1 - noise())) * Math.cos(2 * Math.PI * noise());
  const next: { balls: readonly PlanBall[]; state: GameState }[] = [];
  let made = 0;
  let scored = 0;
  for (let i = 0; i < TRIES; i++) {
    const result = run(balls, {
      ballId: "cue",
      ...execute(step.shot, { balls, table, level }, gauss),
    });
    const j = judgeShot(result, balls, "cue", state, {
      targetId: step.targetId,
      ...(step.pocketId ? { pocketId: step.pocketId } : {}),
    });
    if (result.status !== "complete" || !j.continues) continue;
    made++;
    scored += j.scored;
    if (!j.finished) next.push(afterShot(result, balls, "cue", state, table, j));
  }
  let later = 0;
  if (shots > 1 && next.length > 0) {
    const n = Math.min(follow, next.length);
    for (let k = 0; k < n; k++) {
      const from = must(next[Math.floor(((k + 0.5) * next.length) / n)], "a position");
      later += valueOfAdvice(table, from, level, advise, execute, noise, shots - 1, 1).value / n;
    }
  }
  return {
    value: (scored + next.length * later) / TRIES,
    made: made / TRIES,
    promised: step.chance,
  };
}
