import { intersectLines } from "./quad";
import type { Pt } from "./quad";

/**
 * Straight edges of the cloth in the working copy of a photo.
 *
 * Every pixel of cloth that has something else beside it votes for the lines that pass
 * through it and have the cloth on the right side (a Hough transform with directed lines).
 * The strongest line is taken, fitted to its pixels, those pixels are set aside, and so on.
 * What touches the table in the picture (a shirt of the cloth's colour, a second table, a
 * hand on the rail) adds edges of its own but does not bend the edges of the table, which
 * is why lines are used and not the outline of the coloured area as a whole.
 */
export interface EdgeLine {
  /** Direction pointing out of the cloth, unit length. */
  nx: number;
  ny: number;
  /** The line is the points with nx * x + ny * y = c. */
  c: number;
  /** Number of edge pixels on the line up to each whole step along it (see `supportOf`). */
  covered: Int32Array;
}

/** Edge pixels of the cloth with the direction in which the cloth ends. */
export interface EdgePixels {
  x: Float32Array;
  y: Float32Array;
  nx: Float32Array;
  ny: Float32Array;
  count: number;
}

/** Half the width of the square over which the direction of an edge is judged. */
const NORMAL_REACH = 2;

/** The pixels of `mask` that touch something else inside the picture. */
export function edgePixels(mask: Uint8Array, width: number, height: number): EdgePixels {
  const xs: number[] = [];
  const ys: number[] = [];
  const nxs: number[] = [];
  const nys: number[] = [];
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const at = y * width + x;
      if (mask[at] !== 1) continue;
      if (
        mask[at - 1] === 1 &&
        mask[at + 1] === 1 &&
        mask[at - width] === 1 &&
        mask[at + width] === 1
      ) {
        continue;
      }
      // The direction from the cloth nearby towards the rest nearby.
      let gx = 0;
      let gy = 0;
      for (let dy = -NORMAL_REACH; dy <= NORMAL_REACH; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -NORMAL_REACH; dx <= NORMAL_REACH; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= width) continue;
          if (mask[yy * width + xx] !== 1) {
            gx += dx;
            gy += dy;
          } else {
            gx -= dx;
            gy -= dy;
          }
        }
      }
      const g = Math.hypot(gx, gy);
      if (g < 4) continue;
      xs.push(x + 0.5);
      ys.push(y + 0.5);
      nxs.push(gx / g);
      nys.push(gy / g);
    }
  }
  return {
    x: Float32Array.from(xs),
    y: Float32Array.from(ys),
    nx: Float32Array.from(nxs),
    ny: Float32Array.from(nys),
    count: xs.length,
  };
}

/** Directions tried around the circle. */
const ANGLES = 360;
/** An edge pixel votes for directions this many steps either side of its own. */
const ANGLE_REACH = 9;
/** Edge pixels this near a line belong to it. */
const ON_LINE = 1.6;
/** Least cosine between an edge pixel's direction and the line's. */
const ALIGNED = 0.9;

/** Whole steps along a line, counted from the picture's diagonal before its foot point. */
function stepOf(along: number, reach: number): number {
  return Math.floor(along) + reach;
}

/**
 * Up to `most` straight edges, strongest first. `reach` is the diagonal of the picture,
 * rounded up; it fixes the numbering of the steps along a line.
 */
