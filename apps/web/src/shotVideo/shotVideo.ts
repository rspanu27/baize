import { sampleAt } from "@baize/physics";
import type { SimResult } from "@baize/physics";
import type { Scene } from "../doc/resolve";
import type { DiagramStyle } from "../doc/types";
import type { PathModel } from "../sim/pathModel";
import type { ClipFormat, ClipWriter } from "../video/media";
import { RAIL_WIDTH_M } from "../view/constants";
import { resolveDrawStyle } from "../view/theme";
import { EDITOR_ORIENTATION, makeViewTransform } from "../view/transform";
import type { Point } from "../view/transform";
import { withCaptionBand } from "../view/caption";
import { makeArtwork } from "./artwork";
import { VIDEO_FPS, frameCount, shotTime, videoLayout } from "./timeline";
import type { VideoShape } from "./timeline";
import { trailPainter } from "./trails";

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

  // The table does not change.
  const backdrop = canvasOf(widthPx, heightPx);
  const back = context2d(backdrop);
  back.fillStyle = draw.colours.sheet ?? SURROUND;
  back.fillRect(0, 0, widthPx, heightPx);
  back.drawImage(art.table, layout.x, layout.y, art.box.width * scale, art.box.height * scale);
  const drawTrails = req.trails
    ? trailPainter(req.paths, view, draw, req.style?.showAllPaths === true)
    : undefined;

  const total = frameCount(result.durationS, rate);
  const writer: ClipWriter = await createClipWriter(canvas, "mp4", VIDEO_FPS);
  try {
    for (let i = 0; i < total; i++) {
      signal.throwIfAborted();
      const t = shotTime(i, result.durationS, rate);
      ctx.drawImage(backdrop, 0, 0);
      if (drawTrails) {
        const origin = toPx({ x: 0, y: 0 });
        ctx.save();
        ctx.setTransform(scale, 0, 0, scale, origin.x, origin.y);
        drawTrails(ctx, t);
        ctx.restore();
      }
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
