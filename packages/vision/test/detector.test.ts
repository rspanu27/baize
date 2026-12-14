import { TABLE_PRESETS, getBallSet } from "@baize/tables";
import type { BallSetSpec, Layout, TableSpec } from "@baize/tables";
import { describe, expect, test } from "vitest";
import {
  DETECTOR_INPUT_SIDE,
  cameraFromCorners,
  decodeDetections,
  detectorInput,
  homographyFromCorners,
  importPhoto,
  importPhotoWithDetector,
  tableCrop,
} from "../src/index";
import type { BallDetector, Camera, PhotoImage } from "../src/index";
import { renderPhoto } from "./render";
import { cameraOf } from "./synthetic";

function preset(id: string): { table: TableSpec; set: BallSetSpec } {
  const table = TABLE_PRESETS.find((t) => t.id === id);
  const set = table ? getBallSet(table.defaultBallSetId) : undefined;
  if (!table || !set) throw new Error(`no preset ${id}`);
  return { table, set };
}

function plain(widthPx: number, heightPx: number, rgb: [number, number, number]): PhotoImage {
  const data = new Uint8ClampedArray(widthPx * heightPx * 4);
  for (let i = 0; i < widthPx * heightPx; i++) data.set([...rgb, 255], i * 4);
  return { widthPx, heightPx, data };
}

const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];
const norm = (v: number, c: number) => (v / 255 - (MEAN[c] as number)) / (STD[c] as number);

describe("the detector's input", () => {
  test("a crop is resized to fit, top-left, padded with grey 114 and normalised per channel", () => {
    const image = plain(400, 300, [200, 100, 50]);
    const crop = { u0: 0, v0: 0, u1: 400, v1: 200 };
    const { input, scale } = detectorInput(image, crop, 96);
    expect(input.side).toBe(96);
    expect(input.data.length).toBe(3 * 96 * 96);
    expect(scale).toBeCloseTo(96 / 400, 12);
    const plane = 96 * 96;
    // Inside the picture (rows 0..47): the colour; below it: the padding.
    for (let c = 0; c < 3; c++) {
      expect(input.data[c * plane + 10 * 96 + 50]).toBeCloseTo(
        norm([200, 100, 50][c] as number, c),
        5,
      );
      expect(input.data[c * plane + 47 * 96 + 95]).toBeCloseTo(
        norm([200, 100, 50][c] as number, c),
        5,
      );
      expect(input.data[c * plane + 48 * 96 + 0]).toBeCloseTo(norm(114, c), 5);
    }
  });

  test("shrinking averages areas: a fine checkerboard becomes its mean grey", () => {
    const image = plain(64, 64, [0, 0, 0]);
    for (let v = 0; v < 64; v++) {
      for (let u = 0; u < 64; u++) {
        if ((u + v) % 2 === 0) image.data.set([255, 255, 255], (v * 64 + u) * 4);
      }
    }
    const { input } = detectorInput(image, { u0: 0, v0: 0, u1: 64, v1: 64 }, 16);
    // 128 (rounded from 127.5), everywhere.
    for (let i = 0; i < 16 * 16; i++) expect(input.data[i]).toBeCloseTo(norm(128, 0), 5);
  });

  test("a small crop is enlarged, and only the crop is read", () => {
    const image = plain(100, 100, [10, 10, 10]);
    // A bright square that is the crop: everything outside it is dark and must not show.
    for (let v = 40; v < 60; v++) {
      for (let u = 30; u < 50; u++) image.data.set([250, 250, 250], (v * 100 + u) * 4);
    }
    const { input, scale } = detectorInput(image, { u0: 30, v0: 40, u1: 50, v1: 60 }, 64);
    expect(scale).toBeCloseTo(64 / 20, 12);
    for (let i = 0; i < 64 * 64; i++) expect(input.data[i]).toBeCloseTo(norm(250, 0), 5);
  });

  test("the default side is the model's", () => {
    const { input } = detectorInput(plain(50, 40, [1, 2, 3]), { u0: 0, v0: 0, u1: 50, v1: 40 });
    expect(input.side).toBe(DETECTOR_INPUT_SIDE);
  });
});

