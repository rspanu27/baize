import { sanitizeLayout } from "@baize/tables";
import type { BallSetSpec, Layout, LayoutBall, TableSpec } from "@baize/tables";
import { decodeDetections, detectorInput, tableCrop } from "./balls/detector";
import type { BallDetector } from "./balls/detector";
import { findBalls, placeAndNameBalls, placeDetectedBalls } from "./balls/findBalls";
import { namerKnows } from "./balls/namer";
import type { BallNamer } from "./balls/namer";
import { cameraFromCorners } from "./geometry/camera";
import { homographyFromCorners } from "./geometry/homography";
import { findTable } from "./table/findTable";
import { cross } from "./table/quad";
import type { Camera, ImportOptions, ImportResult, PhotoImage, TableCorners } from "./types";

/**
 * True when the corners make a strictly convex four-sided figure, turning the way a table's
 * corners turn on the screen in the order of `TableCorners`. A dragged corner can fold the
 * figure or put three corners in a line; no table looks like that.
 */
function convexClockwise(corners: TableCorners): boolean {
  let size = 0;
  for (const c of corners) size = Math.max(size, Math.abs(c.u), Math.abs(c.v), 1);
  for (let i = 0; i < 4; i++) {
    const a = corners[i] as { u: number; v: number };
    const b = corners[(i + 1) % 4] as { u: number; v: number };
    const c = corners[(i + 2) % 4] as { u: number; v: number };
    // Negative for a turn the table's way (v grows downwards); clearly away from zero.
    const turn = cross({ x: a.u, y: a.v }, { x: b.u, y: b.v }, { x: c.u, y: c.v });
    if (!(turn < -MIN_TURN * size * size)) return false;
  }
  return true;
}

/** Smallest turn at a corner, as a share of the square of the photo's size (a near-straight corner). */
const MIN_TURN = 1e-4;

type Timed = <T>(name: string, work: () => T) => T;

/** Clocked work: each stage's time goes into `timingsMs` when a clock is given. */
function timer(clock: (() => number) | undefined): {
  timingsMs: Record<string, number>;
  timed: Timed;
} {
  const timingsMs: Record<string, number> = {};
  const timed: Timed = (name, work) => {
    if (!clock) return work();
    const start = clock();
    const out = work();
    timingsMs[name] = clock() - start;
    return out;
  };
  return { timingsMs, timed };
}

/** Steps 1 and 2: the corners and the camera, or the problem that stops the import. */
function locate(
  image: PhotoImage,
  table: TableSpec,
  options: ImportOptions,
  timed: Timed,
  timingsMs: Record<string, number>,
):
  | { ok: true; corners: TableCorners; camera: Camera; cornersDetected: boolean }
  | { ok: false; result: ImportResult } {
  const empty: Layout = { balls: [] };
  const cornerHeightM = options.cornerHeightM ?? table.cushion.noseHeightM;
  const { widthM, lengthM } = table.playingArea;
  const cornersDetected = options.corners === undefined;
  if (options.corners) {
    const given = options.corners;
    const camera = timed("camera", () => {
      if (!convexClockwise(given)) return undefined;
      const h = homographyFromCorners(given, widthM, lengthM);
      return h ? cameraFromCorners(h, image.widthPx, image.heightPx, cornerHeightM) : undefined;
    });
    if (!camera) {
      return {
        ok: false,
        result: {
          problem: "corners-invalid",
          corners: given,
          layout: empty,
          diagnostics: { cornersDetected, timingsMs },
        },
      };
    }
    return { ok: true, corners: given, camera, cornersDetected };
  }
  const found = timed("table", () => findTable(image, table, cornerHeightM, options.cropped));
  if (!found) {
    return {
      ok: false,
      result: {
        problem: "table-not-found",
        layout: empty,
        diagnostics: { cornersDetected, timingsMs },
      },
    };
  }
  return { ok: true, corners: found.corners, camera: found.camera, cornersDetected };
}

/**
 * One photo to a layout of balls.
 *
 * 1. The table: its four corners, given by the person or found from the cloth.
 * 2. The camera behind those corners, which are at the height of the cushion noses.
 * 3. The balls, each with a kind and a confidence.
 * 4. Sanity: balls kept inside the cushions and apart, duplicate identities resolved by
 *    confidence (`sanitizeLayout` from `@baize/tables`, the same rules the editor uses).
 *
 * The photo is only read. Nothing here keeps a reference to it after returning.
 *
 * This one finds the balls with the hand-written finder (`findBalls`).
 *
 * `now` supplies a clock for the timings (for example `() => performance.now()`); without it
 * the timings are left empty, which keeps this function free of any global.
 */
