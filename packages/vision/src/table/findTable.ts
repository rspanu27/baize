import { CUSHION_TOP_DEPTH_M } from "@baize/tables";
import type { TableSpec } from "@baize/tables";
import {
  ASSUMED_FOCAL_PER_LONG_SIDE,
  cameraFromCorners,
  cameraFromHomography,
} from "../geometry/camera";
import { homographyFromCorners, tableToImage } from "../geometry/homography";
import { toWorkImage } from "../image/pixels";
import type { WorkImage } from "../image/pixels";
import type { Camera, ImagePoint, PhotoImage, TableCorners } from "../types";
import { clothMask, clothCandidates, hasClothHue, tintMask } from "./clothModel";
import type { ClothModel } from "./clothModel";
import { chooseQuad, shapeMisfit, shapeMisfitOffCentre } from "./chooseQuad";
import type { OutlineShape, ShapeFit } from "./chooseQuad";
import { settleOutline } from "./railEdges";
import { edgeLines, edgePixels } from "./outlineLines";
import { cross } from "./quad";
import type { Pt } from "./quad";

/**
 * Finding the table in a photo.
 *
 * 1. The likely cloth colours are read from the photo, its middle first (`clothModel.ts`).
 * 2. For each colour the cloth is the connected area of it around the middle, by several
 *    tests from free to strict. Cushions are covered in the same cloth, so the area runs out
 *    to where the cushions meet the wooden rails.
 * 3. Straight edges of that area are found (`outlineLines.ts`), and the four that together
 *    look most like a table seen by a camera are taken (`chooseQuad.ts`). Things of the
 *    cloth's colour that touch the table in the picture (a shirt, a second table behind it)
 *    add edges but do not move the table's.
 * 4. Each side is settled where the cloth ends at the rail (`railEdges.ts`): the area of
 *    step 2 often stops at the foot of the far cushions, whose faces are darker than the bed.
 * 5. The clearest outline over all colours and tests is kept, or none if it is not clear
 *    enough. It is the playing area plus the cushions all round: the playing area's own
 *    corners are found by mapping the rectangle that is one cushion depth smaller.
 *
 * Limits, stated plainly. The outline is taken to lie in one plane at the height of the
 * cushion noses (the rail tops may be a little higher or lower), and the depth of a cushion
 * is a typical value, not this table's. Both move the corners by a centimetre or two at
 * worst. Which end of the table is the baulk
 * end cannot be seen from the outline: the end nearer the camera is taken as baulk, and the
 * result says that this was a guess. Corners may be outside the photo, up to
 * `CORNER_OUTSIDE_SHARE` of its size, as long as a part of every side can be seen: the sides
 * are extended to find them. A table with a whole side out of view usually gives
 * nothing, and the corners are placed by hand.
 */

export interface FoundTable {
  /** Corners of the playing area (cushion noses), in the order of `TableCorners`. */
  corners: TableCorners;
  /** Corners of the whole cloth-coloured area (out to the rails), same order. */
  outer: TableCorners;
  camera: Camera;
  cloth: ClothModel;
  /** True: which end is baulk was assumed (the nearer end), not seen. */
  baulkEndGuessed: true;
}

/** Longer side of the working copy of the photo, pixels. Enough for corners; fast. */
const WORK_SIDE = 480;
/**
 * A corner found outside the photo may lie at most this share of the photo's width (or
 * height) beyond its edge. The review screen makes as much room around the photo as the
 * corners need.
 */
export const CORNER_OUTSIDE_SHARE = 0.6;
/** Two readings of the corners whose fits differ by less than this fit equally well. */
const FIT_TIE = 1e-3;
/** A difference in log focal length smaller than this does not decide between readings. */
const FOCAL_ODD_MARGIN = 0.25;
/**
 * The shortest focal length taken for a real lens, as a share of the photo's longer side. A
 * phone's ultra-wide camera is about 13 mm in 35 mm terms, and 13 / 36 = 0.36.
 */
const WIDEST_FOCAL = 0.33;
/** How far the cloth area is worn down and grown back, working pixels. */
const OPEN_PX = 3;
/** Opposite sides whose lengths in the photo differ by less than this share show no perspective to speak of. */
const FLAT_VIEW = 0.2;

