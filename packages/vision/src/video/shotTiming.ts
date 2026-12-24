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
