import { cameraFromHomography, projectPoint } from "../geometry/camera";
import { homographyFromCorners, tableToImage } from "../geometry/homography";
import type { Camera, ImagePoint, TableCorners } from "../types";
import { meetOf, supportOf } from "./outlineLines";
import type { EdgeLine } from "./outlineLines";
import { clipToRect, polygonArea } from "./quad";
import type { Pt } from "./quad";

/** What is known about the table while its outline is being looked for, metres. */
export interface OutlineShape {
  /** Width and length of the cloth out to the rails. */
  widthM: number;
  lengthM: number;
  /** How deep the cushion tops are: beyond the outline by this much there is only rail. */
  depthM: number;
}

export interface ChosenQuad {
  /** Going round clockwise on the screen; side i runs from corner i to corner i + 1. */
  corners: Pt[];
  /** See `scoreOf`: about 2.5 for a perfect outline. */
  score: number;
}

/** The cloth out to the rails covers at least this share of the picture. */
const MIN_AREA_SHARE = 0.04;
/** Ends of a side left out when its edge is judged: pockets are there. */
const TRIM = 0.06;
/** At least this share of a side has to be inside the picture. */
const MIN_IN_VIEW = 0.25;
/** At least this share of what is seen of every side has an edge of the cloth along it. */
const MIN_SIDE = 0.25;
const MIN_MEAN = 0.45;
/** How many of the best combinations by their edges alone are judged fully. */
const JUDGED = 150;
/** A side shorter than this, or with less of it in view, cannot be judged, working pixels. */
const MIN_SIDE_PX = 12;
/** Sine of the least turn between neighbouring sides: flatter corners are no table's. */
const MIN_TURN = 0.05;
/** The outline holds at least this share of the cloth it is meant to enclose. */
const MIN_HELD = 0.6;
/** At least this share of the inside is cloth (the rest is balls, glare and hands). */
const MIN_INSIDE = 0.5;
/** Points along each direction at which the inside is sampled. */
const GRID = 24;
/** The focal length usually lies within a factor of e^0.8 of this share of the longer side. */
const USUAL_FOCAL = 0.9;
const FOCAL_ROOM = 0.8;
/** Farther than this from a rectangle of the table's proportions, it is something else. */
const MAX_MISFIT = 0.1;

/** The part of the segment from a to b inside the picture, as shares along it. */
function inView(a: Pt, b: Pt, width: number, height: number): [number, number] | undefined {
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number): boolean => {
    // Keep t with p * t <= q.
    if (p === 0) return q >= 0;
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    return t0 < t1;
  };
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return clip(-dx, a.x - 1) &&
    clip(dx, width - 1 - a.x) &&
    clip(-dy, a.y - 1) &&
    clip(dy, height - 1 - a.y)
    ? [t0, t1]
    : undefined;
}

/** A quadrilateral read as the picture of a rectangle of the table's shape. */
export interface ShapeFit {
  /** Typical distance of its corners from that rectangle's, as a share of a side (0 is exact). */
  misfit: number;
  /** Focal length as a share of the picture's longer side. */
  focal: number;
  /** 0: sides 0 and 2 are the short ones; 1: sides 1 and 3 are. */
  start: number;
  camera: Camera;
}

/**
 * How far a quadrilateral is from the picture of a rectangle of the table's shape (0 is exact).
 * The lens is taken to look at the middle of the picture.
 */
export function shapeMisfit(
  corners: readonly Pt[],
  shape: OutlineShape,
  width: number,
  height: number,
): ShapeFit | undefined {
  let size = 0;
  for (let i = 0; i < 4; i++) {
    const a = corners[i] as Pt;
    const b = corners[(i + 1) % 4] as Pt;
    size += Math.hypot(a.x - b.x, a.y - b.y) / 4;
  }
  let best: ShapeFit | undefined;
  for (const start of [0, 1]) {
    const c = [0, 1, 2, 3].map((k) => {
      // The corners go clockwise on the screen; a table seen from above goes the other way.
      const p = corners[(start + 7 - k) % 4] as Pt;
      return { u: p.x, v: p.y };
    }) as unknown as TableCorners;
    const h = homographyFromCorners(c, shape.widthM, shape.lengthM);
    const camera = h ? cameraFromHomography(h, width, height) : undefined;
    if (!camera) continue;
    const at = [
      { x: 0, y: 0 },
      { x: shape.widthM, y: 0 },
      { x: shape.widthM, y: shape.lengthM },
      { x: 0, y: shape.lengthM },
    ].map((p) => projectPoint(camera, { ...p, z: 0 }));
    let sum = 0;
    at.forEach((p, i) => {
      const q = c[i] as ImagePoint;
      sum += p ? (p.u - q.u) ** 2 + (p.v - q.v) ** 2 : Number.POSITIVE_INFINITY;
    });
    const misfit = Math.sqrt(sum / 4) / size;
    const focal = camera.focalPx / Math.max(width, height);
    if (!best || misfit < best.misfit) best = { misfit, focal, start, camera };
  }
  return best;
}

