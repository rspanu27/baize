import { homographyFromCorners, tableToImage } from "../geometry/homography";
import type { WorkImage } from "../image/pixels";
import type { TableCorners } from "../types";
import type { ClothModel } from "./clothModel";
import { shapeMisfit } from "./chooseQuad";
import type { OutlineShape, ShapeFit } from "./chooseQuad";
import { fitLine, intersectLines } from "./quad";
import type { Pt } from "./quad";

/**
 * Settling a rough outline of the table on the edges where the cloth ends at the rails.
 *
 * Seen from one end, a far cushion shows its face, which is turned away from the lamp and
 * often much darker than the bed. The rough outline then runs along the foot of that cushion
 * and not along the rail behind it, which puts the side 10 to 30 cm wrong. So the picture is
 * read across each side, and the pattern of cloth, face, cloth, rail says where the rail is.
 */

/** A cloth with at least this much tint has a hue to compare (as in clothModel.ts). */
const HUED = 0.12;
/** Added to brightness before a colour's strength is judged. */
const FLOOR = 10;
/** Added to brightness before dividing, as in `tintOf`. */
const TINT_FLOOR = 24;
/** Tint this far from a neutral cloth's is wholly unlike it. */
const NEUTRAL_REACH = 0.15;

/**
 * How unlike the cloth a colour is, from 0 (the cloth, lit or in shade) to 1. A coloured cloth
 * is known by its hue, which shade and glare keep: the colour may be weaker or somewhat
 * stronger than the cloth's, and what is left is the distance from its hue. A grey, black or
 * white cloth is known by its lack of colour and by its brightness.
 */
export function unlikeCloth(cloth: ClothModel, y: number, cb: number, cr: number): number {
  const size = Math.hypot(cloth.tintB, cloth.tintR);
  // Difference in brightness, in doublings.
  const light = Math.abs(Math.log2((y + FLOOR) / (cloth.y + FLOOR)));
  if (size < HUED) {
    const b = cb / (y + TINT_FLOOR) - cloth.tintB;
    const r = cr / (y + TINT_FLOOR) - cloth.tintR;
    return Math.min(1, Math.hypot(b, r) / NEUTRAL_REACH + Math.max(0, light - 0.3) / 0.9);
  }
  const full = (size * (cloth.y + TINT_FLOOR)) / (cloth.y + FLOOR);
  const b = cb / (y + FLOOR);
  const r = cr / (y + FLOOR);
  const ub = cloth.tintB / size;
  const ur = cloth.tintR / size;
  const kept = Math.max(0.5 * full, Math.min(1.25 * full, b * ub + r * ur));
  const off = Math.hypot(b - kept * ub, r - kept * ur) / full;
  return Math.min(1, 1.6 * off + 0.12 * Math.max(0, light - 0.7));
}

function median(v: number[]): number {
  if (v.length === 0) return Number.NaN;
  v.sort((a, b) => a - b);
  return v[v.length >> 1] as number;
}

interface Line {
  point: Pt;
  dir: Pt;
}

/** Where four lines, going round, meet: corner i is where line i - 1 meets line i. */
function cornersOf(lines: readonly Line[]): Pt[] | undefined {
  const out: Pt[] = [];
  for (let i = 0; i < 4; i++) {
    const p = lines[(i + 3) % 4] as Line;
    const q = lines[i] as Line;
    const meet = intersectLines(
      p.point,
      { x: p.point.x + p.dir.x, y: p.point.y + p.dir.y },
      q.point,
      { x: q.point.x + q.dir.x, y: q.point.y + q.dir.y },
    );
    if (!meet) return undefined;
    out.push(meet);
  }
  return out;
}

/**
 * The line through most of the points: fitted, then fitted again without the points that lie
 * off it (twice the usual distance, and at least `slack` pixels). `fallback` when there are
 * too few points to tell.
 */
function steadyLine(points: readonly Pt[], slack: number, rounds: number, fallback: Line): Line {
  let line = fallback;
  if (points.length < 12) return line;
  let use = points;
  for (let round = 0; round < rounds && use.length >= 8; round++) {
    const fitted = fitLine(use);
    if (!fitted) break;
    line = fitted;
    const off = points.map((p) =>
      Math.abs((p.x - fitted.point.x) * fitted.dir.y - (p.y - fitted.point.y) * fitted.dir.x),
    );
    const limit = Math.max(slack, 2 * median([...off]));
    use = points.filter((_, i) => (off[i] as number) <= limit);
  }
  return line;
}

