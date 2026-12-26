import type { BallSetSpec, TableSpec } from "@baize/tables";
import type { Camera, ImportResult, PhotoImage, TableCorners } from "@baize/vision";
import type { PhotoAnalyser } from "../photo/analyser";
import { reviewInitial } from "../photo/reviewModel";
import type { ReviewBall, ReviewInitial } from "../photo/reviewModel";
import type { Clip, ClipFrame, ClipInfo } from "./media";

/**
 * An open clip on the video screen, and what it holds: the decoder, the first frame as a
 * picture (an object URL, for showing it) and the table finder working on that frame's pixels
 * in a worker. All of it lives in memory on this device until `close()`; nothing is stored,
 * put in the document or sent anywhere.
 *
 * Free of React and of the browser's media APIs, which come in through `ClipSessionDeps`, so
 * that opening, failing and closing can be tested with stand-ins.
 */
export interface ClipSession {
  readonly clip: Clip;
  readonly fileName: string;
  /** The first frame, for showing it. Revoked by `close()`. */
  readonly frameUrl: string;
  /** Size of the picture the table was found on (the first frame, scaled down if very large). */
  readonly frameSize: { readonly widthPx: number; readonly heightPx: number };
  /** The table finder on the first frame; ended by `close()`. */
  readonly analyser: PhotoAnalyser;
  /** The first result of the table finder, where the calibration starts. */
  readonly initial: ReviewInitial;
  /** Ends everything: the worker, the frame's URL and the decoder. Safe to call twice. */
  close(): void;
}

/** A clip whose table has been placed: what the next step (tracking) starts from. */
export interface CalibratedClip {
  readonly clip: Clip;
  /** Corners of the playing area, in the pixels of `frameSize`. */
  readonly corners: TableCorners;
  readonly camera: Camera;
  readonly frameSize: { readonly widthPx: number; readonly heightPx: number };
  readonly table: TableSpec;
  readonly ballSet: BallSetSpec;
  /**
   * Balls on the first frame, as found and checked by the person: tracking starts from them
   * (refining their positions on the first frame) and follows each through the clip, so a ball
   * missing here is not tracked, and there must be exactly one cue ball.
   */
  readonly balls: readonly ReviewBall[];
}

/** The browser's side of opening a clip; stand-ins in tests. */
export interface ClipSessionDeps {
  openClip(file: Blob): Promise<Clip>;
  /** Copies a decoded frame into pixels and a picture URL (the frame's canvas may be reused). */
  readFrame(frame: ClipFrame): Promise<{ image: PhotoImage; url: string }>;
  /** Starts the table finder; it takes the image's pixels. */
  createAnalyser(image: PhotoImage): PhotoAnalyser;
  /** Only the table on a picture, which it takes the pixels of: its corners, if it is found. */
  findTable(image: PhotoImage, table: TableSpec): Promise<TableCorners | undefined>;
  revokeUrl(url: string): void;
}

export const MESSAGE_NO_FRAME = "This clip has no picture that can be shown.";
export const MESSAGE_NO_CUE =
  "There is no cue ball on the first frame, and tracking follows the cue ball. Adjust the corners, then add the cue ball or change a ball to the cue ball.";

/** The message when there are several cue balls on the first frame. */
export function messageCueBalls(count: number): string {
  return `There are ${String(count)} cue balls on the first frame, and tracking needs exactly one. Adjust the corners, then change or remove the others.`;
}

/** What is wrong with the balls for tracking (not exactly one cue ball), or undefined. */
export function cueBallProblem(balls: readonly { kind: string }[]): string | undefined {
  const cues = balls.filter((b) => b.kind === "cue").length;
  if (cues === 0) return MESSAGE_NO_CUE;
  return cues > 1 ? messageCueBalls(cues) : undefined;
}

/**
 * Clip limits (ARCHITECTURE section 11). The analysis keeps every tracked frame and the saved
 * video is held in memory until saved, so long or very large clips may run out of memory on a
 * phone. Design limits: a minute covers a few shots; above 1920 px at above 60 fps, decoding
 * alone takes several times the clip's length.
 */
export const LIMIT_DURATION_S = 60;
export const LIMIT_SIDE_PX = 1920;
export const LIMIT_FPS = 60;

