import { projectPoint } from "../geometry/camera";
import { tableToImage } from "../geometry/homography";
import { invert3, multiply3 } from "../geometry/linear";
import type { TableSpec } from "@baize/tables";
import type { Camera, ImagePoint, Mat3, PhotoImage } from "../types";

/**
 * Following a camera that is not quite still (task 7.13): a phone held in the hand moves by a
 * few pixels from frame to frame and drifts by more over a clip, which is enough to make every
 * ball look as if it had moved when a frame is compared with the first one.
 *
 * For every frame this finds the homography that carries the first frame's picture of the
 * table onto this frame's, by comparing brightness directly at a few thousand pixels where the
 * picture has an edge (rails, sights, pockets, cushion lines, balls at rest), coarse to fine.
 * Only the table and its rails are used: they lie close to one plane, so one homography fits
 * them whatever the hand did, while the room behind the table moves differently. Balls that
 * roll, a cue or an arm do not follow the table and are given next to no weight. A change in
 * exposure is part of the fit (one gain and one offset for the frame).
 *
 * Deterministic: no random sampling.
 */

export interface SteadyView {
  /** Pixels of the first frame to pixels of this frame. */
  readonly toFrame: Mat3;
  /** False when too little of the table matched to be believed; `toFrame` is then the last one. */
  readonly sure: boolean;
}

export interface Steady {
  /** Where the first frame's table is in this frame. Frames are given in order. */
  follow(image: PhotoImage): SteadyView;
}

/** How far beyond the noses the rails reach, metres: the part of the picture that is used. */
const RAIL_M = 0.16;
/** Pyramid levels: each has half the size of the one before (level 0 is the frame itself). */
const LEVELS = 4;
/** A level smaller than this on its shorter side is left out. */
const SMALLEST_SIDE_PX = 40;
/** Edge pixels used per level, spread over a grid of cells so that all sides of the table count. */
const PIXELS = 3600;
const GRID = 20;
/** An edge: brightness changes by at least this much per pixel. */
const LEAST_GRADIENT = 4;
const MAX_ITERATIONS = 14;
/** The fit has settled when no part of the table moves by more than this, pixels of its level. */
const SETTLED_PX = 0.01;
/** Differences beyond this many times the usual one count for next to nothing. */
const OUTLIER_SCALE = 2.5;
const LEAST_SCALE = 2;
/** The table is recognised when this share of the edge pixels agrees with the fit. */
const LEAST_AGREEING = 0.4;
/** "Agrees": the difference is less than this share of what a one-pixel error would make. */
const AGREE_PX = 0.6;

interface Level {
  readonly width: number;
  readonly height: number;
  readonly grey: Float32Array;
}

/** The edge pixels of one level of the first frame, and how each reacts to the eight parameters. */
interface Template {
  readonly n: number;
  readonly u: Float64Array;
  readonly v: Float64Array;
  readonly value: Float64Array;
  readonly gradient: Float64Array;
  /** 8 numbers per pixel: the change of brightness with each parameter of the warp. */
  readonly jacobian: Float64Array;
  /** Coordinates are centred and scaled by these before the parameters apply. */
  readonly cu: number;
  readonly cv: number;
  readonly scale: number;
}

const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

function pyramid(image: PhotoImage): Level[] {
  const { widthPx: w, heightPx: h, data } = image;
  const grey = new Float32Array(w * h);
  for (let p = 0, q = 0; p < grey.length; p++, q += 4) {
    grey[p] =
      0.299 * (data[q] as number) +
      0.587 * (data[q + 1] as number) +
      0.114 * (data[q + 2] as number);
  }
  const levels: Level[] = [{ width: w, height: h, grey }];
  while (levels.length < LEVELS) {
    const from = levels[levels.length - 1] as Level;
    const width = from.width >> 1;
    const height = from.height >> 1;
    if (Math.min(width, height) < SMALLEST_SIDE_PX) break;
    const half = new Float32Array(width * height);
    for (let j = 0; j < height; j++) {
      for (let i = 0; i < width; i++) {
        const a = 2 * j * from.width + 2 * i;
        half[j * width + i] =
          0.25 *
          ((from.grey[a] as number) +
            (from.grey[a + 1] as number) +
            (from.grey[a + from.width] as number) +
            (from.grey[a + from.width + 1] as number));
      }
    }
    levels.push({ width, height, grey: half });
  }
  return levels;
}

