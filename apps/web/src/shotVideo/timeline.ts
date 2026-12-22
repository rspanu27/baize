/** Sizes and times of a saved shot video. Pure. */

export type VideoShape = "wide" | "tall";

export interface VideoLayout {
  widthPx: number;
  heightPx: number;
  /** Where the diagram goes in the frame, in pixels. */
  x: number;
  y: number;
  /** Pixels per metre of the diagram. */
  scale: number;
}

const even = (n: number): number => Math.max(2, 2 * Math.round(n / 2));

/** The longest side of a wide video, and the size of a tall one (what phones show full screen). */
const WIDE_PX = 1920;
const TALL_W_PX = 1080;
const TALL_H_PX = 1920;
/** Room left around the diagram in a tall frame, as a share of the width. */
const TALL_MARGIN = 0.03;

/**
 * A wide video is the diagram's own shape. A tall one is 9:16, with the table upright in the
 * middle. Encoders need even numbers of pixels.
 */
export function videoLayout(
  shape: VideoShape,
  box: { width: number; height: number },
): VideoLayout {
  if (shape === "wide") {
    const scale = WIDE_PX / Math.max(box.width, box.height);
    const widthPx = even(box.width * scale);
    const heightPx = even(box.height * scale);
    return { widthPx, heightPx, x: 0, y: 0, scale: widthPx / box.width };
  }
  const room = TALL_W_PX * (1 - 2 * TALL_MARGIN);
  const scale = Math.min(room / box.width, (TALL_H_PX * (1 - 2 * TALL_MARGIN)) / box.height);
  return {
    widthPx: TALL_W_PX,
    heightPx: TALL_H_PX,
    x: (TALL_W_PX - box.width * scale) / 2,
    y: (TALL_H_PX - box.height * scale) / 2,
    scale,
  };
}

/** Seconds the setup is shown before the strike, and the result after the last ball stops. */
export const HOLD_BEFORE_S = 0.6;
export const HOLD_AFTER_S = 1.2;
export const VIDEO_FPS = 60;

/** How many frames a shot takes at a playback rate (1 is real time, 0.5 half speed). */
export function frameCount(durationS: number, rate: number, fps = VIDEO_FPS): number {
  return Math.ceil((HOLD_BEFORE_S + durationS / rate + HOLD_AFTER_S) * fps);
}

/** The moment of the shot that frame `i` shows. */
export function shotTime(i: number, durationS: number, rate: number, fps = VIDEO_FPS): number {
  return Math.min(durationS, Math.max(0, (i / fps - HOLD_BEFORE_S) * rate));
}

interface Point {
  x: number;
  y: number;
}

/** A piece of a path: a quadratic Bezier travelled at constant acceleration (`PathPiece`). */
export interface TimedCurve {
  from: Point;
  control: Point;
  to: Point;
  t0: number;
  t1: number;
}

const mix = (a: Point, b: Point, u: number): Point => ({
  x: a.x + (b.x - a.x) * u,
  y: a.y + (b.y - a.y) * u,
});

/**
 * The part of a piece travelled between two times, as a Bezier of its own; undefined when it
 * has none. The curve's parameter runs evenly with time, because the acceleration is constant.
 */
export function curveBetween(p: TimedCurve, from: number, to: number): TimedCurve | undefined {
  const t0 = Math.max(from, p.t0);
  const t1 = Math.min(to, p.t1);
  if (!(t1 > t0)) return undefined;
  const span = p.t1 - p.t0;
  const u0 = (t0 - p.t0) / span;
  const u1 = (t1 - p.t0) / span;
  const at = (u: number): Point => mix(mix(p.from, p.control, u), mix(p.control, p.to, u), u);
  // The blossom of the quadratic at (u0, u1) is the control point of its part.
  const control = mix(mix(p.from, p.control, u0), mix(p.control, p.to, u0), u1);
  return { from: at(u0), control, to: at(u1), t0, t1 };
}

/** The pieces a ball has travelled by time `t`, the last one cut where the ball is. */
export function piecesUntil<P extends TimedCurve>(pieces: readonly P[], t: number): P[] {
  const out: P[] = [];
  for (const p of pieces) {
    if (p.t1 <= t) {
      out.push(p);
      continue;
    }
    const part = curveBetween(p, p.t0, t);
    if (part) out.push({ ...p, ...part });
    break;
  }
  return out;
}