describe("the detector's output", () => {
  /** Rows of six: centre x, centre y, width, height, objectness, ball score. */
  const rows = (...r: number[][]) => Float32Array.from(r.flat());

  test("low scores are dropped, overlapping boxes merged, and boxes mapped back to the photo", () => {
    const out = rows(
      [100, 100, 20, 20, 0.9, 0.9], // a ball, 0.81
      [102, 101, 20, 20, 0.8, 0.9], // the same ball, weaker: merged
      [300, 200, 10, 12, 0.7, 0.8], // another ball, 0.56
      [500, 500, 20, 20, 0.5, 0.5], // too weak, 0.25
      [120, 100, 20, 20, 0.6, 0.9], // touches the first but overlaps little: kept, 0.54
    );
    const crop = { u0: 1000, v0: 500, u1: 3000, v1: 1500 };
    const found = decodeDetections(out, crop, 0.5, 0.4, 0.45);
    expect(found.map((b) => Math.round(b.score * 100))).toEqual([81, 56, 54]);
    const [a, b] = found;
    expect(a?.u).toBeCloseTo(1000 + 100 / 0.5, 6);
    expect(a?.v).toBeCloseTo(500 + 100 / 0.5, 6);
    expect(a?.width).toBeCloseTo(40, 6);
    expect(b?.u).toBeCloseTo(1000 + 600, 6);
    expect(b?.height).toBeCloseTo(24, 6);
  });

  test("nothing in, nothing out; equal scores keep the model's order", () => {
    expect(decodeDetections(new Float32Array(0), { u0: 0, v0: 0, u1: 1, v1: 1 }, 1)).toEqual([]);
    const found = decodeDetections(
      rows([50, 50, 10, 10, 1, 0.5], [10, 10, 10, 10, 1, 0.5]),
      { u0: 0, v0: 0, u1: 100, v1: 100 },
      1,
    );
    expect(found.map((b) => b.u)).toEqual([50, 10]);
  });
});

function standing(table: TableSpec, width: number, height: number): Camera {
  const { widthM, lengthM } = table.playingArea;
  return cameraOf({
    position: { x: 0.08 * lengthM, y: -0.4 * lengthM, z: 0.62 * lengthM },
    target: { x: 0.5 * widthM, y: 0.47 * lengthM },
    rollRad: 0,
    focalPx: 0.65 * width,
    widthPx: width,
    heightPx: height,
  });
}

/** The test renderer draws cushions flat on the cloth, so the corners are at height 0. */
const FLAT = { cornerHeightM: 0 };

const LAYOUT: Layout = {
  balls: [
    { kind: "cue", x: 0.4, y: 0.6 },
    { kind: "1", x: 0.9, y: 1.4 },
    { kind: "3", x: 0.3, y: 2.0 },
    { kind: "8", x: 0.7, y: 1.0 },
  ],
};

