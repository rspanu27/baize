import type { BallKind, BallSetSpec } from "@baize/tables";
import type { PhotoImage } from "../types";

/**
 * The trained ball namer's side of the photo import: what goes into the model that says which
 * ball a found ball is, and what is made of its answer. As with the detector (detector.ts), the
 * caller runs the model.
 *
 * The model looks at one ball at a time, in a small picture cut out around it, and answers how
 * likely each of the numbered pool balls and the cue ball is, and that it is no ball at all (a
 * hand, chalk, hair), which a detector now and then takes for one. It is trained on rendered and
 * real pictures by scripts/synth/train_namer.py (docs/DATASETS.md, 2026-12-26). It knows only the
 * numbered pool balls; other sets are named from their colours (findBalls.ts).
 */

/** Side of the model's square input, pixels. */
export const NAMER_SIDE = 40;
/** The square cut out of the photo is this many ball diameters wide. */
export const NAMER_SPAN = 1.6;
/** What the model can answer, in the order of its outputs; after them comes "no ball". */
export const NAMER_KINDS: readonly BallKind[] = [
  "cue",
  ...(["1", "2", "3", "4", "5", "6", "7", "8"] as const),
  ...(["9", "10", "11", "12", "13", "14", "15"] as const),
];
const OUTPUTS = NAMER_KINDS.length + 1;

/** The model's input: `count` x 3 x side x side floats, 0 to 1, RGB, ball by ball. */
export interface NamerInput {
  data: Float32Array;
  count: number;
  side: number;
}

/** Runs the model: `count` rows of 17 values, the larger the likelier (before a softmax). */
export type BallNamer = (input: NamerInput) => Promise<Float32Array>;

/** A found ball in the photo: the middle of it and its diameter, in photo pixels. */
export interface BallView {
  u: number;
  v: number;
  diameterPx: number;
}

/**
 * Only what the model holds for no ball more likely than not is thrown out. "No ball" would
 * otherwise beat the kinds one by one where the model is sure of a ball but not of which, and a
 * ball would be gone without a word; named as well as can be, it is marked uncertain.
 */
const NO_BALL = 0.5;
/** The cost of leaving out what is likelier a ball: only when the set has no kind left for it. */
const LAST_RESORT = 1000;

/** What the model makes of one ball. */
export interface NamedBall {
  /** Undefined: not a ball, or one more than the set has. */
  kind: BallKind | undefined;
  /** How likely the model holds it, 0 to 1: low, too, for a ball that looks like none of the set. */
  sure: number;
}

/** Whether every ball of a set is one the model knows. */
export function namerKnows(ballSet: BallSetSpec): boolean {
  return ballSet.kinds.every((k) => NAMER_KINDS.includes(k.kind));
}

/**
 * The square around each ball at the model's size, as the training pictures were cut (`crop` in
 * scripts/synth/namer_crops.py): every pixel is the mean of n x n bilinear readings, n being the
 * pixels of the photo that fall on it, rounded up; whole levels.
 */
export function namerInput(image: PhotoImage, balls: readonly BallView[]): NamerInput {
  const side = NAMER_SIDE;
  const { widthPx: w, heightPx: h, data: src } = image;
  const data = new Float32Array(balls.length * 3 * side * side);
  balls.forEach((ball, b) => {
    const wide = NAMER_SPAN * ball.diameterPx;
    const step = wide / side;
    const n = Math.max(1, Math.ceil(step));
    /** For each reading along one axis: the pixel before it and the share of the next one. */
    const readings = (centre: number, size: number): { at: Int32Array; part: Float64Array } => {
      const at = new Int32Array(side * n);
      const part = new Float64Array(side * n);
      for (let i = 0; i < side * n; i++) {
        const p = centre - wide / 2 + ((i + 0.5) / n) * step - 0.5;
        const inside = Math.min(size - 1.001, Math.max(0, p));
        at[i] = Math.floor(inside);
        part[i] = inside - Math.floor(inside);
      }
      return { at, part };
    };
    const across = readings(ball.u, w);
    const down = readings(ball.v, h);
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) {
        let r = 0;
        let g = 0;
        let bl = 0;
        for (let j = y * n; j < (y + 1) * n; j++) {
          const fy = down.part[j] as number;
          const row = (down.at[j] as number) * w;
          for (let i = x * n; i < (x + 1) * n; i++) {
            const fx = across.part[i] as number;
            const p = (row + (across.at[i] as number)) * 4;
            const q = p + w * 4;
            const w00 = (1 - fx) * (1 - fy);
            const w01 = fx * (1 - fy);
            const w10 = (1 - fx) * fy;
            const w11 = fx * fy;
            const mix = (c: number): number =>
              w00 * (src[p + c] as number) +
              w01 * (src[p + 4 + c] as number) +
              w10 * (src[q + c] as number) +
              w11 * (src[q + 4 + c] as number);
            r += mix(0);
            g += mix(1);
            bl += mix(2);
          }
        }
        const to = b * 3 * side * side + y * side + x;
        const level = (sum: number): number => Math.floor(sum / (n * n) + 0.5) / 255;
        data[to] = level(r);
        data[to + side * side] = level(g);
        data[to + 2 * side * side] = level(bl);
      }
    }
  });
  return { data, count: balls.length, side };
}

