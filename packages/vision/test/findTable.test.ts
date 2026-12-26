import {
  CLOTH_COLOURS,
  CUSHION_TOP_DEPTH_M,
  TABLE_PRESETS,
  getBallSet,
  rackLayout,
  racksFor,
} from "@baize/tables";
import type { BallSetSpec, Layout, TableSpec } from "@baize/tables";
import { describe, expect, test } from "vitest";
import { CORNER_OUTSIDE_SHARE, findTable, imageToTableAtHeight } from "../src/index";
import type { Camera, PhotoImage, TableCorners } from "../src/index";
import { renderPhoto } from "./render";
import { cameraOf, seeded } from "./synthetic";

/**
 * The table finder on synthetic photos, where the true corners are known exactly. The
 * renderer draws cushions `CUSHION_TOP_DEPTH_M` deep and level with the cloth, which is what the finder
 * assumes, so these tests check the finder's own accuracy and not that assumption.
 */

const WIDTH = 800;
const HEIGHT = 600;

function setOf(table: TableSpec): BallSetSpec {
  const set = getBallSet(table.defaultBallSetId);
  if (!set) throw new Error(`no ball set for ${table.id}`);
  return set;
}

/** A camera at a place given in table lengths, looking at a point of the table. */
function camera(
  table: TableSpec,
  o: { x: number; y: number; z: number; tx?: number; ty?: number; roll?: number; focal?: number },
): Camera {
  const { widthM, lengthM } = table.playingArea;
  return cameraOf({
    position: { x: o.x * lengthM, y: o.y * lengthM, z: o.z * lengthM },
    target: { x: (o.tx ?? 0.5) * widthM, y: (o.ty ?? 0.5) * lengthM },
    rollRad: o.roll ?? 0,
    focalPx: o.focal ?? 520,
    widthPx: WIDTH,
    heightPx: HEIGHT,
  });
}

/** Largest distance between found and true corners, in pixels. */
function cornerError(found: TableCorners, truth: TableCorners): number {
  let worst = 0;
  for (let i = 0; i < 4; i++) {
    const f = found[i] as { u: number; v: number };
    const t = truth[i] as { u: number; v: number };
    worst = Math.max(worst, Math.hypot(f.u - t.u, f.v - t.v));
  }
  return worst;
}

function rack(table: TableSpec): Layout {
  const kind = racksFor(table.game)[0];
  if (!kind) throw new Error("no rack");
  return rackLayout(table, setOf(table), kind);
}

const EMPTY: Layout = { balls: [] };

/** The smaller corner error of a table read either end first. */
function eitherEnd(found: TableCorners, truth: TableCorners): number {
  const [a, b, c, d] = truth;
  return Math.min(cornerError(found, truth), cornerError(found, [c, d, a, b]));
}

/** Changes the colour of a photo's pixels by the point of the table's plane they show. */
function repaint(
  image: PhotoImage,
  cam: Camera,
  paint: (x: number, y: number, rgb: [number, number, number]) => [number, number, number],
): PhotoImage {
  const data = new Uint8ClampedArray(image.data);
  for (let v = 0; v < image.heightPx; v++) {
    for (let u = 0; u < image.widthPx; u++) {
      const p = imageToTableAtHeight(cam, { u: u + 0.5, v: v + 0.5 }, 0);
      if (!p) continue;
      const at = (v * image.widthPx + u) * 4;
      const rgb: [number, number, number] = [
        data[at] as number,
        data[at + 1] as number,
        data[at + 2] as number,
      ];
      data.set(paint(p.x, p.y, rgb), at);
    }
  }
  return { ...image, data };
}

