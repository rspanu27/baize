import { describe, expect, test } from "vitest";
import {
  CAPTION_UNITS,
  CHAR_WIDTH_EM,
  UPRIGHT_LINES,
  captionLayout,
  withCaptionBand,
} from "./caption";

const wide = { x: 0, y: 0, width: 2.84, height: 1.57 };
const tall = { x: -0.15, y: -0.15, width: 1.57, height: 2.84 };
const long =
  "Pot the 3 in the far corner with a touch of left, come back off two cushions and leave a straight nine for the side pocket, not too hard now";

describe("the caption", () => {
  test("is one line under a table lying down, however long", () => {
    expect(captionLayout(long, wide).lines).toEqual([long]);
  });

  test("a long one wraps under an upright table, at the preferred size, inside its band", () => {
    const l = captionLayout(long, tall);
    expect(l.lines.length).toBeGreaterThan(1);
    expect(l.lines.length).toBeLessThanOrEqual(UPRIGHT_LINES);
    expect(l.lines.join(" ")).toBe(long);
    expect(l.textLength).toBeUndefined();
    expect(l.fontSize).toBeCloseTo(captionLayout("Short", tall).fontSize, 12);
    const longest = Math.max(...l.lines.map((s) => s.length));
    expect(longest * CHAR_WIDTH_EM * l.fontSize).toBeLessThanOrEqual(tall.width);
    expect(l.y - l.fontSize / 2).toBeGreaterThan(l.band.y);
    const last = l.y + (l.lines.length - 1) * 1.35 * l.fontSize;
    expect(last + l.fontSize / 2).toBeLessThan(l.band.y + l.band.height);
    expect(withCaptionBand(tall, long).height).toBeCloseTo(tall.height + l.band.height, 12);
  });

  test("a short one is the same as ever, and a word too long for a line is squeezed", () => {
    expect(captionLayout("Stop shot", tall).lines).toEqual(["Stop shot"]);
    const word = captionLayout("x".repeat(140), tall);
    expect(word.lines).toHaveLength(1);
    expect((word.textLength ?? 0) * word.scale).toBeLessThanOrEqual(tall.width);
    expect(word.scale * CAPTION_UNITS).toBeCloseTo(word.fontSize, 12);
  });
});