/**
 * The cheapest way to give every row a column of its own (Hungarian method, O(rows² columns));
 * there must be at least as many columns as rows. Ties go to the earlier column.
 */
export function cheapestChoice(cost: readonly (readonly number[])[]): number[] {
  const rows = cost.length;
  const columns = cost[0]?.length ?? 0;
  const u = new Float64Array(rows + 1);
  const v = new Float64Array(columns + 1);
  /** Row (from 1) that has each column (from 1); column 0 stands for the row being placed. */
  const has = new Int32Array(columns + 1);
  const way = new Int32Array(columns + 1);
  for (let i = 1; i <= rows; i++) {
    has[0] = i;
    let j0 = 0;
    const least = new Float64Array(columns + 1).fill(Number.POSITIVE_INFINITY);
    const used = new Uint8Array(columns + 1);
    do {
      used[j0] = 1;
      const row = has[j0] as number;
      let delta = Number.POSITIVE_INFINITY;
      let next = 0;
      for (let j = 1; j <= columns; j++) {
        if (used[j] === 1) continue;
        const c =
          ((cost[row - 1] as readonly number[])[j - 1] as number) -
          (u[row] as number) -
          (v[j] as number);
        if (c < (least[j] as number)) {
          least[j] = c;
          way[j] = j0;
        }
        if ((least[j] as number) < delta) {
          delta = least[j] as number;
          next = j;
        }
      }
      for (let j = 0; j <= columns; j++) {
        if (used[j] === 1) {
          const r = has[j] as number;
          u[r] = (u[r] as number) + delta;
          v[j] = (v[j] as number) - delta;
        } else {
          least[j] = (least[j] as number) - delta;
        }
      }
      j0 = next;
    } while ((has[j0] as number) !== 0);
    while (j0 !== 0) {
      const before = way[j0] as number;
      has[j0] = has[before] as number;
      j0 = before;
    }
  }
  const choice = new Array<number>(rows).fill(-1);
  for (let j = 1; j <= columns; j++) {
    const row = has[j] as number;
    if (row !== 0) choice[row - 1] = j - 1;
  }
  return choice;
}

/** The names that are likeliest together, no kind more often than the set has it. */
export function namesFrom(output: Float32Array, count: number, ballSet: BallSetSpec): NamedBall[] {
  if (output.length !== count * OUTPUTS) throw new Error("the namer's output has another shape");
  /** One place for each ball of the set. */
  const places = ballSet.kinds.flatMap(({ kind, count: many }) =>
    new Array<number>(Math.min(many, count)).fill(NAMER_KINDS.indexOf(kind)),
  );
  const likely: number[][] = [];
  for (let i = 0; i < count; i++) {
    const row = output.subarray(i * OUTPUTS, (i + 1) * OUTPUTS);
    if (!row.every(Number.isFinite)) throw new Error("the namer's output is not numbers");
    const top = Math.max(...row);
    const e = Array.from(row, (x) => Math.exp(x - top));
    const sum = e.reduce((a, b) => a + b, 0);
    likely.push(e.map((x) => x / sum));
  }
  const cost = likely.map((p) => {
    const none = (p[OUTPUTS - 1] as number) > NO_BALL ? 0 : LAST_RESORT;
    return [
      ...places.map((k) => -Math.log(Math.max(1e-12, p[k] as number))),
      ...new Array<number>(count).fill(none),
    ];
  });
  return cheapestChoice(cost).map((c, i) => {
    const k = places[c];
    const p = likely[i] as number[];
    return k === undefined
      ? { kind: undefined, sure: p[OUTPUTS - 1] as number }
      : { kind: NAMER_KINDS[k], sure: p[k] as number };
  });
}