/** Longer side of the finer copy in which the sides are settled, pixels. */
const CLOSE_SIDE = 1200;
/** At most this many straight edges of a cloth area are compared, each with at least so many pixels. */
const MOST_LINES = 24;
const FEWEST_ON_LINE = 12;
/** Two outlines whose corners are all this near each other are the same, working pixels. */
const SAME_OUTLINE = 1.5;
/**
 * The score of an outline is that of `chooseQuad` (up to about 2.5) plus how clearly the
 * cloth ends along its sides (0 to 1). One above `SURE` is taken without looking further;
 * one below `LEAST` is not reported. Set on real and rendered pictures (docs/DATASETS.md,
 * 2026-12-23): at 2.3 nearly every right outline is kept and most wrong ones are not.
 */
const SURE = 2.6;
const LEAST = 2.3;
/**
 * Farthest a settled outline may be from the picture of a rectangle of the table's proportions
 * (`ShapeFit.misfit`); it is known better than the rough one, so the limit is closer.
 */
const MAX_SETTLED_MISFIT = 0.075;
/**
 * How far from the middle of the picture the lens may look, as a share of the picture's longer
 * side. It looks at the middle of an untouched photo, but a phone that steadies or straightens a
 * video crops it, seldom evenly. Set on the owner's videos (docs/DATASETS.md, 2026-12-26), where
 * right outlines of a table seen from low down miss its proportions by up to 0.10 with the lens
 * in the middle; 0.05 finds no more.
 */
const LENS_OFF_CENTRE = 0.03;
/**
 * An outline with more corners than this without a pocket is no table. Two are allowed because
 * far pockets are small and blurred, and some have the cloth's hue. Never more than two on the
 * tables of the measured sets.
 */
const MOST_PLAIN_CORNERS = 2;
/** A cloth with less tint than this is grey, black or white: only its brightness sets it apart. */
const NEUTRAL_TINT = 0.12;
/** Brightness, as a share of the cloth's, that a neutral cloth keeps to in the strictest test. */
const EVEN_DARKEST = 0.72;
const EVEN_BRIGHTEST = 1.4;
/** What an area's size counts beside the part of it in the middle of the picture. */
const SIZE_COUNTS = 0.02;

/**
 * Where the cloth may be: the connected area around the middle of the picture, by several
 * tests from the freest to the strictest. A free test keeps the cloth in one piece across
 * shadows but may take in a rail of the cloth's own hue; a strict one leaves the rail out but
 * may lose cloth in shadow. A neutral cloth gets one more, stricter in brightness, and that
 * once more with thin necks cut, because floors and walls are often of the same grey. Each
 * area gives its own outline and the clearest of them is kept.
 */
function clothAreas(img: WorkImage, cloth: ClothModel): (() => Uint8Array | undefined)[] {
  const usual = clothMask(img, cloth);
  const strict = tintMask(img, cloth);
  const loose = usual.slice();
  for (let at = 0; at < loose.length; at++) {
    if (
      loose[at] !== 1 &&
      hasClothHue(cloth, img.y[at] as number, img.cb[at] as number, img.cr[at] as number)
    ) {
      loose[at] = 1;
    }
  }
  const areas = [loose, usual, strict].map((mask) => () => clothRegion(img, mask));
  if (Math.hypot(cloth.tintB, cloth.tintR) < NEUTRAL_TINT) {
    const even = strict.map((v, at) => {
      const luma = img.y[at] as number;
      return v === 1 && luma > EVEN_DARKEST * cloth.y && luma < EVEN_BRIGHTEST * cloth.y ? 1 : 0;
    });
    areas.push(
      () => clothRegion(img, even),
      () => {
        const whole = clothRegion(img, even);
        return whole ? opened(img, whole) : undefined;
      },
    );
  }
  return areas;
}

/**
 * The connected area of cloth that covers most of the middle of the picture. Size counts a
 * little too, for a table that is not in the middle at all.
 */