/** Pixel (u, v) of level 0 in the pixels of level k: pixel centres are at half-integers. */
const atLevel = (h: Mat3, k: number): Mat3 => {
  const s = 1 / (1 << k);
  return [h[0], h[1], h[2] * s, h[3], h[4], h[5] * s, h[6] / s, h[7] / s, h[8]];
};

function inside(polygon: readonly ImagePoint[], u: number, v: number): boolean {
  let within = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i] as ImagePoint;
    const b = polygon[j] as ImagePoint;
    if (a.v > v !== b.v > v && u < ((b.u - a.u) * (v - a.v)) / (b.v - a.v) + a.u) {
      within = !within;
    }
  }
  return within;
}

function template(level: Level, polygon: readonly ImagePoint[]): Template | undefined {
  const { width, height, grey } = level;
  let u0 = width;
  let u1 = 0;
  let v0 = height;
  let v1 = 0;
  for (const p of polygon) {
    u0 = Math.min(u0, p.u);
    u1 = Math.max(u1, p.u);
    v0 = Math.min(v0, p.v);
    v1 = Math.max(v1, p.v);
  }
  u0 = Math.max(2, Math.floor(u0));
  v0 = Math.max(2, Math.floor(v0));
  u1 = Math.min(width - 3, Math.ceil(u1));
  v1 = Math.min(height - 3, Math.ceil(v1));
  if (!(u1 > u0) || !(v1 > v0)) return undefined;
  // The strongest edges of every cell of a grid over the table.
  const cells: { p: number; g: number }[][] = Array.from({ length: GRID * GRID }, () => []);
  for (let j = v0; j <= v1; j++) {
    for (let i = u0; i <= u1; i++) {
      const p = j * width + i;
      const gu = ((grey[p + 1] as number) - (grey[p - 1] as number)) / 2;
      const gv = ((grey[p + width] as number) - (grey[p - width] as number)) / 2;
      const g = Math.hypot(gu, gv);
      if (g < LEAST_GRADIENT || !inside(polygon, i + 0.5, j + 0.5)) continue;
      const cu = Math.min(GRID - 1, Math.floor((GRID * (i - u0)) / (u1 - u0 + 1)));
      const cv = Math.min(GRID - 1, Math.floor((GRID * (j - v0)) / (v1 - v0 + 1)));
      (cells[cv * GRID + cu] as { p: number; g: number }[]).push({ p, g });
    }
  }
  const filled = cells.filter((c) => c.length > 0).length;
  if (filled === 0) return undefined;
  const each = Math.ceil(PIXELS / filled);
  const chosen: number[] = [];
  for (const c of cells) {
    c.sort((a, b) => b.g - a.g || a.p - b.p);
    for (const { p } of c.slice(0, each)) chosen.push(p);
  }
  const n = chosen.length;
  const cu = (u0 + u1) / 2;
  const cv = (v0 + v1) / 2;
  const scale = Math.max(u1 - u0, v1 - v0) / 2;
  const t: Template = {
    n,
    u: new Float64Array(n),
    v: new Float64Array(n),
    value: new Float64Array(n),
    gradient: new Float64Array(n),
    jacobian: new Float64Array(8 * n),
    cu,
    cv,
    scale,
  };
  chosen.forEach((p, k) => {
    const i = p % width;
    const j = (p - i) / width;
    const gu = ((grey[p + 1] as number) - (grey[p - 1] as number)) / 2;
    const gv = ((grey[p + width] as number) - (grey[p - width] as number)) / 2;
    t.u[k] = i + 0.5;
    t.v[k] = j + 0.5;
    t.value[k] = grey[p] as number;
    t.gradient[k] = Math.hypot(gu, gv);
    const x = (i + 0.5 - cu) / scale;
    const y = (j + 0.5 - cv) / scale;
    const a = gu * scale;
    const b = gv * scale;
    const s = x * a + y * b;
    const J = [a * x, a * y, a, b * x, b * y, b, -x * s, -y * s];
    for (let c = 0; c < 8; c++) t.jacobian[8 * k + c] = J[c] as number;
  });
  return t;
}