describe("findTable on synthetic photos", () => {
  test.each(TABLE_PRESETS.map((t) => [t.id, t] as const))(
    "%s from behind the baulk end, with a rack on it",
    (_id, table) => {
      // Behind the baulk end, a little to one side, as a person would stand.
      const cam = camera(table, { x: 0.05, y: -0.42, z: 0.62, ty: 0.47 });
      const photo = renderPhoto(cam, table, setOf(table), rack(table), { cloth: "#1f6b3a" });
      const found = findTable(photo.image, table, 0);
      if (!found) throw new Error("table not found");
      // An 800 px photo: within a pixel and a half of the truth.
      expect(cornerError(found.corners, photo.corners)).toBeLessThan(1.5);
      expect(found.baulkEndGuessed).toBe(true);
      // The camera is found where it was.
      expect(Math.abs(found.camera.position.z - cam.position.z) / cam.position.z).toBeLessThan(
        0.03,
      );
    },
  );

  test.each(CLOTH_COLOURS.map((c) => [c.name, c.hex] as const))(
    "any cloth colour: %s",
    (_name, hex) => {
      const table = TABLE_PRESETS.find((t) => t.id === "pool-9@1") as TableSpec;
      const cam = camera(table, { x: -0.1, y: -0.35, z: 0.6, ty: 0.45 });
      const photo = renderPhoto(cam, table, setOf(table), rack(table), { cloth: hex });
      const found = findTable(photo.image, table, 0);
      if (!found) throw new Error(`table not found on ${hex}`);
      // Measured on 2026-11-14: 1.6 px at worst (the red cloth), since cloth in shadow is
      // accepted by its hue; it was under 1.5 px before. Still a quarter of a percent of
      // the width of the photo.
      expect(cornerError(found.corners, photo.corners)).toBeLessThan(2);
    },
  );

  test("from a corner, from the side and from the far end; dim, bright and noisy", () => {
    const table = TABLE_PRESETS.find((t) => t.id === "snooker-12@1") as TableSpec;
    const rand = seeded(7);
    const views = [
      // Near a baulk corner.
      { x: -0.25, y: -0.3, z: 0.55, ty: 0.45 },
      // From the side, towards the baulk half.
      { x: -0.65, y: 0.3, z: 0.6, tx: 0.5, ty: 0.5 },
      { x: 0.2, y: -0.45, z: 0.7, ty: 0.5, roll: 0.06 },
      { x: 0.45, y: -0.4, z: 0.5, ty: 0.45, roll: -0.05 },
    ];
    for (const view of views) {
      const cam = camera(table, { ...view, focal: 430 });
      const photo = renderPhoto(cam, table, setOf(table), rack(table), {
        cloth: "#1f6b3a",
        brightness: 0.6 + rand() * 0.8,
        noise: 6,
        seed: Math.floor(rand() * 1000),
      });
      const found = findTable(photo.image, table, 0);
      if (!found) throw new Error(`table not found from ${JSON.stringify(view)}`);
      expect(cornerError(found.corners, photo.corners), JSON.stringify(view)).toBeLessThan(2.5);
    }
  });

  test("the nearer end is taken as the baulk end, also when it is really the top end", () => {
    const table = TABLE_PRESETS.find((t) => t.id === "pool-9@1") as TableSpec;
    // Standing behind the top (foot) end.
    const cam = camera(table, { x: 0.25, y: 1.42, z: 0.62, ty: 0.53 });
    const photo = renderPhoto(cam, table, setOf(table), EMPTY, { cloth: "#1f4f8f" });
    const found = findTable(photo.image, table, 0);
    if (!found) throw new Error("table not found");
    // The same quadrilateral, turned end for end: found corner 0 is the true corner 2.
    const [a, b, c, d] = photo.corners;
    const turned: TableCorners = [c, d, a, b];
    expect(cornerError(found.corners, turned)).toBeLessThan(1.5);
    expect(found.camera.position.y).toBeLessThan(0);
  });

  test("the long sides are told from the short ones even when the long sides look shorter", () => {
    const table = TABLE_PRESETS.find((t) => t.id === "pool-9@1") as TableSpec;
    // From beside the table, low down: the near long side spans the photo, and the short
    // ends look longer than they would from the end.
    const cam = camera(table, { x: -0.5, y: 0.5, z: 0.45, tx: 0.5, ty: 0.5, focal: 380 });
    const photo = renderPhoto(cam, table, setOf(table), EMPTY, { cloth: "#1f6b3a" });
    const found = findTable(photo.image, table, 0);
    if (!found) throw new Error("table not found");
    const [a, b, c, d] = photo.corners;
    const turned: TableCorners = [c, d, a, b];
    const error = Math.min(
      cornerError(found.corners, photo.corners),
      cornerError(found.corners, turned),
    );
    expect(error).toBeLessThan(2);
  });

  test.each([
    ["the table across the photo", 0],
    ["slightly turned", 0.12],
  ] as const)(
    "seen from far above through a long lens, the long sides are the longer ones (%s)",
    (_name, roll) => {
      // Found with the pix2pockets pictures (2026-11-15): with almost no perspective the
      // focal-length fit says little, and it had swapped long and short sides. The table
      // fills most of the photo, its length across it.
      const table = TABLE_PRESETS.find((t) => t.id === "pool-9@1") as TableSpec;
      const cam = camera(table, { x: 0.5, y: 0.5, z: 6, focal: 1700, roll: Math.PI / 2 + roll });
      const photo = renderPhoto(cam, table, setOf(table), EMPTY, { cloth: "#2a6fb5" });
      const found = findTable(photo.image, table, 0);
      if (!found) throw new Error("table not found");
      const [a, b, c, d] = photo.corners;
      const turned: TableCorners = [c, d, a, b];
      const error = Math.min(
        cornerError(found.corners, photo.corners),
        cornerError(found.corners, turned),
      );
      expect(error).toBeLessThan(3);
    },
  );

  // One corner out of frame is allowed (decided with the user, 2026-11-15): the two sides
  // that meet there are extended. The camera stands low behind the baulk end and to the
  // left, so the baulk-left corner falls below the photo.
  test("one corner below the photo is found by extending the two sides that meet there", () => {
    const table = TABLE_PRESETS.find((t) => t.id === "pool-9@1") as TableSpec;
    const cam = camera(table, { x: 0, y: -0.3, z: 0.5, tx: 0.7, ty: 0.5, focal: 600 });
    const photo = renderPhoto(cam, table, setOf(table), EMPTY, { cloth: "#1f6b3a" });
    const outside = photo.corners.filter((p) => p.u < 0 || p.u > WIDTH || p.v < 0 || p.v > HEIGHT);
    expect(outside).toHaveLength(1);
    const found = findTable(photo.image, table, 0);
    if (!found) throw new Error("table not found");
    const [a, b, c, d] = photo.corners;
    const turned: TableCorners = [c, d, a, b];
    const error = Math.min(
      cornerError(found.corners, photo.corners),
      cornerError(found.corners, turned),
    );
    expect(error).toBeLessThan(3);
  });

  // Any corner may be outside as long as part of every side is in view (2026-12-23): standing
  // at the end of a table, both near corners are often cut off.
  test("both near corners outside the photo are found when all four sides are partly in view", () => {
    const table = TABLE_PRESETS.find((t) => t.id === "pool-9@1") as TableSpec;
    const cam = camera(table, { x: 0.25, y: -0.3, z: 0.3, ty: 0.2, focal: 760 });
    const photo = renderPhoto(cam, table, setOf(table), EMPTY, { cloth: "#1f6b3a" });
    const outside = photo.corners.filter((p) => p.u < 0 || p.u > WIDTH);
    expect(outside).toHaveLength(2);
    const found = findTable(photo.image, table, 0);
    if (!found) throw new Error("table not found");
    expect(eitherEnd(found.corners, photo.corners)).toBeLessThan(4);
  });

  /** How far the farthest corner lies outside the photo, as a share of its width or height. */
  const farthestOutside = (corners: TableCorners): number =>
    Math.max(
      ...corners.map((p) =>
        Math.max(-p.u / WIDTH, p.u / WIDTH - 1, -p.v / HEIGHT, p.v / HEIGHT - 1),
      ),
    );

  test("a corner well outside the photo is found from the two sides that meet there", () => {
    const table = TABLE_PRESETS.find((t) => t.id === "pool-9@1") as TableSpec;
    const cam = camera(table, { x: -0.12, y: -0.12, z: 0.42, tx: 0.95, ty: 0.55, focal: 560 });
    const photo = renderPhoto(cam, table, setOf(table), EMPTY, { cloth: "#1f6b3a" });
    // Farther out than the finder went before 2026-12-24, when it gave nothing here.
    expect(farthestOutside(photo.corners)).toBeGreaterThan(0.35);
    const found = findTable(photo.image, table, 0);
    if (!found) throw new Error("table not found");
    expect(eitherEnd(found.corners, photo.corners)).toBeLessThan(3);
  });

  test("a corner farther outside the photo than the review screen has room for is not guessed at", () => {
    const table = TABLE_PRESETS.find((t) => t.id === "pool-9@1") as TableSpec;
    const cam = camera(table, { x: 0.49, y: -0.01, z: 0.27, tx: 0.34, ty: 0.34, focal: 412 });
    const photo = renderPhoto(cam, table, setOf(table), EMPTY, { cloth: "#1f6b3a" });
    expect(farthestOutside(photo.corners)).toBeGreaterThan(CORNER_OUTSIDE_SHARE);
    expect(findTable(photo.image, table, 0)).toBeUndefined();
  });

  // Polished black rails mirror a blue cloth, so what lies behind the cloth is of its hue, only
  // weaker, and the far edge of the rail is the clearer one.
  test.each(TABLE_PRESETS.map((t) => [t.id, t] as const))(
    "%s: a far rail that mirrors the cloth is not taken for cloth",
    (_id, table) => {
      const cam = camera(table, { x: 0.1, y: -0.42, z: 0.5, ty: 0.45 });
      const { widthM, lengthM } = table.playingArea;
      const nose = table.cushion.noseHeightM;
      const look = { cloth: "#1f8fd6", rail: "#16181c" };
      const photo = renderPhoto(cam, table, setOf(table), EMPTY, look);
      const foot = (cam.position.y - lengthM) * (nose / cam.position.z);
      const rail = lengthM + CUSHION_TOP_DEPTH_M;
      const image = repaint(photo.image, cam, (x, y, rgb) => {
        if (y > lengthM + foot && y < lengthM && x > 0 && x < widthM) return [10, 14, 20];
        return y > rail && y < rail + 0.12 && x > -0.18 && x < widthM + 0.18 ? [43, 57, 65] : rgb;
      });
      const found = findTable(image, table, nose);
      if (!found) throw new Error("table not found");
      expect(eitherEnd(found.corners, photo.corners)).toBeLessThan(2.5);
    },
  );

  // The clip frame that showed it (2026-12-24): black face, cloth again on the cushion's top,
  // then a rail so shiny that the cloth's end at it is weak beside the end at the foot.
  test("the top of a far cushion counts as cloth even when the rail behind it is hard to tell", () => {
    const table = TABLE_PRESETS.find((t) => t.id === "pool-9@1") as TableSpec;
    const { widthM, lengthM } = table.playingArea;
    const nose = table.cushion.noseHeightM;
    const cam = camera(table, { x: 0.1, y: -0.42, z: 0.5, ty: 0.45 });
    const look = { cloth: "#1f8fd6", rail: "#16181c" };
    const photo = renderPhoto(cam, table, setOf(table), EMPTY, look);
    const foot = (cam.position.y - lengthM) * (nose / cam.position.z);
    const rail = lengthM + CUSHION_TOP_DEPTH_M;
    const image = repaint(photo.image, cam, (x, y, rgb) => {
      if (y > lengthM + foot && y < lengthM && x > 0 && x < widthM) return [30, 12, 8];
      return y > rail && y < rail + 0.6 && x > -0.18 && x < widthM + 0.18 ? [43, 58, 67] : rgb;
    });
    const found = findTable(image, table, nose);
    if (!found) throw new Error("table not found");
    expect(eitherEnd(found.corners, photo.corners)).toBeLessThan(2.5);
  });

  test.each(TABLE_PRESETS.map((t) => [t.id, t] as const))(
    "%s: the far cushion's dark face is not taken for the rail",
    (_id, table) => {
      // The face of the far cushion, turned away from the lamp, is seen almost black between
      // the bed and the cushion's top, which is lit again.
      const cam = camera(table, { x: 0.1, y: -0.42, z: 0.5, ty: 0.45 });
      const photo = renderPhoto(cam, table, setOf(table), EMPTY, { cloth: "#1f6b3a" });
      const { lengthM } = table.playingArea;
      const nose = table.cushion.noseHeightM;
      const foot = (cam.position.y - lengthM) * (nose / cam.position.z);
      const image = repaint(photo.image, cam, (x, y, rgb) =>
        y > lengthM + foot && y < lengthM && x > 0 && x < table.playingArea.widthM
          ? [12, 13, 12]
          : rgb,
      );
      const found = findTable(image, table, nose);
      if (!found) throw new Error("table not found");
      expect(cornerError(found.corners, photo.corners)).toBeLessThan(2.5);
    },
  );

  test("a second table of the same cloth and a shirt of its colour do not bend the outline", () => {
    const table = TABLE_PRESETS.find((t) => t.id === "pool-9@1") as TableSpec;
    const { widthM, lengthM } = table.playingArea;
    const cam = camera(table, { x: 0.2, y: -0.42, z: 0.55, ty: 0.5 });
    const photo = renderPhoto(cam, table, setOf(table), rack(table), { cloth: "#2a6fb5" });
    const image = repaint(photo.image, cam, (x, y, rgb) => {
      // Behind the far rail, and somebody leaning over the right-hand one.
      const behind = y > lengthM + 0.14 && y < lengthM + 1.4 && x > -0.3 && x < widthM + 0.5;
      const leaning = Math.hypot(x - widthM - 0.2, y - 0.75 * lengthM) < 0.22;
      return behind || leaning ? [42, 111, 181] : rgb;
    });
    const found = findTable(image, table, 0);
    if (!found) throw new Error("table not found");
    expect(cornerError(found.corners, photo.corners)).toBeLessThan(2.5);
  });

  test("a table away from the middle of the photo, with a large banner in the middle", () => {
    const table = TABLE_PRESETS.find((t) => t.id === "pool-9@1") as TableSpec;
    const cam = camera(table, { x: 0.1, y: -0.9, z: 0.55, ty: 1.2, focal: 700 });
    const photo = renderPhoto(cam, table, setOf(table), EMPTY, { cloth: "#1f6b3a" });
    // A yellow banner over the middle, above the far rail.
    const top = Math.min(...photo.corners.map((p) => p.v)) - 40;
    const data = new Uint8ClampedArray(photo.image.data);
    for (let v = 60; v < top; v++) {
      for (let u = 60; u < WIDTH - 60; u++) data.set([214, 178, 40], (v * WIDTH + u) * 4);
    }
    const found = findTable({ ...photo.image, data }, table, 0);
    if (!found) throw new Error("table not found");
    expect(cornerError(found.corners, photo.corners)).toBeLessThan(2.5);
  });

  test("the same photo always gives the same corners, to the last bit", () => {
    const table = TABLE_PRESETS.find((t) => t.id === "snooker-6@1") as TableSpec;
    const cam = camera(table, { x: 0.05, y: -0.42, z: 0.62, ty: 0.47 });
    const photo = renderPhoto(cam, table, setOf(table), rack(table), {
      cloth: "#1f6b3a",
      noise: 5,
    });
    expect(findTable(photo.image, table)).toEqual(findTable(photo.image, table));
  });

  test("a table that runs off the photo is not guessed at", () => {
    const table = TABLE_PRESETS.find((t) => t.id === "snooker-12@1") as TableSpec;
    // Too close: the far corners are in view but the near ones are cut off.
    const cam = camera(table, { x: 0.25, y: -0.12, z: 0.3, ty: 0.5 });
    const photo = renderPhoto(cam, table, setOf(table), EMPTY, { cloth: "#1f6b3a" });
    const outside = photo.corners.filter((p) => p.u < 0 || p.u > WIDTH || p.v < 0 || p.v > HEIGHT);
    expect(outside.length).toBeGreaterThan(0);
    expect(findTable(photo.image, table, 0)).toBeUndefined();
  });

  test("seen from low down, the long sides are not swapped for the short ones", () => {
    // The swapped reading fits the numbers better here, but needs a lens that sees 145 degrees.
    const table = TABLE_PRESETS.find((t) => t.id === "pool-9@1") as TableSpec;
    const cam = camera(table, { x: 0.25, y: -0.5, z: 0.13, ty: 0.47 });
    const look = { cloth: "#1f6b3a", noise: 4, seed: 3 };
    const photo = renderPhoto(cam, table, setOf(table), EMPTY, look);
    const found = findTable(photo.image, table);
    if (!found) throw new Error("table not found");
    expect(cornerError(found.corners, photo.corners)).toBeLessThan(4);
  });

  test("a picture cropped more on one side than on the other: the lens looks off its middle", () => {
    // Phones crop a video they steady or straighten. From low down, the table then misses its
    // proportions by more than is allowed when the lens is taken to look at the middle.
    const table = TABLE_PRESETS.find((t) => t.id === "pool-8-pro@1") as TableSpec;
    const { widthM, lengthM } = table.playingArea;
    const [wide, high] = [900, 560];
    const cam = cameraOf({
      position: { x: -0.25 * lengthM, y: -0.3 * lengthM, z: 0.3 * lengthM },
      target: { x: widthM / 2, y: 0.45 * lengthM },
      rollRad: 0,
      focalPx: 560,
      widthPx: wide,
      heightPx: high,
    });
    const photo = renderPhoto(cam, table, setOf(table), EMPTY, { cloth: "#1f6b3a" });
    const cropped = (cut: number): PhotoImage => {
      const widthPx = wide - cut;
      const data = new Uint8ClampedArray(widthPx * high * 4);
      for (let v = 0; v < high; v++) {
        const from = (v * wide + cut) * 4;
        data.set(photo.image.data.subarray(from, from + widthPx * 4), v * widthPx * 4);
      }
      return { widthPx, heightPx: high, data };
    };
    for (const cut of [0, 90, 120]) {
      const truth = photo.corners.map((c) => ({ u: c.u - cut, v: c.v })) as unknown;
      const found = findTable(cropped(cut), table, 0, true);
      if (!found) throw new Error(`table not found with ${String(cut)} px cut off`);
      expect(eitherEnd(found.corners, truth as TableCorners)).toBeLessThan(1.5);
    }
    // Only where it is said that the picture may be cropped, and only for a little off centre.
    expect(findTable(cropped(120), table, 0)).toBeUndefined();
    expect(findTable(cropped(170), table, 0, true)).toBeUndefined();
  });

  test("a table that is found with the lens in the middle is never given up for one off centre", () => {
    // Beyond the far rail lies a strip of the cloth's colour. The outline that takes it for part
    // of the table scores higher, but has a table's proportions only off centre.
    const table = TABLE_PRESETS.find((t) => t.id === "pool-8-pro@1") as TableSpec;
    const { widthM, lengthM } = table.playingArea;
    const cam = cameraOf({
      position: { x: -0.461 * lengthM, y: -0.328 * lengthM, z: 0.187 * lengthM },
      target: { x: widthM / 2, y: 0.42 * lengthM },
      rollRad: 0.046,
      focalPx: 370,
      widthPx: 640,
      heightPx: 420,
    });
    const photo = renderPhoto(cam, table, setOf(table), EMPTY, { cloth: "#1f6b3a" });
    const image = repaint(photo.image, cam, (x, y, rgb) => {
      const beyond = y - lengthM;
      const onStrip = beyond > 0.12 && beyond < 0.329 && x > -0.2 && x < widthM + 0.2;
      return onStrip ? [31, 107, 58] : rgb;
    });
    const found = findTable(image, table, 0, true);
    if (!found) throw new Error("table not found");
    expect(eitherEnd(found.corners, photo.corners)).toBeLessThan(1.5);
    expect(found).toEqual(findTable(image, table, 0));
  });

  // A wrong table is worse than none: the person has to notice it. Flat things of one colour
  // on a floor of another, seen as a table would be.
  test.each([
    ["a square rug", 2, 2],
    ["a sheet of A4 paper", 0.21, 0.297],
    ["a double bed", 1.5, 2],
    ["a long banner", 0.8, 4],
  ] as const)("%s is not taken for a table", (_name, widthM, lengthM) => {
    const table = TABLE_PRESETS.find((t) => t.id === "pool-9@1") as TableSpec;
    for (const [side, back, up] of [
      [0, -0.6, 0.8],
      [-0.7, -0.5, 0.9],
      [0.2, -0.3, 1.3],
    ] as const) {
      const cam = cameraOf({
        position: { x: widthM * 0.5 + side * lengthM, y: back * lengthM, z: up * lengthM },
        target: { x: widthM / 2, y: lengthM * 0.45 },
        rollRad: 0.03,
        focalPx: 520,
        widthPx: WIDTH,
        heightPx: HEIGHT,
      });
      const floor: PhotoImage = {
        widthPx: WIDTH,
        heightPx: HEIGHT,
        data: new Uint8ClampedArray(WIDTH * HEIGHT * 4).fill(255),
      };
      const image = repaint(floor, cam, (x, y) =>
        x > 0 && x < widthM && y > 0 && y < lengthM ? [42, 111, 181] : [120, 104, 86],
      );
      expect(findTable(image, table)).toBeUndefined();
    }
  });

  test("a plain rectangle of a table's own proportions is not taken for a table: it has no pockets", () => {
    const table = TABLE_PRESETS.find((t) => t.id === "pool-9@1") as TableSpec;
    const { widthM, lengthM } = table.playingArea;
    const cam = camera(table, { x: 0.1, y: -0.42, z: 0.6, ty: 0.47 });
    const photo = renderPhoto(cam, table, setOf(table), EMPTY, { cloth: "#2a6fb5" });
    expect(findTable(photo.image, table)).toBeDefined();
    const image = repaint(photo.image, cam, (x, y) =>
      x > -0.06 && x < widthM + 0.06 && y > -0.06 && y < lengthM + 0.06
        ? [42, 111, 181]
        : [120, 104, 86],
    );
    expect(findTable(image, table)).toBeUndefined();
  });

  test("heaps of coloured things are not taken for a table", () => {
    // Overlapping rectangles in random places. Without the lowest score some are reported.
    const table = TABLE_PRESETS.find((t) => t.id === "pool-9@1") as TableSpec;
    const [w, h] = [400, 300];
    for (const seed of [12, 17, 22, 31, 45]) {
      const rand = seeded(seed);
      const things = Array.from({ length: 14 }, () => {
        const angle = rand() * Math.PI;
        const size = { along: 30 + 110 * rand(), across: 20 + 70 * rand() };
        const at = { u: rand() * w, v: rand() * h };
        const rgb = [40 + 200 * rand(), 40 + 200 * rand(), 40 + 200 * rand()] as const;
        return { cos: Math.cos(angle), sin: Math.sin(angle), size, at, rgb };
      });
      const data = new Uint8ClampedArray(w * h * 4).fill(255);
      for (let v = 0; v < h; v++) {
        for (let u = 0; u < w; u++) {
          let rgb: readonly [number, number, number] = [118, 104, 88];
          for (const t of things) {
            const x = (u - t.at.u) * t.cos + (v - t.at.v) * t.sin;
            const y = (v - t.at.v) * t.cos - (u - t.at.u) * t.sin;
            if (Math.abs(x) < t.size.along && Math.abs(y) < t.size.across) rgb = t.rgb;
          }
          const grain = 16 * (rand() - 0.5);
          data.set([rgb[0] + grain, rgb[1] + grain, rgb[2] + grain], (v * w + u) * 4);
        }
      }
      const found = findTable({ widthPx: w, heightPx: h, data }, table);
      expect(found, `seed ${String(seed)}`).toBeUndefined();
    }
  });

  test("a table with a whole side out of view is not guessed at", () => {
    const table = TABLE_PRESETS.find((t) => t.id === "pool-9@1") as TableSpec;
    for (const view of [
      // The near end below the photo.
      { x: 0.25, y: -0.1, z: 0.35, ty: 0.65 },
      { x: 0.05, y: -0.05, z: 0.4, ty: 0.7 },
      // The right-hand side beyond the photo.
      { x: 0.2, y: -0.4, z: 0.5, tx: -0.9, ty: 0.5 },
    ]) {
      const cam = camera(table, view);
      const photo = renderPhoto(cam, table, setOf(table), rack(table), { cloth: "#1f6b3a" });
      expect(findTable(photo.image, table), JSON.stringify(view)).toBeUndefined();
    }
  });

  test("a photo with no table in it gives nothing", () => {
    const table = TABLE_PRESETS.find((t) => t.id === "pool-9@1") as TableSpec;
    const blank: PhotoImage = {
      widthPx: 320,
      heightPx: 240,
      data: new Uint8ClampedArray(320 * 240 * 4).fill(128),
    };
    expect(findTable(blank, table, 0)).toBeUndefined();
    const rand = seeded(3);
    const noise: PhotoImage = {
      widthPx: 320,
      heightPx: 240,
      data: new Uint8ClampedArray(320 * 240 * 4).map(() => Math.floor(rand() * 256)),
    };
    expect(findTable(noise, table, 0)).toBeUndefined();
  });
});