describe("importPhotoWithDetector", () => {
  const { table, set } = preset("pool-9@1");
  const photo = renderPhoto(standing(table, 1600, 1200), table, set, LAYOUT, { cloth: "#1f6b3a" });
  const { widthM, lengthM } = table.playingArea;

  test("the crop holds the whole table and stays inside the photo", () => {
    const h = homographyFromCorners(photo.corners, widthM, lengthM);
    const camera = h && cameraFromCorners(h, 1600, 1200, 0);
    if (!camera) throw new Error("no camera");
    const crop = tableCrop(photo.image, table, camera, 0);
    expect(crop.u0).toBeGreaterThanOrEqual(0);
    expect(crop.v0).toBeGreaterThanOrEqual(0);
    expect(crop.u1).toBeLessThanOrEqual(1600);
    expect(crop.v1).toBeLessThanOrEqual(1200);
    for (const c of photo.corners) {
      if (c.u < 0 || c.u > 1600 || c.v < 0 || c.v > 1200) continue;
      expect(c.u).toBeGreaterThan(crop.u0);
      expect(c.u).toBeLessThan(crop.u1);
      expect(c.v).toBeGreaterThan(crop.v0);
      expect(c.v).toBeLessThan(crop.v1);
    }
  });

  /**
   * A stand-in for the model that "sees" the true balls: it works out the crop the import
   * will use (the same steps) and answers with their boxes in input pixels, plus a box on the
   * rail, off the playing area, that must be dropped.
   */
  function oracle(): BallDetector & { seen: number } {
    const h = homographyFromCorners(photo.corners, widthM, lengthM);
    const camera = h && cameraFromCorners(h, 1600, 1200, 0);
    if (!camera) throw new Error("no camera");
    const crop = tableCrop(photo.image, table, camera, 0);
    const s = Math.min(
      DETECTOR_INPUT_SIDE / (crop.u1 - crop.u0),
      DETECTOR_INPUT_SIDE / (crop.v1 - crop.v0),
    );
    const boxes = photo.balls.map((b) => [
      (b.centre.u - crop.u0) * s,
      (b.centre.v - crop.v0) * s,
      2 * b.radiusPx * s,
      2 * b.radiusPx * s,
      0.95,
      0.95,
    ]);
    const rail = photo.corners[0];
    boxes.push([(rail.u - crop.u0) * s - 30, (rail.v - crop.v0) * s + 10, 12, 12, 0.9, 0.9]);
    const run = Object.assign(
      async (input: { side: number }) => {
        run.seen = input.side;
        return Float32Array.from(boxes.flat());
      },
      { seen: 0 },
    );
    return run;
  }

  test("places and names the detected balls, and drops what is off the playing area", async () => {
    const detector = oracle();
    const result = await importPhotoWithDetector(photo.image, table, set, detector, {
      corners: photo.corners,
      ...FLAT,
    });
    expect(detector.seen).toBe(DETECTOR_INPUT_SIDE);
    expect(result.diagnostics.ballFinder).toBe("detector");
    expect(result.diagnostics.detectorProblem).toBeUndefined();
    expect(result.layout.balls).toHaveLength(4);
    let named = 0;
    for (const truth of LAYOUT.balls) {
      const found = result.layout.balls.find(
        (b) => Math.hypot(b.x - truth.x, b.y - truth.y) < 0.005,
      );
      if (!found) throw new Error(`no ball within 5 mm of the ${truth.kind}`);
      expect(found.confidence).toBeGreaterThan(0);
      if (found.kind === truth.kind) named++;
    }
    // As with the hand-written finder on this picture: the red 3 may be taken for another.
    expect(named).toBeGreaterThanOrEqual(3);
  });

  test("with the table found automatically too", async () => {
    const result = await importPhotoWithDetector(photo.image, table, set, oracle(), FLAT);
    expect(result.problem).toBeUndefined();
    expect(result.diagnostics.cornersDetected).toBe(true);
    expect(result.diagnostics.ballFinder).toBe("detector");
    expect(result.layout.balls.length).toBeGreaterThanOrEqual(3);
  });

  test("a failing detector falls back to the hand-written finder, and says why", async () => {
    const failing: BallDetector = () => Promise.reject(new Error("model missing"));
    const options = { corners: photo.corners, ...FLAT };
    const result = await importPhotoWithDetector(photo.image, table, set, failing, options);
    expect(result.diagnostics.ballFinder).toBe("hand-written");
    expect(result.diagnostics.detectorProblem).toBe("model missing");
    expect(result.layout).toEqual(importPhoto(photo.image, table, set, options).layout);
  });

  test("no detector at all is the hand-written finder", async () => {
    const result = await importPhotoWithDetector(photo.image, table, set, undefined, {
      corners: photo.corners,
      ...FLAT,
    });
    expect(result.diagnostics.ballFinder).toBe("hand-written");
    expect(result.layout.balls).toHaveLength(4);
  });

  test("a detector that sees nothing gives no balls, not the fallback", async () => {
    const empty: BallDetector = () => Promise.resolve(new Float32Array(0));
    const result = await importPhotoWithDetector(photo.image, table, set, empty, {
      corners: photo.corners,
      ...FLAT,
    });
    expect(result.diagnostics.ballFinder).toBe("detector");
    expect(result.layout.balls).toEqual([]);
  });

  test("a detector still loading is waited for, after the table, and used", async () => {
    const result = await importPhotoWithDetector(
      photo.image,
      table,
      set,
      Promise.resolve(oracle()),
      { corners: photo.corners, ...FLAT, now: () => 0 },
    );
    expect(result.diagnostics.ballFinder).toBe("detector");
    expect(result.diagnostics.timingsMs.detectorWait).toBe(0);
    expect(result.layout.balls).toHaveLength(4);
  });

  test("a detector that fails to load, or times out, leaves the hand-written finder", async () => {
    const options = { corners: photo.corners, ...FLAT };
    const late = await importPhotoWithDetector(
      photo.image,
      table,
      set,
      Promise.reject(new Error("the detector took too long to load")),
      options,
    );
    expect(late.diagnostics.ballFinder).toBe("hand-written");
    expect(late.diagnostics.detectorProblem).toBe("the detector took too long to load");
    expect(late.layout).toEqual(importPhoto(photo.image, table, set, options).layout);
    const none = await importPhotoWithDetector(
      photo.image,
      table,
      set,
      Promise.resolve(undefined),
      options,
    );
    expect(none.diagnostics.detectorProblem).toBe("no detector");
  });

  test("corners that give no table never wait for the detector", async () => {
    let waited = false;
    const loading: PromiseLike<BallDetector> = {
      then(onDone, onFail) {
        waited = true;
        return Promise.resolve(oracle()).then(onDone, onFail);
      },
    };
    const [a, b, c, d] = photo.corners;
    const result = await importPhotoWithDetector(photo.image, table, set, loading, {
      corners: [b, a, d, c],
      ...FLAT,
    });
    expect(result.problem).toBe("corners-invalid");
    expect(waited).toBe(false);
  });

  test("a problem with the corners stops before the detector runs", async () => {
    let ran = false;
    const detector: BallDetector = () => {
      ran = true;
      return Promise.resolve(new Float32Array(0));
    };
    const [a, b, c, d] = photo.corners;
    const result = await importPhotoWithDetector(photo.image, table, set, detector, {
      corners: [b, a, d, c],
      ...FLAT,
    });
    expect(result.problem).toBe("corners-invalid");
    expect(ran).toBe(false);
  });
});
