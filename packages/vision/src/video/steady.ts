import { apparentRadiusPx, projectPoint } from "../geometry/camera";
import { tableToImage } from "../geometry/homography";
import { multiply3 } from "../geometry/linear";
import type { TableSpec } from "@baize/tables";
import type { Camera, ImagePoint, Mat3, PhotoImage } from "../types";

/**
 * Following a camera that is not quite still (task 7.13): a phone held in the hand moves by a
 * few pixels from frame to frame and drifts by more over a clip, which is enough to make every
 * ball look as if it had moved when a frame is compared with the first one.
 *
 * For every frame this finds how the camera has turned and shifted since the first frame, by
 * comparing brightness directly at a few thousand pixels where the first picture has an edge
 * (rails, sights, pockets, cushion lines, balls at rest), coarse to fine. Only the table and its
 * rails are used: they lie close to one plane, whose place in front of the camera is known from
 * the corners, so a turn and a shift say where every pixel of it goes, while the room behind the
 * table moves differently. Balls that roll, a cue or an arm do not follow the table and are given
 * next to no weight. A change in exposure is part of the fit (one gain and one offset).
 *
 * A turn and a shift are six numbers. The homography they make has eight, and fitting those
 * freely goes wrong where only a few long edges are in view: along an edge nothing holds it. For
 * the same reason the camera is taken to move little from one frame to the next, which decides
 * only what the picture leaves open.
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
/** The bed starts this far inside the noses, metres: the noses themselves are held to. */
const BED_INSET_M = 0.03;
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
/**
 * ... or, with someone standing in front, when nearly all agrees in this share of the cells of a
 * grid over the table that have edges in them.
 */
const CELLS = 4;
const FREE_CELLS = 0.3;
const FREE_AGREEING = 0.75;
/** ... at a contrast between these times that of the first frame. */
const LEAST_GAIN = 0.4;
const MOST_GAIN = 2.5;
/** "Agrees": the difference is less than this share of what a one-pixel error would make. */
const AGREE_PX = 0.6;

/**
 * How far a hand moves a phone between frames, and from where it started: shifts in metres,
 * turns in radians. Generous: only directions the picture says nothing about are held by them.
 */
const FRAME_SHIFT_M = 0.004;
const FRAME_TURN = 0.004;
const TOTAL_SHIFT_M = 0.08;
const TOTAL_TURN = 0.08;
/** Neighbouring edge pixels err together: this many of them say as much as one. */
const ALIKE = 40;

interface Level {
  readonly width: number;
  readonly height: number;
  readonly grey: Float32Array;
}

/** The edge pixels of one level of the first frame, and how each reacts to the camera's movement. */
interface Template {
  readonly n: number;
  readonly u: Float64Array;
  readonly v: Float64Array;
  readonly value: Float64Array;
  readonly gradient: Float64Array;
  /** 6 numbers per pixel: the change of brightness with each number of the `Motion`. */
  readonly jacobian: Float64Array;
  /** The box round the pixels, for judging how much a step moves the picture. */
  readonly box: { u0: number; v0: number; u1: number; v1: number };
}

/** A shift of the camera, metres, and a turn, radians, in the first frame's camera axes. */
type Motion = readonly [number, number, number, number, number, number];
const STILL: Motion = [0, 0, 0, 0, 0, 0];

/** The first frame's camera and the plane of the noses in its axes: `normal . p = distance`. */
interface Plane {
  readonly focalPx: number;
  readonly centre: ImagePoint;
  readonly normal: readonly [number, number, number];
  readonly distance: number;
}

function planeOf(camera: Camera, heightM: number): Plane {
  const r = camera.rotation;
  return {
    focalPx: camera.focalPx,
    centre: camera.centre,
    normal: [r[2], r[5], r[8]],
    distance: heightM - camera.position.z,
  };
}