/** A warning in plain words for a clip beyond the limits (it can still be tracked), or undefined. */
export function clipLimitWarning(
  info: Pick<ClipInfo, "widthPx" | "heightPx" | "durationS" | "fps">,
): string | undefined {
  const parts: string[] = [];
  if (info.durationS > LIMIT_DURATION_S) {
    parts.push(`it is longer than ${String(LIMIT_DURATION_S)} seconds`);
  }
  if (
    Math.max(info.widthPx, info.heightPx) > LIMIT_SIDE_PX &&
    info.fps !== undefined &&
    info.fps > LIMIT_FPS
  ) {
    parts.push(
      `it is larger than ${String(LIMIT_SIDE_PX)} pixels at more than ${String(LIMIT_FPS)} frames a second`,
    );
  }
  if (parts.length === 0) return undefined;
  return `This clip is big for tracking on this device: ${parts.join(", and ")}. Tracking may be slow or run out of memory; you can still try, or trim the clip first.`;
}
export const MESSAGE_UNREADABLE = "The clip could not be read.";

/** The first frame of a clip: the one at 0 s, or the first there is if the clip starts later. */
export async function firstFrame(clip: Clip): Promise<ClipFrame | undefined> {
  const atStart = await clip.frameAt(0);
  if (atStart) return atStart;
  for await (const frame of clip.frames()) return frame;
  return undefined;
}

/**
 * Where in the clip the table is looked for when it is not found on the first frame, as shares of
 * the clip's length, in this order. A player who bends over the table to strike is out of the way
 * a little later, or was before the shot.
 */
const LATER_SHARES = [0.1, 0.25, 0.4, 0.6, 0.75, 0.9];
/**
 * Two frames show the same table when no corner differs by more than this share of the picture's
 * longer side.
 */
const SAME_CORNERS = 0.03;

function sameCorners(a: TableCorners, b: TableCorners, within: number): boolean {
  const near = (turn: number) =>
    a.every((p, i) => {
      const q = b[(i + turn) % 4] as (typeof b)[number];
      return Math.hypot(p.u - q.u, p.v - q.v) <= within;
    });
  // The table may be read from its other end.
  return near(0) || near(2);
}

/**
 * The corners of the table on a later frame, for a first frame on which somebody hides a side of
 * it. The camera is meant to stand still, so they are the first frame's too, or close to them:
 * the person checks them there. Someone in the way can also make the finder take a part of the
 * table for the whole, so two frames that agree are looked for; failing that, it is the first
 * answer (right in 13 of the 15 clips of the owner's in which no two agreed before the last frame).
 * Undefined when no frame looked at shows the table. A frame that cannot be read is passed over,
 * and so is one already looked at (a very short clip).
 */
async function cornersLater(
  clip: Clip,
  first: ClipFrame,
  frameSize: ClipSession["frameSize"],
  table: TableSpec,
  deps: ClipSessionDeps,
  stopIfAborted: () => void,
): Promise<TableCorners | undefined> {
  const { durationS } = clip.info;
  if (!Number.isFinite(durationS)) return undefined;
  const within = SAME_CORNERS * Math.max(frameSize.widthPx, frameSize.heightPx);
  const seen: TableCorners[] = [];
  const looked = new Set([first.timestampS]);
  for (const share of LATER_SHARES) {
    let corners: TableCorners | undefined;
    let url: string | undefined;
    try {
      const frame = await clip.frameAt(share * durationS);
      stopIfAborted();
      if (!frame || looked.has(frame.timestampS)) continue;
      looked.add(frame.timestampS);
      const picture = await deps.readFrame(frame);
      url = picture.url;
      stopIfAborted();
      const { widthPx, heightPx } = picture.image;
      if (widthPx !== frameSize.widthPx || heightPx !== frameSize.heightPx) continue;
      corners = await deps.findTable(picture.image, table);
    } catch {
      // The first frame can still be used, with its corners placed by hand.
    } finally {
      if (url !== undefined) deps.revokeUrl(url);
    }
    stopIfAborted();
    if (!corners) continue;
    const found = corners;
    const same = seen.find((c) => sameCorners(c, found, within));
    if (same) return same;
    seen.push(found);
  }
  return seen[0];
}

/**
 * The first frame analysed with the corners seen on a later one, or undefined if that fails (the
 * corners are then left to the person).
 */
