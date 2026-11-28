import { describe, expect, test } from "vitest";
import { CUSHION_DEPTH_M, RAIL_WIDTH_M } from "./constants";
import { diamondPath, railStrips } from "./tableArt";
import { makeViewTransform } from "./transform";

interface P {
  x: number;
  y: number;
}

/** The corner points of a path made of M, L, A and Z commands (arcs taken as their chord). */
function corners(d: string): P[] {
  const out: P[] = [];
  const tokens = d.split(/\s+/).filter(Boolean);
  for (let i = 0; i < tokens.length;) {
    const cmd = tokens[i];
    if (cmd === "M" || cmd === "L") {
      out.push({ x: Number(tokens[i + 1]), y: Number(tokens[i + 2]) });
      i += 3;
    } else if (cmd === "A") {
      out.push({ x: Number(tokens[i + 6]), y: Number(tokens[i + 7]) });
      i += 8;
    } else i += 1;
  }
  return out;
}

function area(points: P[]): number {
  let sum = 0;
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length] as P;
    sum += p.x * q.y - q.x * p.y;
  });
  return Math.abs(sum) / 2;
}

describe("rail strips", () => {
  const t = makeViewTransform({ widthM: 1.27, lengthM: 2.54 }, "landscape");
  const outer = t.viewBox(RAIL_WIDTH_M);
  const inner = t.viewBox(CUSHION_DEPTH_M);

  test("with square corners the four strips exactly cover the ring between the rectangles", () => {
    const strips = railStrips(outer, inner, 0);
    expect(strips.map((s) => s.side)).toEqual(["top", "right", "bottom", "left"]);
    const total = strips.reduce((sum, s) => sum + area(corners(s.d)), 0);
    const ring = outer.width * outer.height - inner.width * inner.height;
    // Path points are written to a tenth of a millimetre.
    expect(Math.abs(total - ring)).toBeLessThan(1e-4 * 2 * (outer.width + outer.height));
  });

  test("each strip is shaded from the outer edge of the rail to its inner edge", () => {
    const strips = railStrips(outer, inner, 0.06);
    const bySide = Object.fromEntries(strips.map((s) => [s.side, s.shading]));
    expect(bySide.top).toEqual({ x1: 0, y1: outer.y, x2: 0, y2: inner.y });
    expect(bySide.bottom).toEqual({
      x1: 0,
      y1: outer.y + outer.height,
      x2: 0,
      y2: inner.y + inner.height,
    });
    expect(bySide.left).toEqual({ x1: outer.x, y1: 0, x2: inner.x, y2: 0 });
    expect(bySide.right).toEqual({
      x1: outer.x + outer.width,
      y1: 0,
      x2: inner.x + inner.width,
      y2: 0,
    });
    for (const s of strips) {
      expect(s.d).toContain(" A 0.06 0.06 0 0 1 ");
      expect(s.d).not.toMatch(/NaN/);
    }
  });

  test("the mitres meet the outer arcs half way round each corner", () => {
    const r = 0.06;
    const [top] = railStrips(outer, inner, r);
    const start = corners(top?.d ?? "")[0];
    const k = r * (1 - Math.SQRT1_2);
    expect(start?.x).toBeCloseTo(outer.x + k, 4);
    expect(start?.y).toBeCloseTo(outer.y + k, 4);
  });
});

describe("diamondPath", () => {
  test("a square standing on a corner around its centre", () => {
    expect(diamondPath(1, 2, 0.5)).toBe("M 1 1.5 L 1.5 2 L 1 2.5 L 0.5 2 Z");
  });
});