/** Solves the symmetric system in place (Cholesky); undefined when it has no clear answer. */
function solveSymmetric(a: Float64Array, b: Float64Array, n: number): Float64Array | undefined {
  for (let j = 0; j < n; j++) {
    let d = a[j * n + j] as number;
    for (let k = 0; k < j; k++) d -= (a[j * n + k] as number) ** 2;
    if (!(d > 0)) return undefined;
    const root = Math.sqrt(d);
    a[j * n + j] = root;
    for (let i = j + 1; i < n; i++) {
      let s = a[i * n + j] as number;
      for (let k = 0; k < j; k++) s -= (a[i * n + k] as number) * (a[j * n + k] as number);
      a[i * n + j] = s / root;
    }
  }
  const x = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = b[i] as number;
    for (let k = 0; k < i; k++) s -= (a[i * n + k] as number) * (x[k] as number);
    x[i] = s / (a[i * n + i] as number);
  }
  for (let i = n - 1; i >= 0; i--) {
    let s = x[i] as number;
    for (let k = i + 1; k < n; k++) s -= (a[k * n + i] as number) * (x[k] as number);
    x[i] = s / (a[i * n + i] as number);
  }
  return x;
}

interface Fit {
  h: Mat3;
  agreeing: number;
}

/** Moves `start` so that the template lands on the same brightness in the frame's level. */
function align(t: Template, level: Level, start: Mat3): Fit | undefined {
  const { width, height, grey } = level;
  const { n, u, v, value, gradient, jacobian } = t;
  let h = start;
  const residual = new Float64Array(n);
  const used = new Uint8Array(n);
  let gain = 1;
  let offset = 0;
  const measure = (): number => {
    let count = 0;
    for (let k = 0; k < n; k++) {
      const x = u[k] as number;
      const y = v[k] as number;
      const w = h[6] * x + h[7] * y + h[8];
      const fu = (h[0] * x + h[1] * y + h[2]) / w - 0.5;
      const fv = (h[3] * x + h[4] * y + h[5]) / w - 0.5;
      const i = Math.floor(fu);
      const j = Math.floor(fv);
      if (!(w > 0) || i < 0 || j < 0 || i >= width - 1 || j >= height - 1) {
        used[k] = 0;
        continue;
      }
      const a = fu - i;
      const b = fv - j;
      const p = j * width + i;
      const s =
        (1 - b) * ((1 - a) * (grey[p] as number) + a * (grey[p + 1] as number)) +
        b * ((1 - a) * (grey[p + width] as number) + a * (grey[p + width + 1] as number));
      residual[k] = s - gain * (value[k] as number) - offset;
      used[k] = 1;
      count++;
    }
    return count;
  };
  const usual = (count: number): number => {
    const a = new Float64Array(count);
    let m = 0;
    for (let k = 0; k < n; k++) if (used[k] === 1) a[m++] = Math.abs(residual[k] as number);
    a.sort();
    return Math.max(LEAST_SCALE, 1.4826 * (a[count >> 1] as number));
  };
  // Eight parameters of the warp, the gain and the offset.
  const M = 10;
  for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
    const count = measure();
    if (count < 4 * M) return undefined;
    const c = OUTLIER_SCALE * usual(count);
    const A = new Float64Array(M * M);
    const g = new Float64Array(M);
    const row = new Float64Array(M);
    for (let k = 0; k < n; k++) {
      if (used[k] === 0) continue;
      const r = residual[k] as number;
      const q = 1 + (r / c) * (r / c);
      const w = 1 / (q * q);
      for (let a = 0; a < 8; a++) row[a] = gain * (jacobian[8 * k + a] as number);
      row[8] = value[k] as number;
      row[9] = 100;
      for (let a = 0; a < M; a++) {
        const wa = w * (row[a] as number);
        g[a] = (g[a] as number) + wa * r;
        for (let b = 0; b <= a; b++) {
          A[a * M + b] = (A[a * M + b] as number) + wa * (row[b] as number);
        }
      }
    }
    for (let a = 0; a < M; a++) A[a * M + a] = (A[a * M + a] as number) * (1 + 1e-6) + 1e-6;
    const d = solveSymmetric(A, g, M);
    if (!d) return undefined;
    gain += d[8] as number;
    offset += 100 * (d[9] as number);
    // The step W is a small warp of the first frame that makes it match: first(W x) = frame(h x)
    // for every x, so first(y) = frame(h W^-1 y), and h W^-1 is the better answer.
    const { cu, cv, scale } = t;
    const step: Mat3 = [
      1 + (d[0] as number),
      d[1] as number,
      d[2] as number,
      d[3] as number,
      1 + (d[4] as number),
      d[5] as number,
      d[6] as number,
      d[7] as number,
      1,
    ];
    const norm: Mat3 = [1 / scale, 0, -cu / scale, 0, 1 / scale, -cv / scale, 0, 0, 1];
    const back: Mat3 = [scale, 0, cu, 0, scale, cv, 0, 0, 1];
    const w = multiply3(back, multiply3(step, norm));
    const undo = invert3(w);
    if (!undo) return undefined;
    const next = multiply3(h, undo);
    if (!Number.isFinite(next[8]) || Math.abs(next[8]) < 1e-9) return undefined;
    h = next.map((x) => x / next[8]) as unknown as Mat3;
    let moved = 0;
    for (const [x, y] of [
      [cu - scale, cv - scale],
      [cu + scale, cv - scale],
      [cu + scale, cv + scale],
      [cu - scale, cv + scale],
    ] as const) {
      const q = tableToImage(w, { x, y });
      moved = Math.max(moved, Math.hypot(q.u - x, q.v - y));
    }
    if (moved < SETTLED_PX) break;
  }
  const count = measure();
  if (count < 4 * M) return undefined;
  let agreeing = 0;
  for (let k = 0; k < n; k++) {
    if (used[k] === 0) continue;
    const limit = Math.max(LEAST_SCALE * 2, AGREE_PX * (gradient[k] as number));
    if (Math.abs(residual[k] as number) <= limit) agreeing++;
  }
  return { h, agreeing: agreeing / count };
}

