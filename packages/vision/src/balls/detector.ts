import { POOL_SIGHT_SETBACK_M } from "@baize/tables";
import type { TableSpec } from "@baize/tables";
import { projectPoint } from "../geometry/camera";
import type { Camera, PhotoImage } from "../types";

/**
 * The trained ball detector's side of the photo import: what goes into the model and what
 * comes out of it. Running the model is not done here (this package reaches nothing outside
 * the pixels it is given); the caller supplies a `BallDetector` that runs it, which in the
 * web app is ONNX Runtime Web in the analysis worker (task 5.13, docs/DATASETS.md).
 *
 * The model is a YOLOX-Nano with one class, "ball", trained on pictures cropped to the table.
 * Its input is 1 x 3 x S x S float32 (S = 960): the picture resized to fit S by S keeping its
 * shape, top-left aligned, the rest grey 114, RGB, divided by 255, then normalised with the
 * ImageNet means and deviations. Its output is N rows of six: centre x, centre y, width,
 * height (input pixels), objectness, ball score. It gives positions only; the balls are named
 * by a second model (namer.ts) or from their colours, as the hand-written finder's are.
 */

/** Side of the model's square input, pixels. */
export const DETECTOR_INPUT_SIDE = 960;
/** Lowest score (objectness x ball score) kept. Tuned on pix2pockets (docs/DATASETS.md). */
export const DETECTOR_MIN_SCORE = 0.4;
/** Two boxes overlapping more than this (intersection over union) are one ball. */
export const DETECTOR_NMS_IOU = 0.45;
/** Values per output row. */
const ROW = 6;
/** Grey of the padding, as in training (YOLOX's `preproc`). */
const PAD = 114;
const MEAN = [0.485, 0.456, 0.406] as const;
const STD = [0.229, 0.224, 0.225] as const;
/**
 * The crop around the table: the box around the sights' rectangle (the rails) plus this share
 * of its longer side on every side, as the real training pictures were cut (the hull of the
 * labelled sights plus 4 %, scripts/synth/build_dataset.py).
 */
const CROP_MARGIN = 0.04;
/**
 * Pictures were shrunk to at most this many pixels on their longer side (INTER_AREA) before
 * YOLOX resized them to the input (build_dataset.py's --max-side default).
 */
const TRAINING_MAX_SIDE = 1280;

/** The model's input, ready to run. */
export interface DetectorInput {
  /** 3 x side x side floats, channel by channel (RGB), row by row. */
  data: Float32Array;
  side: number;
}

/**
 * Runs the model on one input and returns its raw output: rows of six floats (centre x,
 * centre y, width, height, objectness, ball score), all rows in one array.
 */
export type BallDetector = (input: DetectorInput) => Promise<Float32Array>;