function clothRegion(img: WorkImage, mask: Uint8Array): Uint8Array | undefined {
  const { width, height } = img;
  const label = new Int32Array(width * height).fill(-1);
  const stack = new Int32Array(width * height);
  const cx0 = Math.floor(width * 0.3);
  const cx1 = Math.ceil(width * 0.7);
  const cy0 = Math.floor(height * 0.3);
  const cy1 = Math.ceil(height * 0.7);
  let bestLabel = -1;
  let best = 0;
  let next = 0;
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const start = j * width + i;
      if (mask[start] !== 1 || label[start] !== -1) continue;
      const id = next++;
      let top = 0;
      stack[top++] = start;
      label[start] = id;
      let size = 0;
      let central = 0;
      while (top > 0) {
        const at = stack[--top] as number;
        size++;
        const x = at % width;
        const y = (at - x) / width;
        if (x >= cx0 && x < cx1 && y >= cy0 && y < cy1) central++;
        if (x > 0 && mask[at - 1] === 1 && label[at - 1] === -1) {
          label[at - 1] = id;
          stack[top++] = at - 1;
        }
        if (x < width - 1 && mask[at + 1] === 1 && label[at + 1] === -1) {
          label[at + 1] = id;
          stack[top++] = at + 1;
        }
        if (y > 0 && mask[at - width] === 1 && label[at - width] === -1) {
          label[at - width] = id;
          stack[top++] = at - width;
        }
        if (y < height - 1 && mask[at + width] === 1 && label[at + width] === -1) {
          label[at + width] = id;
          stack[top++] = at + width;
        }
      }
      if (central + SIZE_COUNTS * size > best) {
        best = central + SIZE_COUNTS * size;
        bestLabel = id;
      }
    }
  }
  if (bestLabel < 0) return undefined;
  const region = new Uint8Array(width * height);
  for (let at = 0; at < region.length; at++) if (label[at] === bestLabel) region[at] = 1;
  return region;
}

/**
 * The region with everything thinner than about twice `OPEN_PX` removed: worn down by that
 * many pixels, reduced to the piece that covers the middle, and grown back.
 */
function opened(img: WorkImage, region: Uint8Array): Uint8Array | undefined {
  const { width, height } = img;
  const pass = (src: Uint8Array, grow: boolean): Uint8Array => {
    let cur = src;
    for (let step = 0; step < OPEN_PX; step++) {
      const next = new Uint8Array(width * height);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const at = y * width + x;
          const l = x > 0 ? (cur[at - 1] as number) : 0;
          const r = x < width - 1 ? (cur[at + 1] as number) : 0;
          const u = y > 0 ? (cur[at - width] as number) : 0;
          const d = y < height - 1 ? (cur[at + width] as number) : 0;
          const c = cur[at] as number;
          next[at] = grow ? (c | l | r | u | d ? 1 : 0) : c & l & r & u & d ? 1 : 0;
        }
      }
      cur = next;
    }
    return cur;
  };
  const core = clothRegion(img, pass(region, false));
  if (!core) return undefined;
  const grown = pass(core, true);
  // Growing back never goes beyond what was there.
  for (let at = 0; at < grown.length; at++) if (region[at] !== 1) grown[at] = 0;
  return grown;
}

interface Outline {
  /** Corners of the cloth out to the rails, going round, in pixels of the working copy. */
  corners: Pt[];
  cloth: ClothModel;
  score: number;
}

/** True when every corner of one outline is beside the same corner of the other. */
function sameOutline(a: readonly Pt[], b: readonly Pt[]): boolean {
  return a.every((p, i) => {
    const q = b[i] as Pt;
    return Math.hypot(p.x - q.x, p.y - q.y) < SAME_OUTLINE;
  });
}

/**
 * The clearest outline over the likely cloth colours and the tests for each, if clear enough.
 * In a picture that may be cropped, one that has the table's proportions only when the lens looks
 * off the middle counts when no other is found.
 */