/**
 * As `shapeMisfit`, for a lens that looks at a point `off` pixels to one side of the middle of
 * the picture, above it or below it: the best of the four.
 */
export function shapeMisfitOffCentre(
  corners: readonly Pt[],
  shape: OutlineShape,
  width: number,
  height: number,
  off: number,
): ShapeFit | undefined {
  let best: ShapeFit | undefined;
  for (const [dx, dy] of [
    [off, 0],
    [-off, 0],
    [0, off],
    [0, -off],
  ] as const) {
    const moved = corners.map((p) => ({ x: p.x + dx, y: p.y + dy }));
    const fit = shapeMisfit(moved, shape, width, height);
    if (fit && (!best || fit.misfit < best.misfit)) best = fit;
  }
  return best;
}

interface Combination {
  corners: Pt[];
  /** Share of the sides in view with an edge along them: over all four, and the worst. */
  mean: number;
  min: number;
}

/** The pixels of cloth an outline is meant to enclose: those in the middle, or a sample of all. */
function clothToHold(mask: Uint8Array, width: number, height: number): Pt[] {
  const sample = (margin: number, step: number): Pt[] => {
    const out: Pt[] = [];
    for (let y = Math.floor(margin * height); y < (1 - margin) * height; y += step) {
      for (let x = Math.floor(margin * width); x < (1 - margin) * width; x += step) {
        if (mask[y * width + x] === 1) out.push({ x, y });
      }
    }
    return out;
  };
  const middle = sample(0.3, 6);
  return middle.length >= 40 ? middle : sample(0, 8);
}

/** True when a point is outside a line by more than `room`. */
function beyondLine(line: EdgeLine, p: Pt, room: number): boolean {
  return line.nx * p.x + line.ny * p.y > line.c + room;
}

/** How well four lines are seen as the sides of an outline, or undefined when they are not. */
function sidesSeen(
  four: readonly EdgeLine[],
  corners: readonly Pt[],
  width: number,
  height: number,
  reach: number,
): { mean: number; min: number } | undefined {
  let mean = 0;
  let min = 1;
  for (let m = 0; m < 4; m++) {
    const a = corners[m] as Pt;
    const b = corners[(m + 1) % 4] as Pt;
    const seen = inView(a, b, width, height);
    if (!seen || seen[1] - seen[0] < MIN_IN_VIEW) return undefined;
    if ((seen[1] - seen[0]) * Math.hypot(b.x - a.x, b.y - a.y) < MIN_SIDE_PX) return undefined;
    const along = (t: number): Pt => ({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
    const from = along(Math.max(TRIM, seen[0]));
    const to = along(Math.min(1 - TRIM, seen[1]));
    const support = supportOf(four[m] as EdgeLine, from, to, reach);
    mean += support / 4;
    min = Math.min(min, support);
  }
  return min >= MIN_SIDE && mean >= MIN_MEAN ? { mean, min } : undefined;
}

/** Every four lines that enclose the cloth with it on their inner side, the best seen first. */
function combinations(
  lines: readonly EdgeLine[],
  mask: Uint8Array,
  width: number,
  height: number,
  reach: number,
): Combination[] {
  const sorted = [...lines].sort((p, q) => Math.atan2(p.ny, p.nx) - Math.atan2(q.ny, q.nx));
  const n = sorted.length;
  // Where line i meets line j, for each j that can be the next side after i.
  const meets = sorted.flatMap((p) =>
    sorted.map((q) => (p.nx * q.ny - p.ny * q.nx > MIN_TURN ? meetOf(p, q) : undefined)),
  );
  const cloth = clothToHold(mask, width, height);
  const out: Combination[] = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const ij = meets[i * n + j];
      if (!ij) continue;
      for (let k = j + 1; k < n; k++) {
        const jk = meets[j * n + k];
        if (!jk) continue;
        for (let l = k + 1; l < n; l++) {
          const kl = meets[k * n + l];
          const li = meets[l * n + i];
          if (!kl || !li) continue;
          const four = [sorted[i], sorted[j], sorted[k], sorted[l]] as EdgeLine[];
          // Side m runs from corner m to corner m + 1, so corner m is on sides m - 1 and m
          // and must be inside the other two.
          const corners = [li, ij, jk, kl];
          const closed = corners.every(
            (p, m) =>
              !beyondLine(four[(m + 1) % 4] as EdgeLine, p, 0.01) &&
              !beyondLine(four[(m + 2) % 4] as EdgeLine, p, 0.01),
          );
          if (!closed) continue;
          const seen = sidesSeen(four, corners, width, height, reach);
          if (!seen) continue;
          let held = 0;
          for (const p of cloth) if (!four.some((line) => beyondLine(line, p, 1))) held++;
          if (held >= MIN_HELD * cloth.length) out.push({ corners, ...seen });
        }
      }
    }
  }
  return out.sort((p, q) => q.mean + 0.5 * q.min - (p.mean + 0.5 * p.min));
}