/** A rectangle of whole photo pixels: `u0`, `v0` included, `u1`, `v1` not. */
export interface PixelBox {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

/** A ball the detector found, in photo pixels. */
export interface DetectedBall {
  /** Centre of its box. */
  u: number;
  v: number;
  width: number;
  height: number;
  /** Objectness x ball score, 0 to 1. */
  score: number;
}

/**
 * The part of the photo the detector is run on: the corners of the rectangle the sights lie on
 * (`POOL_SIGHT_SETBACK_M` behind the cushion noses, on the rail tops) seen through `camera`,
 * boxed as the real training pictures were cut (`cropAround`); within the photo. The training
 * pictures were cut around the hull of their labelled sights, which leaves out those corners,
 * so this crop is a little larger in perspective (decisions log, 2026-12-17). The whole photo
 * when the table cannot be projected (a corner behind the camera).
 */
export function tableCrop(
  image: PhotoImage,
  table: TableSpec,
  camera: Camera,
  railHeightM: number,
): PixelBox {
  const whole = { u0: 0, v0: 0, u1: image.widthPx, v1: image.heightPx };
  const { widthM: W, lengthM: L } = table.playingArea;
  const s = POOL_SIGHT_SETBACK_M;
  const points: { u: number; v: number }[] = [];
  for (const [x, y] of [
    [-s, -s],
    [W + s, -s],
    [W + s, L + s],
    [-s, L + s],
  ] as const) {
    const p = projectPoint(camera, { x, y, z: railHeightM });
    if (!p || !Number.isFinite(p.u) || !Number.isFinite(p.v)) return whole;
    points.push(p);
  }
  return cropAround(points, image.widthPx, image.heightPx) ?? whole;
}

/**
 * The crop around points of a picture as the training pictures were cut (build_dataset.py):
 * the box of the points in whole pixels (truncated, as numpy's int32), plus the whole part of
 * 4 % of its longer side, inside the picture. Undefined when nothing of it is in the picture.
 */
export function cropAround(
  points: readonly { u: number; v: number }[],
  widthPx: number,
  heightPx: number,
): PixelBox | undefined {
  const us = points.map((p) => Math.trunc(p.u));
  const vs = points.map((p) => Math.trunc(p.v));
  const x = Math.min(...us);
  const y = Math.min(...vs);
  const bw = Math.max(...us) - x + 1;
  const bh = Math.max(...vs) - y + 1;
  const m = Math.trunc(CROP_MARGIN * Math.max(bw, bh));
  const box = {
    u0: Math.max(0, x - m),
    v0: Math.max(0, y - m),
    u1: Math.min(widthPx, x + bw + m),
    v1: Math.min(heightPx, y + bh + m),
  };
  return box.u1 - box.u0 >= 2 && box.v1 - box.v0 >= 2 ? box : undefined;
}

/**
 * Rounds halves to the even neighbour, as Python's `round` does (build_dataset.py sizes the
 * shrunk picture with it): 720.5 is 720, 721.5 is 722.
 */
export function roundHalfEven(x: number): number {
  const f = Math.floor(x);
  const d = x - f;
  if (d < 0.5) return f;
  if (d > 0.5) return f + 1;
  return f % 2 === 0 ? f : f + 1;
}

/**
 * The size a crop was shrunk to before YOLOX's resize, as build_dataset.py's `shrink` does: at
 * most 1280 pixels on the longer side, sized with Python's rounding. `s` is the factor.
 */
export function trainingShrink(cw: number, ch: number): { w: number; h: number; s: number } {
  const s = Math.min(1, TRAINING_MAX_SIDE / Math.max(cw, ch));
  return s < 1 ? { w: roundHalfEven(cw * s), h: roundHalfEven(ch * s), s } : { w: cw, h: ch, s: 1 };
}

/** Source pixels and weights for each output pixel along one axis. */
interface Taps {
  start: Int32Array;
  count: Int32Array;
  /** Offset of each output pixel's first weight in `w`. */
  at: Int32Array;
  w: Float32Array;
}

/**
 * Taps for resampling `n` pixels to `m` (`m <= n`) by area: each output pixel is the mean of
 * the source it covers, fractions at its edges included (OpenCV's INTER_AREA).
 */
function areaTaps(n: number, m: number): Taps {
  const scale = n / m;
  const start = new Int32Array(m);
  const count = new Int32Array(m);
  const at = new Int32Array(m);
  const taps: number[] = [];
  for (let i = 0; i < m; i++) {
    const a = i * scale;
    const b = Math.min(n, (i + 1) * scale);
    const first = Math.floor(a);
    const last = Math.min(n - 1, Math.ceil(b) - 1);
    start[i] = first;
    count[i] = last - first + 1;
    at[i] = taps.length;
    for (let k = first; k <= last; k++) {
      taps.push((Math.min(b, k + 1) - Math.max(a, k)) / (b - a));
    }
  }
  return { start, count, at, w: Float32Array.from(taps) };
}

/**
 * Taps for bilinear resampling, `n` pixels to `m`, pixel centres aligned and edges clamped
 * (OpenCV's INTER_LINEAR, which YOLOX's `preproc` uses whether it enlarges or shrinks).
 */
function linearTaps(n: number, m: number): Taps {
  const scale = n / m;
  const start = new Int32Array(m);
  const count = new Int32Array(m).fill(2);
  const at = new Int32Array(m);
  const w = new Float32Array(2 * m);
  for (let i = 0; i < m; i++) {
    at[i] = 2 * i;
    const x = (i + 0.5) * scale - 0.5;
    let k = Math.floor(x);
    let f = x - k;
    if (k < 0) {
      k = 0;
      f = 0;
    }
    if (k >= n - 1) {
      k = Math.max(0, n - 2);
      f = n === 1 ? 0 : 1;
    }
    start[i] = k;
    w[2 * i] = 1 - f;
    w[2 * i + 1] = n === 1 ? 0 : f;
  }
  return { start, count, at, w };
}

/** RGB pixels to read: `stride` values per pixel, rows `rowStride` apart, from `offset`. */
interface Source {
  /** One array type throughout, so that the loops below see one kind of element access. */
  data: Uint8ClampedArray;
  width: number;
  height: number;
  offset: number;
  stride: number;
  rowStride: number;
}

/**
 * Resamples a source to `ow` x `oh` RGB bytes, rounded to whole grey levels (and clamped, by
 * the array type) as OpenCV's `resize` of an 8-bit picture is. Separable: each output row is the weighted sum of source
 * rows resampled across, and the few source rows in use are kept, so the memory is a few rows.
 */
function resample(src: Source, ow: number, oh: number, kind: "area" | "linear"): Uint8ClampedArray {
  const tx = kind === "area" ? areaTaps(src.width, ow) : linearTaps(src.width, ow);
  const ty = kind === "area" ? areaTaps(src.height, oh) : linearTaps(src.height, oh);
  const out = new Uint8ClampedArray(ow * oh * 3);
  const kept = new Map<number, Float32Array>();
  const across = (y: number): Float32Array => {
    const have = kept.get(y);
    if (have) return have;
    const row = new Float32Array(ow * 3);
    const base = src.offset + y * src.rowStride;
    for (let i = 0; i < ow; i++) {
      let r = 0;
      let g = 0;
      let b = 0;
      const s0 = tx.start[i] as number;
      const c = tx.count[i] as number;
      const w0 = tx.at[i] as number;
      for (let k = 0; k < c; k++) {
        const wk = tx.w[w0 + k] as number;
        if (wk === 0) continue;
        const p = base + (s0 + k) * src.stride;
        r += wk * (src.data[p] as number);
        g += wk * (src.data[p + 1] as number);
        b += wk * (src.data[p + 2] as number);
      }
      row[3 * i] = r;
      row[3 * i + 1] = g;
      row[3 * i + 2] = b;
    }
    kept.set(y, row);
    return row;
  };
  const acc = new Float32Array(ow * 3);
  for (let j = 0; j < oh; j++) {
    const s0 = ty.start[j] as number;
    const c = ty.count[j] as number;
    const w0 = ty.at[j] as number;
    // Source rows above this output row's first are no longer needed.
    for (const y of kept.keys()) if (y < s0) kept.delete(y);
    acc.fill(0);
    for (let k = 0; k < c; k++) {
      const wk = ty.w[w0 + k] as number;
      if (wk === 0) continue;
      const row = across(s0 + k);
      for (let i = 0; i < acc.length; i++) acc[i] = (acc[i] as number) + wk * (row[i] as number);
    }
    const o = j * ow * 3;
    for (let i = 0; i < acc.length; i++) out[o + i] = acc[i] as number;
  }
  return out;
}

/**
 * The model's input for the part `crop` of the photo, made as the training pictures were
 * (scripts/synth/build_dataset.py, then YOLOX's `preproc`): shrunk by area to at most 1280
 * pixels on its longer side, then resized bilinearly to fit `side` by `side`, top-left, the rest
 * grey 114, normalised. `scale` takes crop pixels to input pixels. The photo is only read.
 * Checked against the training code by a golden fixture (test/fixtures).
 */
export function detectorInput(
  image: PhotoImage,
  crop: PixelBox,
  side: number = DETECTOR_INPUT_SIDE,
): { input: DetectorInput; scale: number } {
  const cw = crop.u1 - crop.u0;
  const ch = crop.v1 - crop.v0;
  let src: Source = {
    data: image.data,
    width: cw,
    height: ch,
    offset: (crop.v0 * image.widthPx + crop.u0) * 4,
    stride: 4,
    rowStride: image.widthPx * 4,
  };
  // 1. As build_dataset.py's shrink.
  const { w, h, s } = trainingShrink(cw, ch);
  if (s < 1) {
    src = {
      data: resample(src, w, h, "area"),
      width: w,
      height: h,
      offset: 0,
      stride: 3,
      rowStride: w * 3,
    };
  }
  // 2. As YOLOX's preproc.
  const r = Math.min(side / src.width, side / src.height);
  const ow = Math.max(1, Math.min(side, Math.floor(src.width * r)));
  const oh = Math.max(1, Math.min(side, Math.floor(src.height * r)));
  const rgb = resample(src, ow, oh, "linear");

  const plane = side * side;
  const out = new Float32Array(3 * plane);
  const gain = [0, 1, 2].map((c) => 1 / (255 * (STD[c] as number)));
  const shift = [0, 1, 2].map((c) => (MEAN[c] as number) / (STD[c] as number));
  for (let c = 0; c < 3; c++) {
    out.fill(PAD * (gain[c] as number) - (shift[c] as number), c * plane, (c + 1) * plane);
  }
  for (let j = 0; j < oh; j++) {
    for (let i = 0; i < ow; i++) {
      const p = (j * ow + i) * 3;
      const at = j * side + i;
      for (let c = 0; c < 3; c++) {
        out[c * plane + at] = (rgb[p + c] as number) * (gain[c] as number) - (shift[c] as number);
      }
    }
  }
  return { input: { data: out, side }, scale: s * r };
}

/**
 * The balls in the model's raw output: rows scoring at least `minScore`, the best of each
 * group of overlapping boxes (non-maximum suppression at `iou`), mapped back to photo pixels
 * through the crop and its scale. Best first; ties keep the model's row order.
 */
export function decodeDetections(
  output: Float32Array,
  crop: PixelBox,
  scale: number,
  minScore: number = DETECTOR_MIN_SCORE,
  iou: number = DETECTOR_NMS_IOU,
): DetectedBall[] {
  const rows = Math.floor(output.length / ROW);
  const kept: { row: number; score: number; x0: number; y0: number; x1: number; y1: number }[] = [];
  for (let i = 0; i < rows; i++) {
    const o = i * ROW;
    const score = (output[o + 4] as number) * (output[o + 5] as number);
    if (!(score >= minScore)) continue;
    const cx = output[o] as number;
    const cy = output[o + 1] as number;
    const w = output[o + 2] as number;
    const h = output[o + 3] as number;
    if (!(w > 0 && h > 0)) continue;
    kept.push({ row: i, score, x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2 });
  }
  kept.sort((a, b) => b.score - a.score || a.row - b.row);
  const chosen: typeof kept = [];
  for (const k of kept) {
    const area = (k.x1 - k.x0) * (k.y1 - k.y0);
    const overlaps = chosen.some((c) => {
      const w = Math.min(c.x1, k.x1) - Math.max(c.x0, k.x0);
      const h = Math.min(c.y1, k.y1) - Math.max(c.y0, k.y0);
      if (w <= 0 || h <= 0) return false;
      const inter = w * h;
      return inter / (area + (c.x1 - c.x0) * (c.y1 - c.y0) - inter) > iou;
    });
    if (!overlaps) chosen.push(k);
  }
  return chosen.map((k) => ({
    u: crop.u0 + (k.x0 + k.x1) / 2 / scale,
    v: crop.v0 + (k.y0 + k.y1) / 2 / scale,
    width: (k.x1 - k.x0) / scale,
    height: (k.y1 - k.y0) / scale,
    score: k.score,
  }));
}