/** Where the plane's pixels go when the camera moves: K (R + t n' / d) K^-1. */
function homographyOf(m: Motion, plane: Plane): Mat3 {
  const [tx, ty, tz, wx, wy, wz] = m;
  const angle = Math.hypot(wx, wy, wz);
  const a = angle > 1e-9 ? Math.sin(angle) / angle : 1;
  const b = angle > 1e-9 ? (1 - Math.cos(angle)) / (angle * angle) : 0.5;
  const c = Math.cos(angle);
  const turn: Mat3 = [
    c + b * wx * wx,
    b * wx * wy - a * wz,
    b * wx * wz + a * wy,
    b * wx * wy + a * wz,
    c + b * wy * wy,
    b * wy * wz - a * wx,
    b * wx * wz - a * wy,
    b * wy * wz + a * wx,
    c + b * wz * wz,
  ];
  const [nx, ny, nz] = plane.normal.map((n) => n / plane.distance) as [number, number, number];
  const moved: Mat3 = [
    turn[0] + tx * nx,
    turn[1] + tx * ny,
    turn[2] + tx * nz,
    turn[3] + ty * nx,
    turn[4] + ty * ny,
    turn[5] + ty * nz,
    turn[6] + tz * nx,
    turn[7] + tz * ny,
    turn[8] + tz * nz,
  ];
  const { focalPx: f, centre } = plane;
  const k: Mat3 = [f, 0, centre.u, 0, f, centre.v, 0, 0, 1];
  const back: Mat3 = [1 / f, 0, -centre.u / f, 0, 1 / f, -centre.v / f, 0, 0, 1];
  const h = multiply3(k, multiply3(moved, back));
  return h.map((x) => x / h[8]) as unknown as Mat3;
}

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

/** The part of the picture that is the table, in the pixels of a level. */
interface Region {
  /** The table with its rails. */
  readonly polygon: readonly ImagePoint[];
  /** The bed, a little inside the noses: only balls are seen there, or things that will move. */
  readonly bed: readonly ImagePoint[];
  readonly balls: readonly { readonly u: number; readonly v: number; readonly r: number }[];
}

const isTable = (use: Region, u: number, v: number): boolean =>
  inside(use.polygon, u, v) &&
  (!inside(use.bed, u, v) || use.balls.some((b) => Math.hypot(b.u - u, b.v - v) <= b.r));

