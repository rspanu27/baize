import { sampleAt } from "@baize/physics";
import type { SimResult } from "@baize/physics";
import type { Scene } from "../doc/resolve";
import type { DiagramStyle } from "../doc/types";
import type { PathModel } from "../sim/pathModel";
import type { ClipFormat, ClipWriter } from "../video/media";
import { ballLook } from "../view/ballLook";
import { RAIL_WIDTH_M } from "../view/constants";
import { pathColour, pathStyle, weighted } from "../view/pathArt";
import { resolveDrawStyle } from "../view/theme";
import { EDITOR_ORIENTATION, makeViewTransform } from "../view/transform";
import type { Point } from "../view/transform";
import { withCaptionBand } from "../view/caption";
import { makeArtwork } from "./artwork";
import { VIDEO_FPS, curveBetween, frameCount, shotTime, videoLayout } from "./timeline";
import type { VideoShape } from "./timeline";

/**
 * Saving a simulated shot as a video (task 9.4): the diagram with the balls moving and, if
 * wanted, their paths drawn behind them as they go. Everything happens on this device; the file
 * is in memory until the person saves it.
 */
export interface ShotVideoRequest {
  scene: Scene;
  result: SimResult;
  paths: PathModel;
  style: DiagramStyle | undefined;
  /** The debug panel's numbers were changed: the note on the picture says so. */
  tuned: boolean;
  shape: VideoShape;
  /** 1 is real time, 0.5 half speed. */
  rate: number;
  trails: boolean;
  signal: AbortSignal;
  onProgress: (done: number, total: number) => void;
}

export interface ShotVideo {
  blob: Blob;
  format: ClipFormat;
  widthPx: number;
  heightPx: number;
  seconds: number;
}

/** Around the table in a tall video: the interface's near-black (--bg), or the theme's paper. */
const SURROUND = "#0b0e0d";
/** Frames between two pauses that let the page draw and handle Cancel. */
const FRAMES_PER_YIELD = 4;

export function isCancelled(e: unknown): boolean {
  return e instanceof DOMException && e.name === "AbortError";
}

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot draw a video.");
  return ctx;
}

function canvasOf(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export async function makeShotVideo(req: ShotVideoRequest): Promise<ShotVideo> {
  const { scene, result, shape, rate, signal } = req;
  const draw = resolveDrawStyle(req.style);
  const orientation = shape === "tall" ? "portrait" : EDITOR_ORIENTATION;
  const view = makeViewTransform(scene.table.playingArea, orientation);
  const layout = videoLayout(shape, withCaptionBand(view.viewBox(RAIL_WIDTH_M), draw.caption));
  // The video code (Mediabunny) is loaded only when a video is made.
  const [{ createClipWriter }, art] = await Promise.all([
    import("../video/media"),
    makeArtwork(scene, result, req.style, orientation, req.tuned, () => layout.scale),
  ]);
  signal.throwIfAborted();

  const { widthPx, heightPx, scale } = layout;
  const canvas = canvasOf(widthPx, heightPx);
  const ctx = context2d(canvas);
  const toPx = (p: Point): Point => ({
    x: layout.x + (p.x - art.box.x) * scale,
    y: layout.y + (p.y - art.box.y) * scale,
  });

  // The table does not change, and the paths only grow: both live on a canvas of their own.
  const backdrop = canvasOf(widthPx, heightPx);
  const back = context2d(backdrop);
  back.fillStyle = draw.colours.sheet ?? SURROUND;
  back.fillRect(0, 0, widthPx, heightPx);
  back.drawImage(art.table, layout.x, layout.y, art.box.width * scale, art.box.height * scale);
  back.lineCap = "round";
  back.lineJoin = "round";
  const showAll = req.style?.showAllPaths === true;
  const trails = req.trails
    ? req.paths.paths.flatMap((path) => {
        const look = pathStyle(path.role, showAll);
        if (!look.visible) return [];
        return [
          {
            path,
            colour: pathColour(path.role, ballLook(path.kind).colour, draw.colours),
            width: weighted(look.widthM, draw.pathWeight) * scale,
          },
        ];
      })
    : [];
  const growTrails = (from: number, to: number): void => {
    for (const { path, colour, width } of trails) {
      back.beginPath();
      for (const piece of path.pieces) {
        const part = curveBetween(piece, from, to);
        if (!part) continue;
        const [a, c, b] = [part.from, part.control, part.to].map((p) => toPx(view.toScreen(p)));
        if (!a || !b || !c) continue;
        back.moveTo(a.x, a.y);
        back.quadraticCurveTo(c.x, c.y, b.x, b.y);
      }
      back.strokeStyle = colour;
      back.lineWidth = width;
      back.stroke();
    }
  };

  const total = frameCount(result.durationS, rate);
  const writer: ClipWriter = await createClipWriter(canvas, "mp4", VIDEO_FPS);
  try {
    let drawnTo = 0;
    for (let i = 0; i < total; i++) {
      signal.throwIfAborted();
      const t = shotTime(i, result.durationS, rate);
      growTrails(drawnTo, t);
      drawnTo = t;
      ctx.drawImage(backdrop, 0, 0);
      const at = new Map(sampleAt(result, t).map((b) => [b.id, b] as const));
      const shown = art.balls.flatMap((ball) => {
        const now = at.get(ball.id);
        if (!now || now.state === "pocketed") return [];
        const c = toPx(view.toScreen(now.position));
        const reach = ball.reachM * scale;
        return [{ ball, x: c.x - reach, y: c.y - reach, side: 2 * reach }];
      });
      // Every shadow under every ball, as in the editor.
      for (const { ball, x, y, side } of shown) {
        if (ball.shadow) ctx.drawImage(ball.shadow, x, y, side, side);
      }
      for (const { ball, x, y, side } of shown) ctx.drawImage(ball.body, x, y, side, side);
      await writer.add(i / VIDEO_FPS, 1 / VIDEO_FPS);
      req.onProgress(i + 1, total);
      if ((i + 1) % FRAMES_PER_YIELD === 0) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    signal.throwIfAborted();
    const blob = await writer.finish();
    return { blob, format: writer.format, widthPx, heightPx, seconds: total / VIDEO_FPS };
  } catch (e) {
    await writer.cancel().catch(() => undefined);
    throw e;
  }
}
