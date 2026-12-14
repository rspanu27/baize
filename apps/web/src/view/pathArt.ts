import { pointOnPiece } from "../sim/pathModel";
import type { PathMark, PathPiece, PathRole } from "../sim/pathModel";
import type { PathLine, PathWeight } from "../doc/types";
import type { Point, ViewTransform } from "./transform";

/** Drawing constants for simulated paths. The svg viewBox is in metres, so these are metres. */
export const STRONG_WIDTH_M = 0.007;
export const FAINT_WIDTH_M = 0.003;
export const STRONG_OPACITY = 0.95;
export const FAINT_OPACITY = 0.45;
/** Dash pattern (dash, gap) for sliding pieces on emphasised paths. */
export const SLIDING_DASH_M: readonly [number, number] = [0.018, 0.014];
export const CUE_PATH_COLOUR = "#ffffff";
/** Used instead of the ball colour when that colour is too dark to see on the cloth. */
export const DARK_BALL_PATH_COLOUR = "#d4d4d4";
/** Colours with a relative luminance below this are drawn in the light grey. */
export const DARK_LUMINANCE = 0.12;

export const FIRST_CONTACT_RADIUS_M = 0.02;
export const FIRST_CONTACT_WIDTH_M = 0.006;
export const CONTACT_DOT_RADIUS_M = 0.007;
export const CUSHION_DOT_RADIUS_M = 0.005;
export const POCKET_RING_RADIUS_M = 0.035;
export const POCKET_RING_WIDTH_M = 0.006;
export const FINAL_OUTLINE_WIDTH_M = 0.004;
export const FINAL_OUTLINE_DASH_M: readonly [number, number] = [0.012, 0.01];
export const MARK_COLOUR = "#ffffff";

export interface PathStyle {
  /** False when the path is not drawn at all. */
  visible: boolean;
  widthM: number;
  opacity: number;
  /** Strong paths show sliding and rolling; faint ones are plain. */
  emphasised: boolean;
}

/**
 * How a ball's path is drawn. The cue ball and the first ball it hits always have their paths;
 * the other balls only when "Show every ball's path" is on (`showAll`), and then just as strong.
 * Where the other balls stop is still shown, by their final-position rings.
 */
export function pathStyle(role: PathRole, showAll: boolean): PathStyle {
  if (!showAll && role === "other") {
    return { visible: false, widthM: 0, opacity: 0, emphasised: false };
  }
  return { visible: true, widthM: STRONG_WIDTH_M, opacity: STRONG_OPACITY, emphasised: true };
}

/** Rounds to 0.1 mm, which keeps the markup short. */
function r(n: number): string {
  const v = Math.round(n * 10000) / 10000;
  return String(Object.is(v, -0) ? 0 : v);
}

function pt(p: Point): string {
  return `${r(p.x)} ${r(p.y)}`;
}

const JOIN_TOLERANCE_M = 1e-9;

function samePoint(a: Point, b: Point): boolean {
  return Math.abs(a.x - b.x) < JOIN_TOLERANCE_M && Math.abs(a.y - b.y) < JOIN_TOLERANCE_M;
}

/** Largest distance between the drawn polyline and the true curve: 0.1 mm. */
const FLATNESS_M = 1e-4;
const MAX_STEPS = 64;

function finitePiece(p: PathPiece): boolean {
  return [p.from, p.control, p.to].every((q) => Number.isFinite(q.x) && Number.isFinite(q.y));
}

/**
 * SVG path data for pieces in screen space, as straight line steps.
 *
 * Each piece is an exact parabola, but it is drawn as a polyline that stays within 0.1 mm of
 * it. Curve strokers in browsers can misdraw degenerate quadratics (a ball rolling to rest has
 * its control point on its end point; a ball that spins back on itself makes a hairpin), and a
 * polyline of distinct points has no such cases. Steps too short to see are dropped.
 */
export function pathData(pieces: readonly PathPiece[], transform: ViewTransform): string {
  const parts: string[] = [];
  let end: Point | undefined;
  let last: string | undefined;
  const emit = (command: "M" | "L", p: Point): void => {
    const s = pt(transform.toScreen(p));
    if (s === last) return;
    parts.push(`${command}${s}`);
    last = s;
  };
  for (const p of pieces) {
    if (!finitePiece(p)) continue;
    if (!end || !samePoint(end, p.from)) {
      last = undefined;
      emit("M", p.from);
    }
    // For a quadratic, n equal steps stay within |from - 2 control + to| / (4 n^2) of it.
    const bx = p.from.x - 2 * p.control.x + p.to.x;
    const by = p.from.y - 2 * p.control.y + p.to.y;
    const bend = Math.sqrt(bx * bx + by * by);
    const n = Math.min(MAX_STEPS, Math.max(1, Math.ceil(Math.sqrt(bend / (4 * FLATNESS_M)))));
    for (let i = 1; i <= n; i++) emit("L", pointOnPiece(p, i / n));
    end = p.to;
  }
  return parts.join(" ");
}

/** Pieces grouped into runs of equal state, for drawing sliding and rolling differently. */
export function pieceRuns(pieces: readonly PathPiece[]): PathPiece[][] {
  const runs: PathPiece[][] = [];
  for (const p of pieces) {
    const last = runs[runs.length - 1];
    if (last && last[0]?.sliding === p.sliding) last.push(p);
    else runs.push([p]);
  }
  return runs;
}