function template(
  level: Level,
  /** The level's pixels are this many of the frame's. */
  size: number,
  use: Region,
  plane: Plane,
): Template | undefined {
  const { polygon } = use;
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
      if (g < LEAST_GRADIENT || !isTable(use, i + 0.5, j + 0.5)) continue;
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
  const t: Template = {
    n,
    u: new Float64Array(n),
    v: new Float64Array(n),
    value: new Float64Array(n),
    gradient: new Float64Array(n),
    jacobian: new Float64Array(6 * n),
    box: { u0, v0, u1, v1 },
  };
  const f = plane.focalPx / size;
  chosen.forEach((p, k) => {
    const i = p % width;
    const j = (p - i) / width;
    const gu = ((grey[p + 1] as number) - (grey[p - 1] as number)) / 2;
    const gv = ((grey[p + width] as number) - (grey[p - width] as number)) / 2;
    t.u[k] = i + 0.5;
    t.v[k] = j + 0.5;
    t.value[k] = grey[p] as number;
    t.gradient[k] = Math.hypot(gu, gv);
    // Where the pixel goes when the camera's axes shift by t and turn by w: the usual motion
    // field of a point at this depth.
    const x = (i + 0.5 - plane.centre.u / size) / f;
    const y = (j + 0.5 - plane.centre.v / size) / f;
    const { normal } = plane;
    const inverseDepth = (normal[0] * x + normal[1] * y + normal[2]) / plane.distance;
    const J = [
      f * inverseDepth * gu,
      f * inverseDepth * gv,
      -f * inverseDepth * (x * gu + y * gv),
      -f * (x * y * gu + (1 + y * y) * gv),
      f * ((1 + x * x) * gu + x * y * gv),
      f * (x * gv - y * gu),
    ];
    for (let c = 0; c < 6; c++) t.jacobian[6 * k + c] = J[c] as number;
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
  motion: Motion;
  agreeing: number;
}

/**
 * How far each edge pixel of the first frame is from what this one shows there, with the
 * camera moved by `h`: into `residual`, with `used` 1 where the frame reaches. Returns how many.
 */
function compare(
  t: Template,
  { width, height, grey }: Level,
  h: Mat3,
  gain: number,
  offset: number,
  residual: Float64Array,
  used: Uint8Array,
): number {
  const { n, u, v, value } = t;
  let count = 0;
  for (let i = 0; i < n; i++) {
    const x = u[i] as number;
    const y = v[i] as number;
    const w = h[6] * x + h[7] * y + h[8];
    const fu = (h[0] * x + h[1] * y + h[2]) / w - 0.5;
    const fv = (h[3] * x + h[4] * y + h[5]) / w - 0.5;
    const c = Math.floor(fu);
    const r = Math.floor(fv);
    if (!(w > 0) || c < 0 || r < 0 || c >= width - 1 || r >= height - 1) {
      used[i] = 0;
      continue;
    }
    const a = fu - c;
    const b = fv - r;
    const p = r * width + c;
    const s =
      (1 - b) * ((1 - a) * (grey[p] as number) + a * (grey[p + 1] as number)) +
      b * ((1 - a) * (grey[p + width] as number) + a * (grey[p + width + 1] as number));
    residual[i] = s - gain * (value[i] as number) - offset;
    used[i] = 1;
    count++;
  }
  return count;
}

/** The difference that still counts as agreeing, for an edge of this strength. */
const agreeLimit = (gradient: number): number => Math.max(LEAST_SCALE * 2, AGREE_PX * gradient);

/**
 * Whether the camera is still where `h` says, seen past someone who stands in front of the table:
 * they can hide most of its edges, near the camera most of all, and then no movement can be
 * fitted. What they leave free agrees nearly everywhere, as a wrong place never does.
 */
function standsStill(t: Template, level: Level, h: Mat3): boolean {
  const { n, u, v, gradient, box } = t;
  const residual = new Float64Array(n);
  const used = new Uint8Array(n);
  const count = compare(t, level, h, 1, 0, residual, used);
  const cells = Array.from({ length: CELLS * CELLS }, () => ({ n: 0, agreeing: 0 }));
  const place = (x: number, from: number, to: number) =>
    Math.max(0, Math.min(CELLS - 1, Math.floor((CELLS * (x - from)) / (to - from))));
  for (let i = 0; i < n; i++) {
    if (used[i] === 0) continue;
    const row = place(v[i] as number, box.v0, box.v1);
    const cell = cells[CELLS * row + place(u[i] as number, box.u0, box.u1)] as (typeof cells)[0];
    cell.n++;
    if (Math.abs(residual[i] as number) <= agreeLimit(gradient[i] as number)) cell.agreeing++;
  }
  const counted = cells.filter((c) => c.n >= count / (4 * CELLS * CELLS));
  const free = counted.filter((c) => c.agreeing >= FREE_AGREEING * c.n);
  return count > 0 && free.length >= FREE_CELLS * counted.length;
}

/** Moves `start` so that the template lands on the same brightness in the frame's level. */
function align(
  t: Template,
  level: Level,
  k: number,
  start: Motion,
  last: Motion,
  plane: Plane,
): Fit | undefined {
  const { n, value, gradient, jacobian, box } = t;
  let motion = start;
  let h = atLevel(homographyOf(motion, plane), k);
  const residual = new Float64Array(n);
  const used = new Uint8Array(n);
  let gain = 1;
  let offset = 0;
  const measure = (): number => compare(t, level, h, gain, offset, residual, used);
  const usual = (count: number): number => {
    const a = new Float64Array(count);
    let m = 0;
    for (let i = 0; i < n; i++) if (used[i] === 1) a[m++] = Math.abs(residual[i] as number);
    a.sort();
    return Math.max(LEAST_SCALE, 1.4826 * (a[count >> 1] as number));
  };
  // Six numbers of the motion, the gain and the offset.
  const M = 8;
  for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
    const count = measure();
    if (count < 4 * M) return undefined;
    const scale = usual(count);
    const c = OUTLIER_SCALE * scale;
    const A = new Float64Array(M * M);
    const g = new Float64Array(M);
    const row = new Float64Array(M);
    for (let i = 0; i < n; i++) {
      if (used[i] === 0) continue;
      const r = residual[i] as number;
      const q = 1 + (r / c) * (r / c);
      const w = 1 / (q * q);
      for (let a = 0; a < 6; a++) row[a] = gain * (jacobian[6 * i + a] as number);
      row[6] = -(value[i] as number);
      row[7] = -100;
      for (let a = 0; a < M; a++) {
        const wa = w * (row[a] as number);
        g[a] = (g[a] as number) - wa * r;
        for (let b = 0; b <= a; b++) {
          A[a * M + b] = (A[a * M + b] as number) + wa * (row[b] as number);
        }
      }
    }
    // What a hand does, in the units of the brightness error.
    for (let a = 0; a < 6; a++) {
      const perFrame = ((a < 3 ? FRAME_SHIFT_M : FRAME_TURN) / scale) ** 2;
      const total = ((a < 3 ? TOTAL_SHIFT_M : TOTAL_TURN) / scale) ** 2;
      const m = motion[a] as number;
      A[a * M + a] = (A[a * M + a] as number) + ALIKE / perFrame + ALIKE / total;
      g[a] =
        (g[a] as number) - (ALIKE * (m - (last[a] as number))) / perFrame - (ALIKE * m) / total;
    }
    for (let a = 6; a < M; a++) A[a * M + a] = (A[a * M + a] as number) * (1 + 1e-6) + 1e-6;
    const d = solveSymmetric(A, g, M);
    if (!d) return undefined;
    motion = motion.map((x, a) => x + (d[a] as number)) as unknown as Motion;
    gain += d[6] as number;
    offset += 100 * (d[7] as number);
    const next = atLevel(homographyOf(motion, plane), k);
    if (!next.every(Number.isFinite)) return undefined;
    let moved = 0;
    for (const x of [box.u0, box.u1]) {
      for (const y of [box.v0, box.v1]) {
        const p = tableToImage(h, { x, y });
        const q = tableToImage(next, { x, y });
        moved = Math.max(moved, Math.hypot(q.u - p.u, q.v - p.v));
      }
    }
    h = next;
    if (moved < SETTLED_PX) break;
  }
  const count = measure();
  // A frame that has nothing of the first one in it is "explained" best by no contrast at all.
  if (count < 4 * M || gain < LEAST_GAIN || gain > MOST_GAIN) return undefined;
  let agreeing = 0;
  for (let i = 0; i < n; i++) {
    if (used[i] === 0) continue;
    if (Math.abs(residual[i] as number) <= agreeLimit(gradient[i] as number)) agreeing++;
  }
  return { motion, agreeing: agreeing / count };
}

/**
 * Follows the table from the first frame (`first`), whose camera is given. `balls` are the balls
 * on it: inside the cushions only they are held to, because a cue or a hand over the cloth on
 * that frame will be elsewhere on the next.
 */
export function createSteady(
  first: PhotoImage,
  table: TableSpec,
  camera: Camera,
  balls: readonly { readonly x: number; readonly y: number; readonly radiusM: number }[],
): Steady {
  const { widthM: W, lengthM: L } = table.playingArea;
  const z = table.cushion.noseHeightM;
  // An outline in short steps: with the camera low over a rail its corners can lie behind it.
  const outline = (grow: number): ImagePoint[] => {
    const ring = [
      { x: -grow, y: -grow },
      { x: W + grow, y: -grow },
      { x: W + grow, y: L + grow },
      { x: -grow, y: L + grow },
    ];
    return ring.flatMap((a, i) => {
      const b = ring[(i + 1) % 4] as { x: number; y: number };
      return Array.from({ length: 8 }, (_, s) =>
        projectPoint(camera, {
          x: a.x + ((b.x - a.x) * s) / 8,
          y: a.y + ((b.y - a.y) * s) / 8,
          z,
        }),
      ).filter((p) => p !== undefined);
    });
  };
  const polygon = outline(RAIL_M);
  const bed = outline(-BED_INSET_M);
  const discs = balls.flatMap((b) => {
    const at = { x: b.x, y: b.y, z: b.radiusM };
    const c = projectPoint(camera, at);
    const r = apparentRadiusPx(camera, at, b.radiusM);
    return c && r ? [{ u: c.u, v: c.v, r: 1.2 * r }] : [];
  });
  const plane = planeOf(camera, z);
  const templates = pyramid(first).map((level, k) =>
    template(
      level,
      1 << k,
      {
        polygon: polygon.map((p) => ({ u: p.u / (1 << k), v: p.v / (1 << k) })),
        bed: bed.map((p) => ({ u: p.u / (1 << k), v: p.v / (1 << k) })),
        balls: discs.map((d) => ({ u: d.u / (1 << k), v: d.v / (1 << k), r: d.r / (1 << k) })),
      },
      plane,
    ),
  );
  let last = STILL;
  return {
    follow(image) {
      const levels = pyramid(image);
      let motion = last;
      let agreeing = 0;
      for (let k = templates.length - 1; k >= 0; k--) {
        const t = templates[k];
        const level = levels[k];
        if (!t || !level) continue;
        const fit = align(t, level, k, motion, last, plane);
        if (!fit) {
          agreeing = 0;
          continue;
        }
        ({ motion, agreeing } = fit);
      }
      let sure = agreeing >= LEAST_AGREEING;
      if (sure) last = motion;
      const toFrame = homographyOf(last, plane);
      const [t] = templates;
      const [level] = levels;
      if (!sure && t && level) sure = standsStill(t, level, toFrame);
      return { toFrame, sure };
    },
  };
}