/**
 * How much four sides look like the outline of a table, or undefined when they cannot be one.
 * Points are given for edges along the sides (up to 1, and half a point for the worst side)
 * and for cloth inside (up to 1), and taken for cloth just beyond the sides, where there
 * should be rail, for not fitting a rectangle of the table's shape, and for a focal length
 * far from any usual lens. The weights were set on real and rendered pictures
 * (docs/DATASETS.md, 2026-12-23).
 */
function scoreOf(
  c: Combination,
  mask: Uint8Array,
  width: number,
  height: number,
  shape: OutlineShape,
): number | undefined {
  const area = polygonArea(clipToRect(c.corners, width, height));
  if (area < MIN_AREA_SHARE * width * height) return undefined;
  const fit = shapeMisfit(c.corners, shape, width, height);
  // The outline as a unit square: which pair of sides is the long one hardly matters here.
  const h = homographyFromCorners(
    c.corners.map((p) => ({ u: p.x, v: p.y })) as unknown as TableCorners,
    1,
    1,
  );
  if (!fit || !h || fit.misfit > MAX_MISFIT) return undefined;
  /** Share of the points that are cloth, of those inside the picture. */
  const clothShare = (points: readonly Pt[]): number => {
    let seen = 0;
    let on = 0;
    for (const q of points) {
      const p = tableToImage(h, q);
      const x = Math.floor(p.u);
      const y = Math.floor(p.v);
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      seen++;
      on += mask[y * width + x] as number;
    }
    return seen > 0 ? on / seen : 0;
  };
  const steps = Array.from({ length: GRID }, (_, i) => (i + 0.5) / GRID);
  const inside = clothShare(steps.flatMap((x) => steps.map((y) => ({ x, y }))));
  if (inside < MIN_INSIDE) return undefined;
  const off = (0.8 * shape.depthM) / Math.sqrt(shape.widthM * shape.lengthM);
  const beyond = clothShare(
    steps.flatMap((t) => {
      const s = TRIM + (1 - 2 * TRIM) * t;
      return [
        { x: s, y: -off },
        { x: s, y: 1 + off },
        { x: -off, y: s },
        { x: 1 + off, y: s },
      ];
    }),
  );
  const oddLens = Math.max(0, Math.abs(Math.log(fit.focal / USUAL_FOCAL)) - FOCAL_ROOM);
  return (
    c.mean +
    0.5 * c.min +
    inside -
    0.7 * beyond -
    Math.min(1, 4 * fit.misfit) -
    0.2 * Math.min(3, oddLens)
  );
}

/**
 * The four edges that are most likely the outline of the table's cloth, out to the rails, or
 * undefined when no four of them can be.
 */
export function chooseQuad(
  lines: readonly EdgeLine[],
  mask: Uint8Array,
  width: number,
  height: number,
  reach: number,
  shape: OutlineShape,
): ChosenQuad | undefined {
  let best: ChosenQuad | undefined;
  for (const c of combinations(lines, mask, width, height, reach).slice(0, JUDGED)) {
    const score = scoreOf(c, mask, width, height, shape);
    if (score !== undefined && (!best || score > best.score)) best = { corners: c.corners, score };
  }
  return best;
}