/** Follows the table from the first frame (`first`), whose camera is given. */
export function createSteady(first: PhotoImage, table: TableSpec, camera: Camera): Steady {
  const { widthM: W, lengthM: L } = table.playingArea;
  const z = table.cushion.noseHeightM;
  const polygon: ImagePoint[] = [];
  // The table and its rails, side by side in short steps: with the camera low over a rail the
  // outer corners can lie behind it.
  const g = RAIL_M;
  const ring = [
    { x: -g, y: -g },
    { x: W + g, y: -g },
    { x: W + g, y: L + g },
    { x: -g, y: L + g },
  ];
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % 4] as { x: number; y: number };
    for (let s = 0; s < 8; s++) {
      const p = projectPoint(camera, {
        x: a.x + ((b.x - a.x) * s) / 8,
        y: a.y + ((b.y - a.y) * s) / 8,
        z,
      });
      if (p) polygon.push(p);
    }
  });
  const templates = pyramid(first).map((level, k) =>
    template(
      level,
      polygon.map((p) => ({ u: p.u / (1 << k), v: p.v / (1 << k) })),
    ),
  );
  let last: Mat3 = IDENTITY;
  return {
    follow(image) {
      const levels = pyramid(image);
      let h = last;
      let agreeing = 0;
      for (let k = templates.length - 1; k >= 0; k--) {
        const t = templates[k];
        const level = levels[k];
        if (!t || !level) continue;
        const fit = align(t, level, atLevel(h, k));
        if (!fit) {
          agreeing = 0;
          continue;
        }
        // Back to level 0.
        const s = 1 << k;
        const f = fit.h;
        h = [f[0], f[1], f[2] * s, f[3], f[4], f[5] * s, f[6] / s, f[7] / s, f[8]];
        agreeing = fit.agreeing;
      }
      if (agreeing < LEAST_AGREEING) return { toFrame: last, sure: false };
      last = h;
      return { toFrame: h, sure: true };
    },
  };
}