/** Places along a side looked at, and the step across it in metres. */
const ALONG = 72;
const STEP_M = 0.005;
/** Share of a side left out at each end, and either side of a middle pocket. */
const END_SHARE = 0.07;
const MIDDLE_POCKET_SHARE = 0.05;
/** A place across the side is judged by the strips this many steps wide on either hand. */
const STRIP = 5;
/** Below this a strip of the picture is taken for cloth. */
const CLOTH_LIKE = 0.5;
/** A change smaller than this is no end of the cloth. */
const LEAST_CHANGE = 0.25;
/** An end of the cloth farther out counts if it is this clear beside the clearest. */
const OUTER_ENOUGH = 0.5;
/** Below this a strip is cloth for certain. */
const CLOTH_AGAIN = 0.2;
/** From this on, what lies before an end of the cloth may as well be a rail of nearly its colour. */
const CLOTH_DOUBTFUL = 0.3;
/** How wide such a rail may be, metres: more than a cushion's top, so that this is not its nose. */
const RAIL_WIDTH_M = [0.085, 0.2] as const;
/** Where the bed's own colour near a side is read, metres inside it. */
const BESIDE_M = [0.13, 0.16, 0.19, 0.22, 0.25];

/** One side of the outline, with the picture read in coordinates along and across it. */
interface Side {
  lengthM: number;
  /** Shares along the side at which it is read, pockets left out. */
  places: number[];
  /** The point at share `s` along the side, `o` metres outside it. */
  at: (s: number, o: number) => Pt;
  /** How unlike the cloth the picture is there, NaN outside the picture. */
  unlike: (s: number, o: number) => number;
  /** The same for the middle colour of all places `o` metres outside the side. */
  unlikeAlong: (o: number) => number;
}

/**
 * The four sides of an outline. `corners` go round the table; side i runs from corner i to
 * corner i + 1, so sides 0 and 2 have the length `size0M` and sides 1 and 3 `size1M`.
 */
function sidesOf(
  img: WorkImage,
  cloth: ClothModel,
  corners: readonly Pt[],
  size0M: number,
  size1M: number,
): Side[] | undefined {
  const h = homographyFromCorners(
    corners.map((p) => ({ u: p.x, v: p.y })) as unknown as TableCorners,
    size0M,
    size1M,
  );
  if (!h) return undefined;
  const pixel = (p: Pt): number => {
    const x = Math.floor(p.x);
    const y = Math.floor(p.y);
    return x >= 0 && y >= 0 && x < img.width && y < img.height ? y * img.width + x : -1;
  };
  return [0, 1, 2, 3].map((side) => {
    const length = side % 2 === 0 ? size0M : size1M;
    const other = side % 2 === 0 ? size1M : size0M;
    const places: number[] = [];
    for (let i = 0; i < ALONG; i++) {
      const s = END_SHARE + ((1 - 2 * END_SHARE) * (i + 0.5)) / ALONG;
      if (length > other && Math.abs(s - 0.5) < MIDDLE_POCKET_SHARE) continue;
      places.push(s);
    }
    const at = (s: number, o: number): Pt => {
      const p = [
        { x: s * length, y: -o },
        { x: other + o, y: s * length },
        { x: (1 - s) * length, y: other + o },
        { x: -o, y: (1 - s) * length },
      ][side] as Pt;
      const q = tableToImage(h, p);
      return { x: q.u, y: q.v };
    };
    /** Middle colour of the picture at these distances outside the side. */
    const middle = (offsets: readonly number[]): [number, number, number, number] => {
      const ys: number[] = [];
      const bs: number[] = [];
      const rs: number[] = [];
      for (const o of offsets) {
        for (const s of places) {
          const i = pixel(at(s, o));
          if (i < 0) continue;
          ys.push(img.y[i] as number);
          bs.push(img.cb[i] as number);
          rs.push(img.cr[i] as number);
        }
      }
      return [median(ys), median(bs), median(rs), ys.length];
    };
    // The bed a little way inside this side, lit as it is there: a second idea of the cloth's
    // colour, for tables with a lamp over the middle.
    const [y, cb, cr, count] = middle(BESIDE_M.map((o) => -o));
    const beside =
      count >= 30 && unlikeCloth(cloth, y, cb, cr) <= 0.6
        ? { ...cloth, y, tintB: cb / (y + TINT_FLOOR), tintR: cr / (y + TINT_FLOOR) }
        : undefined;
    const judge = (yy: number, b: number, r: number): number => {
      const v = unlikeCloth(cloth, yy, b, r);
      return beside ? Math.min(v, unlikeCloth(beside, yy, b, r)) : v;
    };
    return {
      lengthM: length,
      places,
      at,
      unlike: (s, o) => {
        const i = pixel(at(s, o));
        if (i < 0) return Number.NaN;
        return judge(img.y[i] as number, img.cb[i] as number, img.cr[i] as number);
      },
      unlikeAlong: (o) => {
        const [yy, b, r, n] = middle([o]);
        return n >= 10 ? judge(yy, b, r) : Number.NaN;
      },
    };
  });
}

