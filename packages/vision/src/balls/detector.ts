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
 * from their colours by the same code as the hand-written finder's.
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
 * The part of the photo the detector is run on: the table seen through `camera`, out to its
 * sights on the rails (as in the training pictures), plus a margin; within the photo. The
 * whole photo when the table cannot be projected (a corner behind the camera).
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
  let u0 = Number.POSITIVE_INFINITY;
  let v0 = Number.POSITIVE_INFINITY;
  let u1 = Number.NEGATIVE_INFINITY;
  let v1 = Number.NEGATIVE_INFINITY;
  for (const [x, y] of [
    [-s, -s],
    [W + s, -s],
    [W + s, L + s],
    [-s, L + s],
  ] as const) {
    const p = projectPoint(camera, { x, y, z: railHeightM });
    if (!p || !Number.isFinite(p.u) || !Number.isFinite(p.v)) return whole;
    u0 = Math.min(u0, p.u);
    v0 = Math.min(v0, p.v);
    u1 = Math.max(u1, p.u);
    v1 = Math.max(v1, p.v);
  }
  const m = CROP_MARGIN * Math.max(u1 - u0, v1 - v0);
  const box = {
    u0: Math.max(0, Math.floor(u0 - m)),
    v0: Math.max(0, Math.floor(v0 - m)),
    u1: Math.min(image.widthPx, Math.ceil(u1 + m)),
    v1: Math.min(image.heightPx, Math.ceil(v1 + m)),
  };
  // A table wholly outside the photo leaves nothing: use the whole photo.
  return box.u1 - box.u0 >= 2 && box.v1 - box.v0 >= 2 ? box : whole;
}

/**
 * Source pixels and weights for each output pixel along one axis, resampling `n` pixels to
 * `m` (`m <= n`) by area: each output pixel is the mean of the source it covers, fractions
 * at its edges included (OpenCV's INTER_AREA, as the training pictures were shrunk).
 */
function areaTaps(n: number, m: number): { start: Int32Array; count: Int32Array; w: Float32Array } {
  const scale = n / m;
  const start = new Int32Array(m);
  const count = new Int32Array(m);
  const taps: number[] = [];
  for (let i = 0; i < m; i++) {
    const a = i * scale;
    const b = Math.min(n, (i + 1) * scale);
    const first = Math.floor(a);
    const last = Math.min(n - 1, Math.ceil(b) - 1);
    start[i] = first;
    count[i] = last - first + 1;
    for (let k = first; k <= last; k++) {
      taps.push((Math.min(b, k + 1) - Math.max(a, k)) / (b - a));
    }
  }
  return { start, count, w: Float32Array.from(taps) };
}

/**
 * Source pixels and weights along one axis for bilinear enlargement, `n` pixels to `m`
 * (`m >= n`), pixel centres aligned (OpenCV's INTER_LINEAR).
 */
function linearTaps(
  n: number,
  m: number,
): { start: Int32Array; count: Int32Array; w: Float32Array } {
  const scale = n / m;
  const start = new Int32Array(m);
  const count = new Int32Array(m).fill(2);
  const w = new Float32Array(2 * m);
  for (let i = 0; i < m; i++) {
    const x = Math.max(0, Math.min(n - 1, (i + 0.5) * scale - 0.5));
    const k = Math.min(n - 2, Math.floor(x));
    if (k < 0) {
      // A source one pixel wide.
      start[i] = 0;
      w[2 * i] = 1;
      w[2 * i + 1] = 0;
      continue;
    }
    const f = x - k;
    start[i] = k;
    w[2 * i] = 1 - f;
    w[2 * i + 1] = f;
  }
  return { start, count, w };
}

/**
 * The model's input for the part `crop` of the photo, and the factor from crop pixels to
 * input pixels. The photo is only read.
 */
export function detectorInput(
  image: PhotoImage,
  crop: PixelBox,
  side: number = DETECTOR_INPUT_SIDE,
): { input: DetectorInput; scale: number } {
  const cw = crop.u1 - crop.u0;
  const ch = crop.v1 - crop.v0;
  const scale = Math.min(side / cw, side / ch);
  const ow = Math.max(1, Math.min(side, Math.floor(cw * scale)));
  const oh = Math.max(1, Math.min(side, Math.floor(ch * scale)));
  const tapsFor = (n: number, m: number) => (m <= n ? areaTaps(n, m) : linearTaps(n, m));
  const tx = tapsFor(cw, ow);
  const ty = tapsFor(ch, oh);

  // Across first, for every source row of the crop: ch x ow x 3.
  const across = new Float32Array(ch * ow * 3);
  const data = image.data;
  for (let y = 0; y < ch; y++) {
    const row = ((crop.v0 + y) * image.widthPx + crop.u0) * 4;
    let tap = 0;
    for (let i = 0; i < ow; i++) {
      let r = 0;
      let g = 0;
      let b = 0;
      const s = tx.start[i] as number;
      const c = tx.count[i] as number;
      for (let k = 0; k < c; k++) {
        const wk = tx.w[tap + k] as number;
        const at = row + (s + k) * 4;
        r += wk * (data[at] as number);
        g += wk * (data[at + 1] as number);
        b += wk * (data[at + 2] as number);
      }
      tap += c;
      const o = (y * ow + i) * 3;
      across[o] = r;
      across[o + 1] = g;
      across[o + 2] = b;
    }
  }

  // Then down, into the padded, normalised input.
  const plane = side * side;
  const out = new Float32Array(3 * plane);
  for (let ch3 = 0; ch3 < 3; ch3++) {
    out.fill(
      (PAD / 255 - (MEAN[ch3] as number)) / (STD[ch3] as number),
      ch3 * plane,
      (ch3 + 1) * plane,
    );
  }
  const gain = [0, 1, 2].map((c) => 1 / (255 * (STD[c] as number)));
  const shift = [0, 1, 2].map((c) => (MEAN[c] as number) / (STD[c] as number));
  let tap = 0;
  for (let j = 0; j < oh; j++) {
    const s = ty.start[j] as number;
    const c = ty.count[j] as number;
    for (let i = 0; i < ow; i++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let k = 0; k < c; k++) {
        const wk = ty.w[tap + k] as number;
        const at = ((s + k) * ow + i) * 3;
        r += wk * (across[at] as number);
        g += wk * (across[at + 1] as number);
        b += wk * (across[at + 2] as number);
      }
      // Rounded to whole grey levels, as an 8-bit resized picture would be.
      const at = j * side + i;
      out[at] = Math.round(r) * (gain[0] as number) - (shift[0] as number);
      out[plane + at] = Math.round(g) * (gain[1] as number) - (shift[1] as number);
      out[2 * plane + at] = Math.round(b) * (gain[2] as number) - (shift[2] as number);
    }
    tap += c;
  }
  return { input: { data: out, side }, scale };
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