async function withCorners(
  inner: PhotoAnalyser,
  table: TableSpec,
  ballSet: BallSetSpec,
  corners: TableCorners,
): Promise<ImportResult | undefined> {
  try {
    const there = await inner.run(table, ballSet, { corners });
    // Found by the app, not given by the person: the review says so, and from where.
    const diagnostics = { ...there.diagnostics, cornersDetected: true };
    return { ...there, diagnostics: { ...diagnostics, cornersFromLaterFrame: true } };
  } catch {
    return undefined;
  }
}

/**
 * The analyser of a clip's first frame. Asked to find the table, it takes the picture for one that
 * may be cropped, and when that frame does not show it, uses the corners seen on a later one.
 */
function withLaterCorners(
  inner: PhotoAnalyser,
  later: () => TableCorners | undefined,
): PhotoAnalyser {
  return {
    async run(table, ballSet, options = {}) {
      if (options.corners) return inner.run(table, ballSet, options);
      const result = await inner.run(table, ballSet, { ...options, cropped: true });
      const corners = later();
      if (result.corners || !corners) return result;
      return (await withCorners(inner, table, ballSet, corners)) ?? result;
    },
    dispose() {
      inner.dispose();
    },
  };
}

/**
 * Opens a clip and starts calibrating on its first frame. If `signal` is aborted on the way
 * (the screen was closed), everything made so far is disposed and the abort reason thrown.
 * `onSearching` is told when the first frame does not show the table and others are looked at.
 */
export async function openClipSession(
  file: File,
  table: TableSpec,
  ballSet: BallSetSpec,
  deps: ClipSessionDeps,
  signal: AbortSignal,
  onSearching?: () => void,
): Promise<ClipSession> {
  let clip: Clip | undefined;
  let url: string | undefined;
  let analyser: PhotoAnalyser | undefined;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    analyser?.dispose();
    if (url !== undefined) deps.revokeUrl(url);
    clip?.close();
  };
  const stopIfAborted = () => {
    if (signal.aborted) {
      close();
      throw signal.reason;
    }
  };
  try {
    clip = await deps.openClip(file);
    stopIfAborted();
    const frame = await firstFrame(clip);
    stopIfAborted();
    if (!frame) throw new Error(MESSAGE_NO_FRAME);
    const picture = await deps.readFrame(frame);
    url = picture.url;
    stopIfAborted();
    const frameSize = { widthPx: picture.image.widthPx, heightPx: picture.image.heightPx };
    let later: TableCorners | undefined;
    const inner = deps.createAnalyser(picture.image);
    analyser = withLaterCorners(inner, () => later);
    let result = await analyser.run(table, ballSet);
    stopIfAborted();
    if (!result.corners) {
      onSearching?.();
      later = await cornersLater(clip, frame, frameSize, table, deps, stopIfAborted);
      if (later) result = (await withCorners(inner, table, ballSet, later)) ?? result;
      stopIfAborted();
    }
    return {
      clip,
      fileName: file.name,
      frameUrl: url,
      frameSize,
      analyser,
      initial: reviewInitial(result),
      close,
    };
  } catch (e) {
    close();
    throw e;
  }
}

/** The message to show for a clip that could not be opened. */
export function openingMessage(e: unknown): string {
  return e instanceof Error && e.message ? e.message : MESSAGE_UNREADABLE;
}

/** "1920 × 1080". */
export function sizeText(info: Pick<ClipInfo, "widthPx" | "heightPx">): string {
  return `${String(info.widthPx)} × ${String(info.heightPx)}`;
}

/** "8.4 s", "1 min 05 s". */
export function durationText(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "unknown length";
  if (seconds < 60) return `${seconds.toFixed(1)} s`;
  const whole = Math.round(seconds);
  const min = Math.floor(whole / 60);
  const s = whole % 60;
  return `${String(min)} min ${String(s).padStart(2, "0")} s`;
}

const CODEC_NAMES: Record<string, string> = {
  avc: "H.264",
  hevc: "HEVC (H.265)",
  vp8: "VP8",
  vp9: "VP9",
  av1: "AV1",
};

/** The codec as people know it: "avc" is "H.264". */
export function codecText(codec: string): string {
  return CODEC_NAMES[codec] ?? codec;
}