export function edgeLines(
  edge: EdgePixels,
  reach: number,
  most: number,
  fewest: number,
): EdgeLine[] {
  const rhoBins = 2 * reach + 1;
  const votes = new Int32Array(ANGLES * rhoBins);
  const cos = new Float64Array(ANGLES);
  const sin = new Float64Array(ANGLES);
  for (let a = 0; a < ANGLES; a++) {
    cos[a] = Math.cos((2 * Math.PI * a) / ANGLES);
    sin[a] = Math.sin((2 * Math.PI * a) / ANGLES);
  }
  const vote = (i: number, by: number): void => {
    const x = edge.x[i] as number;
    const y = edge.y[i] as number;
    const own = Math.round(
      (Math.atan2(edge.ny[i] as number, edge.nx[i] as number) * ANGLES) / (2 * Math.PI),
    );
    for (let k = -ANGLE_REACH; k <= ANGLE_REACH; k++) {
      const a = (own + k + 2 * ANGLES) % ANGLES;
      const rho = Math.round(x * (cos[a] as number) + y * (sin[a] as number)) + reach;
      const at = a * rhoBins + rho;
      votes[at] = (votes[at] as number) + by;
    }
  };
  for (let i = 0; i < edge.count; i++) vote(i, 1);
  const free = new Uint8Array(edge.count).fill(1);
  const lines: EdgeLine[] = [];
  for (let round = 0; round < 3 * most && lines.length < most; round++) {
    // The strongest direction and place, over two neighbouring places.
    let best = 0;
    let bestAt = -1;
    for (let at = 0; at < votes.length - 1; at++) {
      const v = (votes[at] as number) + (votes[at + 1] as number);
      if (v > best) {
        best = v;
        bestAt = at;
      }
    }
    if (bestAt < 0 || best < fewest) break;
    const a = Math.floor(bestAt / rhoBins);
    let nx = cos[a] as number;
    let ny = sin[a] as number;
    let c = bestAt - a * rhoBins - reach + 0.5;
    // Fitted twice to the pixels near it, narrowing.
    for (const band of [3, ON_LINE]) {
      let n = 0;
      let mx = 0;
      let my = 0;
      let sxx = 0;
      let sxy = 0;
      let syy = 0;
      for (let i = 0; i < edge.count; i++) {
        const x = edge.x[i] as number;
        const y = edge.y[i] as number;
        if (Math.abs(nx * x + ny * y - c) > band) continue;
        if (nx * (edge.nx[i] as number) + ny * (edge.ny[i] as number) < ALIGNED) continue;
        n++;
        mx += x;
        my += y;
        sxx += x * x;
        sxy += x * y;
        syy += y * y;
      }
      if (n < 4) break;
      mx /= n;
      my /= n;
      const angle =
        0.5 * Math.atan2(2 * (sxy / n - mx * my), sxx / n - mx * mx - (syy / n - my * my));
      let px = -Math.sin(angle);
      let py = Math.cos(angle);
      if (px * nx + py * ny < 0) {
        px = -px;
        py = -py;
      }
      nx = px;
      ny = py;
      c = nx * mx + ny * my;
    }
    // The pixels on it: marked along the line, and set aside.
    const seen = new Uint8Array(2 * reach + 1);
    let count = 0;
    let taken = 0;
    for (let i = 0; i < edge.count; i++) {
      const x = edge.x[i] as number;
      const y = edge.y[i] as number;
      if (Math.abs(nx * x + ny * y - c) > ON_LINE) continue;
      if (nx * (edge.nx[i] as number) + ny * (edge.ny[i] as number) < ALIGNED) continue;
      count++;
      const s = stepOf(-ny * x + nx * y, reach);
      // A pixel covers its own step and the ones beside it: diagonal edges skip steps.
      if (s >= 1 && s < 2 * reach) seen[s - 1] = seen[s] = seen[s + 1] = 1;
      if (free[i] === 1) {
        free[i] = 0;
        vote(i, -1);
        taken++;
      }
    }
    if (taken === 0) {
      // Nothing new there: clear the place so that the search moves on.
      votes[bestAt] = 0;
      votes[bestAt + 1] = 0;
      continue;
    }
    if (count < fewest) continue;
    const covered = new Int32Array(2 * reach + 2);
    for (let s = 0; s <= 2 * reach; s++) {
      covered[s + 1] = (covered[s] as number) + (seen[s] as number);
    }
    lines.push({ nx, ny, c, covered });
  }
  return lines;
}

/** Share of the stretch from `a` to `b` of a line that has an edge of the cloth along it. */
export function supportOf(line: EdgeLine, a: Pt, b: Pt, reach: number): number {
  const s0 = -line.ny * a.x + line.nx * a.y;
  const s1 = -line.ny * b.x + line.nx * b.y;
  const from = Math.max(0, Math.min(2 * reach, stepOf(Math.min(s0, s1), reach)));
  const to = Math.max(0, Math.min(2 * reach, stepOf(Math.max(s0, s1), reach)));
  if (to <= from) return 0;
  return ((line.covered[to] as number) - (line.covered[from] as number)) / (to - from);
}

/** Where two lines meet. */
export function meetOf(p: EdgeLine, q: EdgeLine): Pt | undefined {
  const at = (l: EdgeLine): [Pt, Pt] => [
    { x: l.nx * l.c, y: l.ny * l.c },
    { x: l.nx * l.c - l.ny * 100, y: l.ny * l.c + l.nx * 100 },
  ];
  return intersectLines(...at(p), ...at(q));
}