/**
 * How far outside a side the rail begins, metres, and how clearly (0 to 1).
 *
 * `faceM` is how far outside the foot of the cushion the rail would be seen. The rail is the
 * clearest place where cloth ends, unless it ends again about `faceM` farther out: the clearest
 * place is then the foot of the cushion. It is also not the clearest place when that is the far
 * edge of a rail of nearly the cloth's colour.
 */
function railBeyond(
  side: Side,
  inwardM: number,
  outwardM: number,
  faceM: number,
): { atM: number; clear: number } {
  const nIn = Math.round(inwardM / STEP_M);
  const nOut = Math.round(outwardM / STEP_M);
  const pad = STRIP + 2;
  const n = nIn + nOut + 1 + 2 * pad;
  const offset = (k: number): number => (k - nIn - pad) * STEP_M;
  const unlike = Array.from({ length: n }, (_, k) => side.unlikeAlong(offset(k)));
  const strip = (from: number, to: number): number => {
    let sum = 0;
    let count = 0;
    for (let k = from; k <= to; k++) {
      const v = unlike[k] as number;
      if (Number.isNaN(v)) continue;
      sum += v;
      count++;
    }
    return count >= 2 ? sum / count : Number.NaN;
  };
  const ends: { k: number; clear: number; before: number }[] = [];
  for (let k = pad; k < n - pad; k++) {
    const before = strip(k - STRIP, k - 1);
    const change = strip(k + 1, k + STRIP) - before;
    if (!Number.isNaN(change)) ends.push({ k, clear: before < CLOTH_LIKE ? change : 0, before });
  }
  // Only the tops of the changes, not their slopes.
  const tops = ends.filter(
    ({ k, clear }) =>
      clear >= LEAST_CHANGE &&
      ends.every(
        (o) => Math.abs(o.k - k) >= STRIP || o.clear < clear || (o.clear === clear && o.k <= k),
      ),
  );
  let clearest = { k: nIn + pad, clear: 0, before: 1 };
  for (const t of tops) if (t.clear > clearest.clear) clearest = t;
  let rail = clearest;
  for (const t of tops) {
    const beyond = (t.k - clearest.k) * STEP_M;
    if (!(beyond > 0.6 * faceM && beyond < 1.5 * faceM + 0.02)) continue;
    // Cloth again behind something else is the top of a cushion behind its face, and where it
    // ends is the rail, however little that differs (black wood mirrors the cloth).
    if (t.before < CLOTH_AGAIN) rail = { ...t, clear: Math.max(t.clear, clearest.clear) };
    else if (t.clear >= OUTER_ENOUGH * rail.clear) rail = t;
  }
  if (rail.before >= CLOTH_DOUBTFUL) {
    // A rail of nearly the cloth's colour (red cloth, reddish wood) ends more clearly than it
    // begins. The cloth ends where what lies before is cloth for certain.
    for (const t of tops) {
      const insideM = (rail.k - t.k) * STEP_M;
      if (t.before < CLOTH_AGAIN && insideM > RAIL_WIDTH_M[0] && insideM < RAIL_WIDTH_M[1]) {
        rail = t;
      }
    }
  }
  return { atM: offset(rail.k), clear: rail.clear };
}