export function importPhoto(
  image: PhotoImage,
  table: TableSpec,
  ballSet: BallSetSpec,
  options: ImportOptions & { now?: () => number } = {},
): ImportResult {
  const { timingsMs, timed } = timer(options.now);
  const where = locate(image, table, options, timed, timingsMs);
  if (!where.ok) return where.result;
  const { corners, camera, cornersDetected } = where;
  const cornerHeightM = options.cornerHeightM ?? table.cushion.noseHeightM;
  const balls = timed("balls", () => findBalls(image, table, ballSet, camera, cornerHeightM));
  const clean = timed("sanity", () => sanitizeLayout({ balls }, table, ballSet));
  return {
    corners,
    layout: clean.layout,
    diagnostics: { cornersDetected, camera, timingsMs, ballFinder: "hand-written" },
  };
}

/**
 * As `importPhoto`, with the balls found by a trained detector (`detector`, which runs the
 * model; see balls/detector.ts) on the part of the photo around the table, then placed and
 * named as the hand-written finder's are. When there is no detector, or it fails, the
 * hand-written finder is used instead and `diagnostics.detectorProblem` says why.
 *
 * `detector` may be a promise of one that is still loading: it is waited for only once the
 * table has been found, so that loading overlaps that search. A promise that rejects (for
 * example on a time limit the caller sets) leaves the hand-written finder, with its reason.
 *
 * With `options.namer` (balls/namer.ts), the detected balls of a set it knows are named by it, and
 * what it takes for no ball is left out; if it fails, they are named from their colours.
 */
export async function importPhotoWithDetector(
  image: PhotoImage,
  table: TableSpec,
  ballSet: BallSetSpec,
  detector: BallDetector | PromiseLike<BallDetector | undefined> | undefined,
  options: ImportOptions & {
    now?: () => number;
    minScore?: number;
    /** Names the detected balls, for the ball sets it knows; may still be loading. */
    namer?: BallNamer | PromiseLike<BallNamer | undefined> | undefined;
  } = {},
): Promise<ImportResult> {
  const clock = options.now;
  const { timingsMs, timed } = timer(clock);
  const where = locate(image, table, options, timed, timingsMs);
  if (!where.ok) return where.result;
  const { corners, camera, cornersDetected } = where;
  const cornerHeightM = options.cornerHeightM ?? table.cushion.noseHeightM;

  let balls: LayoutBall[] | undefined;
  let detectorProblem: string | undefined;
  let namedBy: "namer" | "colours" = "colours";
  let namerProblem: string | undefined;
  const problemOf = (e: unknown, fallback: string): string =>
    e instanceof Error && e.message ? e.message : fallback;
  let run: BallDetector | undefined;
  if (typeof detector === "function") {
    run = detector;
  } else if (detector) {
    const waitStart = clock?.();
    try {
      run = await detector;
    } catch (e) {
      detectorProblem = problemOf(e, "the detector could not be loaded");
    }
    if (waitStart !== undefined && clock) timingsMs.detectorWait = clock() - waitStart;
  }
  if (run) {
    const runner = run;
    try {
      const crop = tableCrop(image, table, camera, cornerHeightM);
      const { input, scale } = timed("detectorInput", () => detectorInput(image, crop));
      const start = clock?.();
      const output = await runner(input);
      if (start !== undefined && clock) timingsMs.detector = clock() - start;
      const found = timed("detectorOutput", () =>
        decodeDetections(output, crop, scale, options.minScore),
      );
      if (options.namer && namerKnows(ballSet)) {
        const naming = clock?.();
        try {
          const namer = await options.namer;
          if (!namer) throw new Error("no namer");
          balls = await placeAndNameBalls(image, table, ballSet, camera, found, namer);
          namedBy = "namer";
        } catch (e) {
          namerProblem = problemOf(e, "the namer failed");
        }
        if (naming !== undefined && clock) timingsMs.naming = clock() - naming;
      }
      balls ??= timed("balls", () => placeDetectedBalls(image, table, ballSet, camera, found));
    } catch (e) {
      detectorProblem = problemOf(e, "the detector failed");
    }
  } else {
    detectorProblem ??= "no detector";
  }
  const ballFinder = balls ? "detector" : "hand-written";
  balls ??= timed("balls", () => findBalls(image, table, ballSet, camera, cornerHeightM));
  const placed = balls;
  const clean = timed("sanity", () => sanitizeLayout({ balls: placed }, table, ballSet));
  return {
    corners,
    layout: clean.layout,
    diagnostics: {
      cornersDetected,
      camera,
      timingsMs,
      ballFinder,
      ...(detectorProblem ? { detectorProblem } : {}),
      namedBy,
      ...(namerProblem ? { namerProblem } : {}),
    },
  };
}