function clearestOutline(
  img: WorkImage,
  /** The same photo, finer, for settling the sides. */
  close: WorkImage,
  shape: OutlineShape,
  noseHeightM: number,
  /** Whether the picture may be cropped off centre. */
  cropped: boolean,
): Outline | undefined {
  const reach = Math.ceil(Math.hypot(img.width, img.height)) + 2;
  const k = img.scale / close.scale;
  let best: Outline | undefined;
  let bestOffCentre: Outline | undefined;
  for (const cloth of clothCandidates(img)) {
    const tried: Pt[][] = [];
    for (const area of clothAreas(img, cloth)) {
      const region = area();
      if (!region) continue;
      const edge = edgePixels(region, img.width, img.height);
      const lines = edgeLines(edge, reach, MOST_LINES, FEWEST_ON_LINE);
      const quad = chooseQuad(lines, region, img.width, img.height, reach, shape);
      if (!quad || tried.some((t) => sameOutline(t, quad.corners))) continue;
      tried.push(quad.corners);
      const rough = quad.corners.map((p) => ({ x: p.x * k, y: p.y * k }));
      const settled = settleOutline(close, cloth, rough, shape, noseHeightM);
      if (!settled || settled.plainCorners > MOST_PLAIN_CORNERS) continue;
      // Moving the sides can spoil the shape: judge it again.
      const fits = (fit: ShapeFit | undefined) => fit && fit.misfit <= MAX_SETTLED_MISFIT;
      const { width, height } = close;
      const centred = fits(shapeMisfit(settled.corners, shape, width, height));
      if (!centred) {
        const off = LENS_OFF_CENTRE * Math.max(width, height);
        if (!cropped || !fits(shapeMisfitOffCentre(settled.corners, shape, width, height, off))) {
          continue;
        }
      }
      const score = quad.score + settled.clear;
      const before = centred ? best : bestOffCentre;
      if (before && score <= before.score) continue;
      const outline = {
        corners: settled.corners.map((p) => ({ x: p.x / k, y: p.y / k })),
        cloth,
        score,
      };
      if (!centred) {
        bestOffCentre = outline;
        continue;
      }
      best = outline;
      if (score > SURE) return best;
    }
  }
  return [best, bestOffCentre].find((o) => o && o.score >= LEAST);
}

/**
 * Finds the table in a photo, or returns undefined when it cannot be found with confidence
 * (no clear cloth, a whole side out of view, or an outline that is not a table seen from
 * above).
 */