/** The line of a side's edge near `atM` metres outside it, followed place by place. */
function edgeLineNear(side: Side, atM: number, clear: number): Line {
  const points: Pt[] = [];
  for (const s of side.places) {
    let top = Math.max(0.05, 0.5 * clear);
    let topO = Number.NaN;
    for (let step = -4; step <= 4; step++) {
      const o = atM + step * STEP_M;
      const change =
        (side.unlike(s, o + 0.01) +
          side.unlike(s, o + 0.02) -
          side.unlike(s, o - 0.01) -
          side.unlike(s, o - 0.02)) /
        2;
      if (change > top) {
        top = change;
        topO = o;
      }
    }
    if (!Number.isNaN(topO)) points.push(side.at(s, topO));
  }
  const a = side.at(0, atM);
  const b = side.at(1, atM);
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const straight = { point: a, dir: { x: (b.x - a.x) / length, y: (b.y - a.y) / length } };
  return steadyLine(points, 1, 3, straight);
}

/** The last fit moves a side by at most this much, metres: well short of the cushion nose. */
const NEAR_M = 0.025;
/** Places along a side where its edge is measured in the last fit, and the step across, pixels. */
const FINE_ALONG = 90;
const FINE_STEP = 0.5;

/**
 * The edge of one side, finer than a pixel. At each place along the side the picture is read
 * straight across it, and the edge is where the colour stops being cloth: the middle of the
 * change, weighted by how fast it changes. Places where the change is weak or lies off the
 * line of the others (a pocket, a hand, a ball on the cushion) are left out.
 *
 * `out` points away from the table; `reachPx` is how far either way the edge may be.
 */
function sharpLine(
  img: WorkImage,
  cloth: ClothModel,
  a: Pt,
  b: Pt,
  out: Pt,
  reachPx: number,
): Line {
  const unlikeAt = (x: number, y: number): number => {
    // Between pixel centres the colour is interpolated.
    const x0 = Math.floor(x - 0.5);
    const y0 = Math.floor(y - 0.5);
    if (x0 < 0 || y0 < 0 || x0 + 1 >= img.width || y0 + 1 >= img.height) return Number.NaN;
    const tx = x - 0.5 - x0;
    const ty = y - 0.5 - y0;
    const i = y0 * img.width + x0;
    const mix = (v: Float32Array): number =>
      (1 - ty) * ((1 - tx) * (v[i] as number) + tx * (v[i + 1] as number)) +
      ty * ((1 - tx) * (v[i + img.width] as number) + tx * (v[i + img.width + 1] as number));
    return unlikeCloth(cloth, mix(img.y), mix(img.cb), mix(img.cr));
  };
  const n = Math.max(2, Math.round(reachPx / FINE_STEP));
  const points: Pt[] = [];
  for (let i = 0; i < FINE_ALONG; i++) {
    const s = END_SHARE + ((1 - 2 * END_SHARE) * (i + 0.5)) / FINE_ALONG;
    const x = a.x + s * (b.x - a.x);
    const y = a.y + s * (b.y - a.y);
    let before = unlikeAt(x - (n + 1) * FINE_STEP * out.x, y - (n + 1) * FINE_STEP * out.y);
    let weight = 0;
    let sum = 0;
    for (let k = -n; k <= n + 1; k++) {
      const v = unlikeAt(x + k * FINE_STEP * out.x, y + k * FINE_STEP * out.y);
      // Squared, so that the steep part counts and gentle shading does not.
      const rise = Math.max(0, v - before) ** 2;
      before = v;
      weight += rise;
      sum += rise * (k - 0.5) * FINE_STEP;
    }
    // Not where the picture ends (NaN), nor where nothing changes.
    if (weight > 0.01)
      points.push({ x: x + (sum / weight) * out.x, y: y + (sum / weight) * out.y });
  }
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const straight = { point: a, dir: { x: (b.x - a.x) / length, y: (b.y - a.y) / length } };
  return steadyLine(points, 0.4, 4, straight);
}

/** All four sides fitted by `sharpLine`, each within `NEAR_M` and `mostPx` of where it is. */
function sharpened(
  img: WorkImage,
  cloth: ClothModel,
  corners: readonly Pt[],
  sides: readonly Side[],
  mostPx: number,
): Pt[] | undefined {
  return cornersOf(
    sides.map((side, i) => {
      const a = corners[i] as Pt;
      const b = corners[(i + 1) % 4] as Pt;
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      const inside = side.at(0.5, -NEAR_M);
      // Distance of that inner point from the side, and the direction away from it.
      const off = ((inside.x - a.x) * (b.y - a.y) - (inside.y - a.y) * (b.x - a.x)) / length;
      const away = off > 0 ? -1 : 1;
      const out = { x: (away * (b.y - a.y)) / length, y: (-away * (b.x - a.x)) / length };
      return sharpLine(img, cloth, a, b, out, Math.min(mostPx, Math.abs(off)));
    }),
  );
}