function luminance(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m?.[1]) return 1;
  const n = parseInt(m[1], 16);
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
}

/** Colours with a relative luminance above this are replaced by `lightPath`, where a theme has one. */
export const LIGHT_LUMINANCE = 0.18;

export interface PathPalette {
  cuePath: string;
  darkPath?: string;
  lightPath?: string;
}

const TABLE_PALETTE: PathPalette = { cuePath: CUE_PATH_COLOUR, darkPath: DARK_BALL_PATH_COLOUR };

/** The stroke colour for a ball's path, given its ball colour (and the theme's palette). */
export function pathColour(
  role: PathRole,
  ballColour: string,
  palette: PathPalette = TABLE_PALETTE,
): string {
  if (role === "cue") return palette.cuePath;
  const l = luminance(ballColour);
  if (palette.darkPath !== undefined && l < DARK_LUMINANCE) return palette.darkPath;
  if (palette.lightPath !== undefined && l > LIGHT_LUMINANCE) return palette.lightPath;
  return ballColour;
}

/** Opacity of the light edge drawn behind a dark ball's final-position ring. */
export const RING_HALO_OPACITY = 0.45;

export interface RingColours {
  /** The ring itself: the ball's own colour. */
  stroke: string;
  /** A light edge behind a ring too dark to see on its own, where the theme has one. */
  halo?: string;
  /** How strongly the edge is drawn: `RING_HALO_OPACITY` when absent. */
  haloOpacity?: number;
}

/** WCAG contrast ratio of two colours given as #rrggbb. */
export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** A ring with less contrast than this against the cloth gets an edge (WCAG's 3:1 for graphics). */
export const MIN_RING_CONTRAST = 3;

/** The edge behind a ring that is hard to see on a light cloth. */
export const RING_DARK_HALO = "#111111";

/**
 * Colours for the dotted ring where a ball stops. Unlike a path, the ring keeps the ball's own
 * colour even when it is dark (the 8, the blue, the maroon), so every ring says which ball it
 * is; a dark ring gets a faint light edge behind it instead, so it still shows on dark cloth. A
 * ring close to the cloth's own colour (the green ball on green cloth, a red on red) gets an
 * edge too: light on a dark cloth, dark on a light one. The cue ball's ring is the cue path
 * colour, and a ball too light for a white page (print theme) takes that theme's stand-in, as its
 * path does.
 */
export function ringColours(
  role: PathRole,
  ballColour: string,
  palette: PathPalette = TABLE_PALETTE,
  cloth?: string,
): RingColours {
  if (role === "cue") return { stroke: palette.cuePath };
  const l = luminance(ballColour);
  if (palette.lightPath !== undefined && l > LIGHT_LUMINANCE) return { stroke: palette.lightPath };
  if (palette.darkPath !== undefined && l < DARK_LUMINANCE) {
    return { stroke: ballColour, halo: palette.darkPath };
  }
  if (cloth !== undefined && contrastRatio(ballColour, cloth) < MIN_RING_CONTRAST) {
    const light = palette.darkPath ?? DARK_BALL_PATH_COLOUR;
    const halo =
      contrastRatio(light, cloth) >= contrastRatio(RING_DARK_HALO, cloth) ? light : RING_DARK_HALO;
    // Drawn solid: a faint edge would not reach the 3:1 it is there for.
    return { stroke: ballColour, halo, haloOpacity: 1 };
  }
  return { stroke: ballColour };
}

/** How much the "thin" and "thick" path weights scale the stroke width. */
export const WEIGHT_SCALE: Record<PathWeight, number> = { thin: 0.6, normal: 1, thick: 1.6 };

/** Stroke width after the weight setting, rounded to a micrometre to keep the markup short. */
export function weighted(widthM: number, weight: PathWeight): number {
  if (weight === "normal") return widthM;
  return Math.round(widthM * WEIGHT_SCALE[weight] * 1e6) / 1e6;
}

/**
 * The dash pattern the path line setting asks for, in metres, or undefined for a solid line.
 * It scales with the stroke so that thick lines keep a visible gap. Dots rely on the round
 * line caps: a dash of almost no length is drawn as a dot as wide as the stroke.
 */
export function lineDash(line: PathLine, widthM: number): readonly [number, number] | undefined {
  const f = (n: number): number => Math.round(n * 1e5) / 1e5;
  if (line === "dashed") return [f(widthM * 5), f(widthM * 3.5)];
  if (line === "dotted") return [0.0001, f(widthM * 2.4)];
  return undefined;
}

export function dashArray(dash: readonly [number, number]): string {
  return `${dash[0]} ${dash[1]}`;
}

/**
 * Whether a mark is drawn, given the roles of the balls involved. Cushion contacts are marked
 * for the cue ball and the first ball hit. A contact between two other balls is marked only
 * when every path is shown (`showAll`), since otherwise neither ball has a path to put it on.
 * Pocket rings are always drawn.
 */
export function markVisible(
  mark: PathMark,
  roleOf: (ballId: string) => PathRole | undefined,
  showAll = true,
): boolean {
  const main = (id: string): boolean => {
    const role = roleOf(id);
    return role === "cue" || role === "first-object";
  };
  if (mark.kind === "cushion") return main(mark.ballIds[0] ?? "");
  if (mark.kind === "ball-ball" && !showAll) return mark.ballIds.some(main);
  return true;
}