export function findTable(
  image: PhotoImage,
  table: TableSpec,
  /** Height above the cloth of the cushion tops and noses; the nose height by default. */
  cornerHeightM: number = table.cushion.noseHeightM,
  /** See `ImportOptions.cropped`. */
  cropped = false,
): FoundTable | undefined {
  const img = toWorkImage(image, WORK_SIDE);
  if (img.width < 16 || img.height < 16) return undefined;
  const found = clearestOutline(
    img,
    toWorkImage(image, CLOSE_SIDE),
    {
      widthM: table.playingArea.widthM + 2 * CUSHION_TOP_DEPTH_M,
      lengthM: table.playingArea.lengthM + 2 * CUSHION_TOP_DEPTH_M,
      depthM: CUSHION_TOP_DEPTH_M,
    },
    cornerHeightM,
    cropped,
  );
  if (!found) return undefined;
  const { corners: fine, cloth } = found;
  const cut = fine.some((p) => p.x < 0 || p.y < 0 || p.x > img.width || p.y > img.height);

  // Into photo pixels, and into the order in which a table's corners appear from above:
  // clockwise on the screen (v grows downwards).
  let quad: ImagePoint[] = fine.map((p) => ({ u: p.x * img.scale, v: p.y * img.scale }));
  const turn = cross(
    { x: (quad[0] as ImagePoint).u, y: (quad[0] as ImagePoint).v },
    { x: (quad[1] as ImagePoint).u, y: (quad[1] as ImagePoint).v },
    { x: (quad[2] as ImagePoint).u, y: (quad[2] as ImagePoint).v },
  );
  // Table corners (0,0), (W,0), (W,L), (0,L) are counter-clockwise in table coordinates with
  // y up, which is counter-clockwise in the image too only if v pointed up; v points down.
  if (turn > 0) quad = [...quad].reverse();

  const d = CUSHION_TOP_DEPTH_M;
  const outerW = table.playingArea.widthM + 2 * d;
  const outerL = table.playingArea.lengthM + 2 * d;
  // Which pair of sides is the long one: read the corners starting from each of the four,
  // and keep the reading in which they best fit a rectangle of the table's shape. Opposite
  // starts are the same table turned end for end and fit equally well; of those two, the
  // baulk end is taken to be the one nearer the camera.
  interface Reading {
    outer: TableCorners;
    camera: Camera;
    h: NonNullable<ReturnType<typeof homographyFromCorners>>;
  }
  const readings: (Reading | undefined)[] = [0, 1, 2, 3].map((start) => {
    const outer = [0, 1, 2, 3].map(
      (k) => quad[(start + k) % 4] as ImagePoint,
    ) as unknown as TableCorners;
    const h = homographyFromCorners(outer, outerW, outerL);
    const camera = h ? cameraFromHomography(h, image.widthPx, image.heightPx) : undefined;
    return h && camera ? { outer, camera, h } : undefined;
  });
  // No phone sees wider than `WIDEST_FOCAL`: a reading that needs such a lens is the wrong one,
  // however well its numbers agree.
  const widest = WIDEST_FOCAL * Math.max(image.widthPx, image.heightPx);
  const misfitOfOne = (r: Reading | undefined): number => {
    if (!r) return 2;
    const { focalMisfit, focalSource, focalPx } = r.camera;
    return focalMisfit + (focalSource === "estimated" && focalPx < widest ? 1 : 0);
  };
  const misfitOf = (a: Reading | undefined, b: Reading | undefined): number =>
    Math.min(misfitOfOne(a), misfitOfOne(b));
  let pair: [Reading | undefined, Reading | undefined] = [readings[0], readings[2]];
  const other: [Reading | undefined, Reading | undefined] = [readings[1], readings[3]];
  const fit = misfitOf(...pair);
  const otherFit = misfitOf(...other);
  // Seen from above, or from far away through a long lens, the table shows hardly any
  // perspective, and its long sides are simply the longer ones in the photo. The fit of the
  // focal length means little there and must not overrule that.
  const len = (i: number): number => {
    const a = quad[i] as ImagePoint;
    const b = quad[(i + 1) % 4] as ImagePoint;
    return Math.hypot(b.u - a.u, b.v - a.v);
  };
  const even = (a: number, b: number): boolean => Math.abs(a - b) < FLAT_VIEW * Math.max(a, b);
  const flat = even(len(0), len(2)) && even(len(1), len(3));
  const evenSides = len(0) + len(2);
  const oddSides = len(1) + len(3);
  if (flat && !even(evenSides, oddSides)) {
    // Side 0 of a reading is a short side: readings 0 and 2 start on even sides.
    if (evenSides > oddSides) pair = other;
  } else if (Math.abs(otherFit - fit) > FIT_TIE) {
    if (otherFit < fit) pair = other;
  } else {
    // The fit says nothing when the photo gives only one equation for the focal length
    // (seen square on from an end or a side) or none (seen from straight above). Then the
    // reading whose focal length is more like a phone's wins; failing that, the longer
    // sides in the photo are taken as the long sides of the table.
    const odd = (r: Reading | undefined): number =>
      r
        ? Math.abs(
            Math.log(
              r.camera.focalPx /
                (ASSUMED_FOCAL_PER_LONG_SIDE * Math.max(image.widthPx, image.heightPx)),
            ),
          )
        : Infinity;
    const oddPair = Math.min(odd(pair[0]), odd(pair[1]));
    const oddOther = Math.min(odd(other[0]), odd(other[1]));
    // Side 0 of a reading is a short (baulk) side.
    const side = (r: Reading | undefined): number =>
      r ? Math.hypot(r.outer[1].u - r.outer[0].u, r.outer[1].v - r.outer[0].v) : Infinity;
    if (Math.abs(oddOther - oddPair) > FOCAL_ODD_MARGIN) {
      if (oddOther < oddPair) pair = other;
    } else if (side(other[0]) < side(pair[0])) {
      pair = other;
    }
  }
  const [first, second] = pair;
  const best =
    first && second
      ? first.camera.position.y <= second.camera.position.y
        ? first
        : second
      : (first ?? second);
  if (!best) return undefined;
  const h = best.h;
  const inner = [
    { x: d, y: d },
    { x: outerW - d, y: d },
    { x: outerW - d, y: outerL - d },
    { x: d, y: outerL - d },
  ].map((p) => tableToImage(h, p)) as unknown as TableCorners;
  // The camera in the playing area's own coordinates.
  if (cut) {
    // The corner the person sees and may move must be within the room the review screen
    // leaves around the photo.
    const mu = CORNER_OUTSIDE_SHARE * image.widthPx;
    const mv = CORNER_OUTSIDE_SHARE * image.heightPx;
    const far = inner.some(
      (c) => c.u < -mu || c.u > image.widthPx + mu || c.v < -mv || c.v > image.heightPx + mv,
    );
    if (far) return undefined;
  }
  const hInner = homographyFromCorners(inner, table.playingArea.widthM, table.playingArea.lengthM);
  // The outline is the top of the cushions, so its plane is at about nose height.
  const camera = hInner
    ? cameraFromCorners(hInner, image.widthPx, image.heightPx, cornerHeightM)
    : undefined;
  if (!camera) return undefined;
  return { corners: inner, outer: best.outer, camera, cloth, baulkEndGuessed: true };
}
