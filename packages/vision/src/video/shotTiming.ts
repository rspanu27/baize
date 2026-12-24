import type { TrackedBall, TrackedFrame } from "./track";

/**
 * When each shot starts and ends, from the tracked frames (task 7.6, SPEC section 11).
 *
 * A shot starts at the first frame in which the cue ball is seen moving after having been at
 * rest: nothing else moves a cue ball, whatever the tracker makes of the other balls at that
 * moment. It ends at the first frame after which every ball stays at rest or off the table, or
 * with the clip when that comes first. The tracker calls a ball at rest only after it has stayed
 * still for a while, and says when it stopped (`stoppedAtS`), so the end is taken back to the
 * latest of those times.
 */

export interface ShotSpan {
  /** Index and time of the first frame in which the cue ball moves. */
  readonly startIndex: number;
  readonly startS: number;
  /** Index and time of the frame from which every ball is still, or of the clip's last frame. */
  readonly endIndex: number;
  readonly endS: number;
  /** False when the clip ends while balls are still moving. */
  readonly complete: boolean;
}

/** A cue ball that never gets farther than this from its place was not struck, metres. */
const LEAST_RUN_M = 0.03;

const still = (f: TrackedFrame): boolean =>
  f.balls.every((b) => b.state === "rest" || b.state === "pocketed" || b.state === "lost");

export function findShots(frames: readonly TrackedFrame[], cueBallId: string): ShotSpan[] {
  const cueAt = (i: number): TrackedBall | undefined =>
    frames[i]?.balls.find((b) => b.id === cueBallId);
  const shots: ShotSpan[] = [];
  let i = 1;
  while (i < frames.length) {
    const from = cueAt(i - 1);
    if (from?.state !== "rest" || cueAt(i)?.state !== "moving") {
      i++;
      continue;
    }
    const start = i;
    while (i < frames.length && !still(frames[i] as TrackedFrame)) i++;
    const complete = i < frames.length;
    const last = complete ? i : frames.length - 1;
    let run = 0;
    for (let k = start; k <= last; k++) {
      const c = cueAt(k);
      if (c) run = Math.max(run, Math.hypot(c.x - from.x, c.y - from.y));
    }
    i = last + 1;
    if (run < LEAST_RUN_M) continue;
    let end = last;
    if (complete) {
      // When the last ball actually stopped.
      let stoppedS = (frames[start] as TrackedFrame).timeS;
      for (const b of (frames[last] as TrackedFrame).balls) {
        if (b.stoppedAtS !== undefined && b.stoppedAtS > stoppedS) stoppedS = b.stoppedAtS;
      }
      while (end - 1 > start && (frames[end - 1] as TrackedFrame).timeS >= stoppedS) end--;
    }
    shots.push({
      startIndex: start,
      startS: (frames[start] as TrackedFrame).timeS,
      endIndex: end,
      endS: (frames[end] as TrackedFrame).timeS,
      complete,
    });
  }
  return shots;
}

/**
 * A ball that starts to move: where it lay, where it was when it was first seen moving, and how
 * far from its place it got, metres.
 */
interface Start {
  readonly id: string;
  readonly from: TrackedBall;
  readonly to: TrackedBall;
  readonly runM: number;
}

/** `a` set off towards where `b` lay, and `b` away from where `a` lay: `a` ran into `b`. */
function pushed(a: Start, b: Start): boolean {
  const x = b.from.x - a.from.x;
  const y = b.from.y - a.from.y;
  return (
    (a.to.x - a.from.x) * x + (a.to.y - a.from.y) * y > 0 &&
    (b.to.x - b.from.x) * x + (b.to.y - b.from.y) * y > 0
  );
}

/**
 * The cue ball, told by the clip rather than by the picture of its first frame: the only ball
 * that starts to move without being hit, so in every shot it is the first to go. A white ball in
 * the shade is easily named a stripe, and a stripe with its white side to the camera the cue
 * ball; followed under that name, the real cue ball's shots would be missed.
 *
 * Balls close together can all be moving by the same frame. The first is then the one that no
 * other ran into; if that leaves no ball or several, the shot does not tell.
 *
 * `named` is the ball marked as the cue ball. It keeps the part when any shot starts with it, may
 * have started with it, or when no shot says otherwise. Else it is, of the balls that went first,
 * the one that ran farthest over the shots it started: a ball that a passing cue or arm only
 * seemed to move does not get far. Balls moving when the table was not still before them say
 * nothing: a clip can begin with the balls already rolling.
 */
export function cueBallOf(frames: readonly TrackedFrame[], named: string): string {
  const runs = new Map<string, number>();
  let i = 1;
  while (i < frames.length) {
    const before = frames[i - 1] as TrackedFrame;
    if (!still(before) || still(frames[i] as TrackedFrame)) {
      i++;
      continue;
    }
    const start = i;
    while (i < frames.length && !still(frames[i] as TrackedFrame)) i++;
    const shot = frames.slice(start, i);
    let first = Number.POSITIVE_INFINITY;
    let starts: Start[] = [];
    for (const from of before.balls) {
      if (from.state !== "rest") continue;
      const track = shot.map((f) => f.balls.find((b) => b.id === from.id));
      const went = track.findIndex((b) => b?.state === "moving");
      const to = track[went];
      if (!to || went > first) continue;
      const runM = track.reduce(
        (far, b) =>
          b?.state === "moving" ? Math.max(far, Math.hypot(b.x - from.x, b.y - from.y)) : far,
        0,
      );
      if (runM < LEAST_RUN_M) continue;
      if (went < first) starts = [];
      first = went;
      starts.push({ id: from.id, from, to, runM });
    }
    const struck = starts.filter((b) => !starts.some((a) => a !== b && pushed(a, b)));
    const told = struck.length === 1 ? struck : starts;
    if (told.some((b) => b.id === named)) return named;
    const only = told[0];
    if (only && told.length === 1) runs.set(only.id, (runs.get(only.id) ?? 0) + only.runM);
  }
  let cue = named;
  let farthest = 0;
  for (const [id, run] of runs) {
    if (run > farthest) {
      farthest = run;
      cue = id;
    }
  }
  return cue;
}