/** Distances from a corner, along and across, at which it is read, metres: within any pocket. */
const IN_CORNER_M = [0.01, 0.02, 0.03, 0.04, 0.05];
/** A corner with at least this share of cloth has no pocket in it. */
const CLOTH_CORNER = 0.9;

/**
 * How many corners of the outline are cloth to the very tip. A table has a pocket there; a rug,
 * a sheet of paper or a banner does not. Corners mostly outside the picture are not counted.
 */
function plainCorners(sides: readonly Side[]): number {
  let plain = 0;
  for (const side of sides) {
    let seen = 0;
    let cloth = 0;
    for (const along of IN_CORNER_M) {
      for (const inside of IN_CORNER_M) {
        const v = side.unlike(along / side.lengthM, -inside);
        if (Number.isNaN(v)) continue;
        seen++;
        if (v < CLOTH_LIKE) cloth++;
      }
    }
    const enough = 0.6 * IN_CORNER_M.length ** 2;
    if (seen >= enough && cloth >= CLOTH_CORNER * seen) plain++;
  }
  return plain;
}

/** Bands searched for the rail, metres inside a side: first a wide one, then a narrow one. */
const WIDE_M = 0.14;
const NARROW_M = 0.03;
/** The rail is never looked for farther out than this, metres. */
const FARTHEST_M = 0.45;

/**
 * For each side, how far outside the foot of its cushion the rail is seen, on the plane of the
 * cushion tops: the depth of the cushion top and, for a cushion facing the camera, how far its
 * foot, lower than the nose, is seen inside the nose.
 */
function facesSeen(fit: ShapeFit, shape: OutlineShape, noseHeightM: number): number[] {
  const c = fit.camera.position;
  const faces = [0, 0, 0, 0];
  // Distances from the camera to the baulk, right, top and left sides, outwards. shapeMisfit
  // reads the corners the other way round.
  [c.y, shape.widthM - c.x, shape.lengthM - c.y, c.x].forEach((away, j) => {
    const lower = (away * noseHeightM) / (c.z + noseHeightM);
    faces[(fit.start + 6 - j) % 4] = shape.depthM + Math.max(0, lower);
  });
  return faces;
}

/**
 * Moves each side of a rough outline to where the cloth ends at the rail. Returns the new
 * corners, how clearly the cloth ends there, 0 to 1, over the four sides, and how many of the
 * corners have no pocket in them.
 *
 * Twice over a wide band, because the first move often corrects the scale of the table along
 * its length; twice over a narrow one; then finer than a pixel.
 */
export function settleOutline(
  img: WorkImage,
  cloth: ClothModel,
  corners: readonly Pt[],
  shape: OutlineShape,
  noseHeightM: number,
): { corners: Pt[]; clear: number; plainCorners: number } | undefined {
  let now = [...corners];
  let clear = 0;
  const read = (): { fit: ShapeFit; sides: Side[] } | undefined => {
    const fit = shapeMisfit(now, shape, img.width, img.height);
    if (!fit) return undefined;
    const [short, long] = [shape.widthM, shape.lengthM];
    const sides =
      fit.start === 0
        ? sidesOf(img, cloth, now, short, long)
        : sidesOf(img, cloth, now, long, short);
    return sides ? { fit, sides } : undefined;
  };
  for (const wide of [true, true, false, false]) {
    const view = read();
    if (!view) return undefined;
    const faces = facesSeen(view.fit, shape, noseHeightM);
    const rails = view.sides.map((side, i) => {
      const face = faces[i] as number;
      return wide
        ? railBeyond(side, WIDE_M, Math.min(FARTHEST_M, 1.35 * face + 0.035), face)
        : railBeyond(side, NARROW_M, NARROW_M, face);
    });
    const next = cornersOf(
      view.sides.map((side, i) => {
        const rail = rails[i] as { atM: number; clear: number };
        return edgeLineNear(side, rail.atM, rail.clear);
      }),
    );
    if (!next) return undefined;
    now = next;
    clear = rails.reduce((sum, r) => sum + r.clear, 0) / 4;
  }
  for (const mostPx of [5, 3]) {
    const view = read();
    if (!view) return undefined;
    now = sharpened(img, cloth, now, view.sides, mostPx) ?? now;
  }
  const view = read();
  return view && { corners: now, clear, plainCorners: plainCorners(view.sides) };
}
