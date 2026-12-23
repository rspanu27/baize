import { getTablePreset } from "@baize/tables";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, test } from "vitest";
import {
  CORNER_OUTSIDE_SHARE,
  cameraFromCorners,
  findTable,
  homographyFromCorners,
  imageToTableAtHeight,
  quantile,
} from "../src/index";
import type { ImagePoint, PhotoImage, TableCorners } from "../src/index";

/**
 * The table finder measured on the rendered phone-like pictures made for training the ball
 * detector (`scripts/synth`, docs/DATASETS.md), whose corners are known exactly. It runs only
 * when asked, because the pictures are not in the repository:
 *
 *   BAIZE_RENDERED_LABELS  folder of the renderer's .json files (table and nose corners)
 *   BAIZE_RENDERED_PIXELS  folder of the pictures decoded by apps/web/scripts/decode-photos.mjs
 *   BAIZE_RENDERED_FROM, BAIZE_RENDERED_TO  only the pictures with these numbers
 *   BAIZE_EVAL_REPORT      file to write the report to
 *
 * Pictures are grouped by how much of the table is in view, because many of them cut it off.
 */
const LABELS = process.env.BAIZE_RENDERED_LABELS;
const PIXELS = process.env.BAIZE_RENDERED_PIXELS;
const FROM = Number(process.env.BAIZE_RENDERED_FROM ?? "0");
const TO = Number(process.env.BAIZE_RENDERED_TO ?? "Infinity");

/** A table whose corners are all this near the truth, as a share of its length, is right. */
const RIGHT = 0.03;
/** The finder needs to see at least this share of every side. */
const LEAST_IN_VIEW = 0.25;

interface Label {
  about: string;
  noseCorners: [number, number][];
}

function readPixels(path: string): PhotoImage {
  const raw = gunzipSync(readFileSync(path));
  return {
    widthPx: raw.readUInt32LE(0),
    heightPx: raw.readUInt32LE(4),
    data: new Uint8ClampedArray(raw.buffer, raw.byteOffset + 8),
  };
}

function groupOf(corners: TableCorners, w: number, h: number): string {
  const farthest = Math.max(
    ...corners.map((c) => Math.max(-c.u / w, c.u / w - 1, -c.v / h, c.v / h - 1)),
  );
  const inView = corners.map((a, i) => {
    const b = corners[(i + 1) % 4] as ImagePoint;
    let seen = 0;
    for (let k = 0; k < 200; k++) {
      const u = a.u + ((k + 0.5) / 200) * (b.u - a.u);
      const v = a.v + ((k + 0.5) / 200) * (b.v - a.v);
      if (u >= 0 && v >= 0 && u <= w && v <= h) seen++;
    }
    return seen / 200;
  });
  if (Math.min(...inView) < LEAST_IN_VIEW) return "a side out of view";
  if (farthest <= 0) return "all corners in view";
  return farthest <= CORNER_OUTSIDE_SHARE
    ? "corners outside, sides in view"
    : "corners too far out";
}

describe.skipIf(!LABELS || !PIXELS)("the table finder on rendered pictures", () => {
  test("report", () => {
    const groups = new Map<string, { n: number; reported: number; errors: number[] }>();
    for (const name of readdirSync(PIXELS ?? "").sort()) {
      const id = name.split(".")[0] as string;
      const number = Number(id.split("-")[1]);
      if (number < FROM || number > TO) continue;
      const label = JSON.parse(readFileSync(join(LABELS ?? "", `${id}.json`), "utf8")) as Label;
      const table = getTablePreset(label.about.split(",")[0] as string);
      if (!table) throw new Error(`unknown table in ${id}`);
      const image = readPixels(join(PIXELS ?? "", name));
      const truth = label.noseCorners.map(([u, v]) => ({ u, v })) as unknown as TableCorners;
      const { widthM, lengthM } = table.playingArea;
      const nose = table.cushion.noseHeightM;
      const h = homographyFromCorners(truth, widthM, lengthM);
      const camera = h && cameraFromCorners(h, image.widthPx, image.heightPx, nose);
      if (!camera) throw new Error(`no camera for ${id}`);
      const key = groupOf(truth, image.widthPx, image.heightPx);
      const group = groups.get(key) ?? { n: 0, reported: 0, errors: [] };
      groups.set(key, group);
      group.n++;
      const found = findTable(image, table);
      if (!found) continue;
      group.reported++;
      const real = [
        { x: 0, y: 0 },
        { x: widthM, y: 0 },
        { x: widthM, y: lengthM },
        { x: 0, y: lengthM },
      ];
      const worst = (turn: number): number =>
        Math.max(
          ...found.corners.map((c, i) => {
            const at = imageToTableAtHeight(camera, c, nose);
            const r = real[(i + turn) % 4] as { x: number; y: number };
            return at ? Math.hypot(at.x - r.x, at.y - r.y) / lengthM : Number.POSITIVE_INFINITY;
          }),
        );
      group.errors.push(Math.min(worst(0), worst(2)));
    }
    const lines = [...groups].sort().map(([key, g]) => {
      const right = g.errors.filter((e) => e < RIGHT);
      right.sort((a, b) => a - b);
      return (
        `${key}: ${String(g.n)} pictures, a table reported in ${String(g.reported)}, right in ` +
        `${String(right.length)} (${((100 * right.length) / g.n).toFixed(1)} %), median corner ` +
        `error of those ${(100 * quantile(right, 0.5)).toFixed(2)} % of the length`
      );
    });
    const out = process.env.BAIZE_EVAL_REPORT;
    if (out) writeFileSync(out, `${lines.join("\n")}\n`);
    expect(groups.size).toBeGreaterThan(0);
  }, 3_600_000);
});
