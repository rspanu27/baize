import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { cropAround, detectorInput, roundHalfEven, trainingShrink } from "../src/index";
import type { PhotoImage } from "../src/index";

/**
 * The detector's input against what the training code made of the same pictures:
 * test/fixtures/detector-input-golden.json, written by scripts/synth/detector_input_golden.py
 * with build_dataset.py's crop and shrink and YOLOX's own `preproc`. The pictures are drawn
 * here from the same integer formulas.
 */

interface Case {
  name: string;
  w: number;
  h: number;
  points: [number, number][];
  crop: [number, number, number, number];
  scale: number;
  grid: number[];
  rgb: string;
}

const golden = JSON.parse(
  readFileSync(new URL("./fixtures/detector-input-golden.json", import.meta.url), "utf8"),
) as { side: number; cases: Case[] };

function picture(w: number, h: number): PhotoImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const at = (y * w + x) * 4;
      data[at] = Math.floor((x * 255) / (w - 1));
      data[at + 1] = ((Math.floor(x / 7) + Math.floor(y / 5)) % 2) * 180 + 40;
      data[at + 2] = Math.floor((x * x + y * y) / 97) % 256;
      data[at + 3] = 255;
    }
  }
  return { widthPx: w, heightPx: h, data };
}

const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

describe.each(golden.cases)("the detector's input matches training: $name", (c) => {
  const image = picture(c.w, c.h);
  const crop = cropAround(
    c.points.map(([u, v]) => ({ u, v })),
    c.w,
    c.h,
  );

  test("the crop around the sights, margin included", () => {
    expect(crop && [crop.u0, crop.v0, crop.u1, crop.v1]).toEqual(c.crop);
  });

  test("the grey levels, within one level, and the scale", () => {
    if (!crop) throw new Error("no crop");
    const { input, scale } = detectorInput(image, crop, golden.side);
    expect(scale).toBeCloseTo(c.scale, 9);
    const want = Buffer.from(c.rgb, "base64");
    const n = c.grid.length;
    const plane = golden.side * golden.side;
    let worst = 0;
    for (let ch = 0; ch < 3; ch++) {
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const at = (c.grid[j] as number) * golden.side + (c.grid[i] as number);
          const v = input.data[ch * plane + at] as number;
          const level = ((v * (STD[ch] as number) + (MEAN[ch] as number)) * 255) as number;
          worst = Math.max(worst, Math.abs(level - (want[ch * n * n + j * n + i] as number)));
        }
      }
    }
    expect(worst).toBeLessThanOrEqual(1.01);
  });
});

describe("the shrink before YOLOX's resize, as build_dataset.py sizes it", () => {
  test("halves round to even, as Python's round does", () => {
    expect([0.5, 1.5, 2.5, 720.5, 721.5, 2.4, 2.6].map(roundHalfEven)).toEqual([
      0, 2, 2, 720, 722, 2, 3,
    ]);
  });

  test("a 2560 x 1441 crop becomes 1280 x 720, not 721", () => {
    expect(trainingShrink(2560, 1441)).toEqual({ w: 1280, h: 720, s: 0.5 });
    expect(trainingShrink(900, 500)).toEqual({ w: 900, h: 500, s: 1 });
  });
});
