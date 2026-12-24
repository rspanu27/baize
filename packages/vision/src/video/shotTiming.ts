import { DEFAULT_TRACK_OPTIONS } from "./track";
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
/** Only a ball that gets this far from its place is taken for the cue ball unasked, metres. */
const SURE_RUN_M = 0.15;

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

/** A ball that starts to move in a shot, and gets away from its place. */
interface Start {
  readonly id: string;
  /** Where it lay. */
  readonly from: TrackedBall;
  /** Its places, frame by frame from the start of the shot, while it is seen moving. */
  readonly seen: readonly (TrackedBall | undefined)[];
  /** The first frame in which it moves, and where it was then. */
  readonly at: number;
  readonly to: TrackedBall;
  /** How far from its place it got, metres. */
  readonly runM: number;
}

type Place = Pick<TrackedBall, "x" | "y">;
const apart = (a: Place, b: Place): number => Math.hypot(a.x - b.x, a.y - b.y);

/** The balls that start to move in the frames of a shot; `before` is the still frame before it. */
function startsOf(before: TrackedFrame, shot: readonly TrackedFrame[]): Start[] {
  return before.balls.flatMap((from) => {
    if (from.state !== "rest") return [];
    const seen = shot.map((f) => f.balls.find((b) => b.id === from.id && b.state === "moving"));
    const at = seen.findIndex((b) => b !== undefined);
    const to = seen[at];
    const runM = seen.reduce((far, b) => (b ? Math.max(far, apart(b, from)) : far), 0);
    return to && runM >= LEAST_RUN_M ? [{ id: from.id, from, seen, at, to, runM }] : [];
  });
}

/**
 * Whether `a` may have run into `b`: by the time `b` moved, it was seen to have gone at least half
 * of the way there.
 */
function mayHaveHit(a: Start, b: Start, ballDiameterM: number): boolean {
  const wayTo = (p: Place) => apart(p, b.from) - ballDiameterM;
  return a !== b && a.seen.slice(0, b.at + 1).some((p) => p && wayTo(p) < wayTo(a.from) / 2);
}

/** Whether a ball that lay beside `from` went straight away from it (within about 25 degrees). */
function sentOffBy(from: Place, b: Start, besideM: number): boolean {
  const far = apart(from, b.from);
  if (far > besideM) return false;
  const along =
    (b.to.x - b.from.x) * (b.from.x - from.x) + (b.to.y - b.from.y) * (b.from.y - from.y);
  return along > 0.9 * far * apart(b.to, b.from);
}

/**
 * The cue ball, told by the clip rather than by the picture of its first frame: the only ball
 * that starts to move without being hit, so in every shot it is the first to go. A white ball in
 * the shade is easily named a stripe, and a stripe with its white side to the camera the cue
 * ball; followed under that name, the real cue ball's shots would be missed.
 *
 * `named` is the ball marked as the cue ball. Balls are not always seen in the order in which they
 * go: the one struck may be under a hand, or hidden by the ball it hits close by. So it keeps the
 * part
 * - when it moves in any shot and no ball was on its way to it before, which alone could have hit
 *   it;
 * - when what went first lay beside it (`ballDiameterM` and a little) and went straight away from
 *   it: a cue ball that stops dead hardly moves;
 * - when no shot says otherwise. A shot tells the cue ball by the first ball to go that none was
 *   on its way to, and that went well away (one that a passing cue or arm only seemed to move
 *   does not). It says nothing when that could be several balls, or in the first moments of the
 *   clip: it may begin with the balls already rolling, and the tracker takes every ball of the
 *   first frame to be at rest.
 *
 * If shots tell different balls, it is the one that ran farthest over the shots it started.
 */
export function cueBallOf(
  frames: readonly TrackedFrame[],
  named: string,
  ballDiameterM: number,
): string {
  const settledS = (frames[0]?.timeS ?? 0) + DEFAULT_TRACK_OPTIONS.restWindowS;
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
    if ((frames[start] as TrackedFrame).timeS < settledS) continue;
    const starts = startsOf(before, frames.slice(start, i));
    const own = starts.find((b) => b.id === named);
    if (own && !starts.some((a) => mayHaveHit(a, own, ballDiameterM))) return named;
    const free = starts.filter(
      (b) => b.runM >= SURE_RUN_M && !starts.some((a) => mayHaveHit(a, b, ballDiameterM)),
    );
    const at = Math.min(...free.map((b) => b.at));
    const [struck, another] = free.filter((b) => b.at === at);
    if (!struck || another) continue;
    const marked = before.balls.find((b) => b.id === named);
    if (!own && marked && sentOffBy(marked, struck, ballDiameterM + LEAST_RUN_M)) continue;
    runs.set(struck.id, (runs.get(struck.id) ?? 0) + struck.runM);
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
