import { sampleAt } from "@baize/physics";
import type { TrackState } from "@baize/vision";
import type { ClipAnalysis, FittedClipShot } from "../types";

/**
 * Where the overlays take the balls of a shot from: the fitted shot, whose paths are clean, or,
 * where that is not what the clip shows, the tracked balls themselves. The same choice holds for
 * everything drawn: the paths, the minimap, the ghost ball and when the slow motion comes.
 */

/** Where a ball of a shot is at some moment, in table metres; `gone` once potted or lost. */
export interface BallAt {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly gone: boolean;
}

/** The cue ball's first contact with another ball. */
export interface Contact {
  /** Seconds after the strike. */
  readonly simS: number;
  readonly objectId: string;
  /** Where the cue ball's centre was, when that is known. */
  readonly cue: { readonly x: number; readonly y: number } | undefined;
}

/**
 * Above this distance between the fit and what was seen, metres, a ball drawn where the fit has
 * it is beside the ball in the picture.
 */
export const TRACKED_ABOVE_M = 0.02;
/** A tracked ball that got no farther than this did not move, metres. */
export const LEAST_TRACKED_MOVE_M = 0.01;

/** Index of the last frame at or before a clip time (0 before the first). */
function frameAt(analysis: ClipAnalysis, timeS: number): number {
  const { frames } = analysis;
  let lo = 0;
  let hi = frames.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((frames[mid]?.timeS ?? 0) <= timeS) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

const choices = new WeakMap<FittedClipShot, boolean>();

/**
 * Whether the overlays of a shot follow the tracked balls rather than the simulated ones: when
 * the fit is off as a whole, or when a ball ends somewhere else than the clip shows. One ball
 * that hardly moved can be all wrong without showing in the average.
 */
export function followsTracks(analysis: ClipAnalysis, shot: FittedClipShot): boolean {
  const known = choices.get(shot);
  if (known !== undefined) return known;
  const { result } = shot;
  const balls = analysis.frames[frameAt(analysis, shot.endS)]?.balls ?? [];
  const ends = sampleAt(result, shot.endS - shot.strikeS);
  const follows =
    shot.rmsM > TRACKED_ABOVE_M ||
    balls.some((b) => {
      if (b.state === "lost" || b.state === "hidden") return false;
      const i = ends.findIndex((s) => s.id === b.id);
      const end = ends[i];
      if (!end) return false;
      const potted = end.state === "pocketed";
      if (potted || b.state === "pocketed") return potted !== (b.state === "pocketed");
      const off = Math.hypot(end.position.x - b.x, end.position.y - b.y);
      return off > (result.tracks[i]?.radiusM ?? 0);
    });
  choices.set(shot, follows);
  return follows;
}

const shownIn = new WeakMap<ClipAnalysis, Map<string, readonly boolean[]>>();

/**
 * In which frames a ball is somewhere we know of. While it is hidden the tracker carries it on
 * as predicted; when it is not found again after that, those places were only guesses.
 */
function shownFrames(analysis: ClipAnalysis, id: string): readonly boolean[] {
  let all = shownIn.get(analysis);
  if (!all) shownIn.set(analysis, (all = new Map()));
  let shown = all.get(id);
  if (!shown) {
    const out: boolean[] = [];
    let next: TrackState | undefined;
    for (let k = analysis.frames.length - 1; k >= 0; k--) {
      const state = analysis.frames[k]?.balls.find((b) => b.id === id)?.state;
      if (state !== "hidden") next = state;
      out[k] = next !== undefined && next !== "lost" && state !== undefined && state !== "pocketed";
    }
    all.set(id, (shown = out));
  }
  return shown;
}

/**
 * Where every ball of a shot is `simT` after the strike, in the order of `result.tracks`: from
 * the simulation, or, when that is not what was seen, from the tracked frames.
 */
export function ballsAt(analysis: ClipAnalysis, shot: FittedClipShot, simT: number): BallAt[] {
  if (!followsTracks(analysis, shot)) {
    return sampleAt(shot.result, simT).map((s) => ({
      id: s.id,
      x: s.position.x,
      y: s.position.y,
      gone: s.state === "pocketed",
    }));
  }
  const { frames } = analysis;
  const t = shot.strikeS + Math.max(0, simT);
  const k = frameAt(analysis, t);
  const before = frames[k];
  const after = frames[k + 1] ?? before;
  const span = before && after ? after.timeS - before.timeS : 0;
  const share = before && span > 0 ? Math.max(0, Math.min(1, (t - before.timeS) / span)) : 0;
  return shot.result.tracks.map(({ id }) => {
    const shown = shownFrames(analysis, id);
    const a = before?.balls.find((b) => b.id === id);
    const b = after?.balls.find((o) => o.id === id);
    if (!a || !shown[k]) return { id, x: a?.x ?? 0, y: a?.y ?? 0, gone: true };
    if (!b || !shown[k + 1]) return { id, x: a.x, y: a.y, gone: false };
    return { id, x: a.x + share * (b.x - a.x), y: a.y + share * (b.y - a.y), gone: false };
  });
}

/**
 * Time of the cue ball's first contact with another ball in the fitted shot, in simulation
 * seconds (0 is the strike), or undefined when the cue ball touches no ball.
 */
export function firstContactSimS(shot: FittedClipShot): number | undefined {
  return fittedContact(shot)?.simS;
}

function fittedContact(shot: FittedClipShot): Contact | undefined {
  const { cueBallId, result } = shot;
  for (const e of result.events) {
    if (e.type !== "ball-ball") continue;
    if (e.ballId !== cueBallId && e.otherBallId !== cueBallId) continue;
    const cue = sampleAt(result, e.t).find((s) => s.id === cueBallId);
    return {
      simS: e.t,
      objectId: e.ballId === cueBallId ? e.otherBallId : e.ballId,
      cue: cue ? { x: cue.position.x, y: cue.position.y } : undefined,
    };
  }
  return undefined;
}

/**
 * The contact as the tracked frames show it: the first ball that leaves its place, and where the
 * cue ball touched it on the way it was going.
 */
function trackedContact(analysis: ClipAnalysis, shot: FittedClipShot): Contact | undefined {
  const { frames } = analysis;
  const from = Math.max(1, frameAt(analysis, shot.startS));
  const to = frameAt(analysis, shot.endS);
  const ballIn = (k: number, id: string) => frames[k]?.balls.find((b) => b.id === id);
  for (let k = from; k <= to; k++) {
    const last = frames[k - 1];
    const cue = ballIn(k - 1, shot.cueBallId);
    if (!last || !cue) continue;
    const left = (frames[k]?.balls ?? [])
      .flatMap((b) => {
        const was = ballIn(k - 1, b.id);
        if (b.id === shot.cueBallId || b.state !== "moving" || was?.state !== "rest") return [];
        let run = 0;
        for (let j = k; j <= to; j++) {
          const at = ballIn(j, b.id);
          if (at) run = Math.max(run, Math.hypot(at.x - was.x, at.y - was.y));
        }
        return run > LEAST_TRACKED_MOVE_M ? [was] : [];
      })
      .sort((a, b) => Math.hypot(a.x - cue.x, a.y - cue.y) - Math.hypot(b.x - cue.x, b.y - cue.y));
    const [object] = left;
    if (!object) continue;
    const sizeOf = (id: string) => shot.result.tracks.find((t) => t.id === id)?.radiusM ?? 0;
    const sum = sizeOf(shot.cueBallId) + sizeOf(object.id);
    // Straight on from the last two places the cue ball was seen in, until the two touch.
    const earlier = ballIn(k - 2, shot.cueBallId);
    const step = { x: cue.x - (earlier?.x ?? cue.x), y: cue.y - (earlier?.y ?? cue.y) };
    const gap = { x: cue.x - object.x, y: cue.y - object.y };
    const a = step.x * step.x + step.y * step.y;
    const b = gap.x * step.x + gap.y * step.y;
    const c = gap.x * gap.x + gap.y * gap.y - sum * sum;
    const disc = b * b - a * c;
    const s = a > 0 && disc >= 0 ? (-b - Math.sqrt(disc)) / a : Number.NaN;
    const meets = s >= -1 && s <= 2;
    const dt = (frames[k]?.timeS ?? last.timeS) - last.timeS;
    return {
      simS: Math.max(0, last.timeS + (meets ? Math.min(1, s) * dt : 0) - shot.strikeS),
      objectId: object.id,
      cue: meets ? { x: cue.x + s * step.x, y: cue.y + s * step.y } : undefined,
    };
  }
  return undefined;
}

/** The cue ball's first contact, from the same source as the paths. */
export function contactOf(analysis: ClipAnalysis, shot: FittedClipShot): Contact | undefined {
  return followsTracks(analysis, shot) ? trackedContact(analysis, shot) : fittedContact(shot);
}
