import type { PathModel, PathPiece, PathRole } from "../sim/pathModel";
import { ballLook } from "../view/ballLook";
import {
  CONTACT_DOT_RADIUS_M,
  CUSHION_DOT_RADIUS_M,
  FIRST_CONTACT_RADIUS_M,
  FIRST_CONTACT_WIDTH_M,
  POCKET_RING_RADIUS_M,
  POCKET_RING_WIDTH_M,
  SLIDING_DASH_M,
  lineDash,
  markVisible,
  pathColour,
  pathData,
  pathStyle,
  pieceRuns,
  weighted,
} from "../view/pathArt";
import type { DrawStyle } from "../view/theme";
import type { ViewTransform } from "../view/transform";
import { piecesUntil } from "./timeline";

/**
 * The paths of a shot as a video draws them: as `PathsLayer` does (line, weight, dashes where a
 * ball slides, contact marks), but each only as far as its ball has gone. The rings where the
 * balls will stop are left out: they would give the end away. Sizes are in metres of the screen
 * space, for a canvas scaled to it.
 */
export interface TrailRun {
  pieces: readonly PathPiece[];
  colour: string;
  widthM: number;
  opacity: number;
  dash: readonly number[];
}

export interface TrailMark {
  t: number;
  x: number;
  y: number;
  r: number;
  /** A ring of this width, or a filled dot. */
  ringM: number | undefined;
}

export function trailRuns(paths: PathModel, draw: DrawStyle, showAll: boolean): TrailRun[] {
  return paths.paths.flatMap((path) => {
    const style = pathStyle(path.role, showAll);
    if (!style.visible) return [];
    const widthM = weighted(style.widthM, draw.pathWeight);
    // A dashed or dotted line is one run, so its pattern goes on where sliding turns to rolling.
    const patterned = lineDash(draw.pathLine, widthM);
    const runs = patterned || !style.emphasised ? [path.pieces] : pieceRuns(path.pieces);
    return runs
      .filter((pieces) => pieces.length > 0)
      .map((pieces) => ({
        pieces,
        colour: pathColour(path.role, ballLook(path.kind).colour, draw.colours),
        widthM,
        opacity: style.opacity,
        dash: patterned ?? (style.emphasised && pieces[0]?.sliding ? SLIDING_DASH_M : []),
      }));
  });
}

export function trailMarks(paths: PathModel, view: ViewTransform, showAll: boolean): TrailMark[] {
  const roles = new Map<string, PathRole>(paths.paths.map((p) => [p.ballId, p.role] as const));
  return paths.marks
    .filter((m) => markVisible(m, (id) => roles.get(id), showAll))
    .map((m) => {
      const at = { t: m.t, ...view.toScreen(m.point) };
      if (m.kind === "pocket")
        return { ...at, r: POCKET_RING_RADIUS_M, ringM: POCKET_RING_WIDTH_M };
      if (m.kind === "cushion") return { ...at, r: CUSHION_DOT_RADIUS_M, ringM: undefined };
      return m.firstContact
        ? { ...at, r: FIRST_CONTACT_RADIUS_M, ringM: FIRST_CONTACT_WIDTH_M }
        : { ...at, r: CONTACT_DOT_RADIUS_M, ringM: undefined };
    });
}

/** Draws the paths and marks up to a moment, on a canvas scaled to screen metres. */
export function trailPainter(
  paths: PathModel,
  view: ViewTransform,
  draw: DrawStyle,
  showAll: boolean,
): (ctx: CanvasRenderingContext2D, t: number) => void {
  const runs = trailRuns(paths, draw, showAll).map((run) => ({
    run,
    end: run.pieces.at(-1)?.t1 ?? 0,
    // A path that has ended does not change any more.
    whole: undefined as Path2D | undefined,
  }));
  const marks = trailMarks(paths, view, showAll);
  return (ctx, t) => {
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const r of runs) {
      let path: Path2D;
      if (t >= r.end) {
        path = r.whole ??= new Path2D(pathData(r.run.pieces, view));
      } else {
        const pieces = piecesUntil(r.run.pieces, t);
        if (pieces.length === 0) continue;
        path = new Path2D(pathData(pieces, view));
      }
      ctx.strokeStyle = r.run.colour;
      ctx.globalAlpha = r.run.opacity;
      ctx.lineWidth = r.run.widthM;
      ctx.setLineDash([...r.run.dash]);
      ctx.stroke(path);
    }
    ctx.setLineDash([]);
    ctx.strokeStyle = draw.colours.mark;
    ctx.fillStyle = draw.colours.mark;
    for (const m of marks) {
      // At the very start nothing has happened yet, also for balls that begin touching.
      if (t <= 0 || m.t > t) continue;
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.r, 0, 2 * Math.PI);
      ctx.globalAlpha = m.ringM === undefined ? 0.9 : 1;
      if (m.ringM === undefined) {
        ctx.fill();
      } else {
        ctx.lineWidth = m.ringM;
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  };
}
