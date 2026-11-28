import { buildTableGeometry } from "@baize/physics";
import { TABLE_PRESETS, getTablePreset, markingsFor, spotsFor } from "@baize/tables";
import { describe, expect, test } from "vitest";
import { CUSHION_DEPTH_M } from "./constants";
import {
  bedCorners,
  cushionPaths,
  cushionShapes,
  markingShapes,
  pocketCircles,
  tableRect,
} from "./tableArt";
import { makeViewTransform } from "./transform";
import type { Orientation } from "./transform";

const orientations: Orientation[] = ["landscape", "portrait"];

describe.each(TABLE_PRESETS.map((t) => [t.id, t] as const))("%s", (_id, table) => {
  const geometry = buildTableGeometry(table);
  describe.each(orientations)("%s", (orientation) => {
    const t = makeViewTransform(
      { widthM: table.playingArea.widthM, lengthM: table.playingArea.lengthM },
      orientation,
    );

    test("six cushions and six pockets, no NaN anywhere", () => {
      const paths = cushionPaths(geometry, CUSHION_DEPTH_M, t);
      expect(paths).toHaveLength(6);
      const pockets = pocketCircles(geometry, t);
      expect(pockets).toHaveLength(6);
      const shapes = markingShapes(markingsFor(table), t);
      expect(JSON.stringify([paths, pockets, shapes])).not.toMatch(/NaN|null/);
    });

    test("each cushion is shaded straight back from its nose, one cushion depth deep", () => {
      const shapes = cushionShapes(geometry, CUSHION_DEPTH_M, t);
      expect(shapes.map((c) => c.d)).toEqual(cushionPaths(geometry, CUSHION_DEPTH_M, t));
      const rails = geometry.segments.filter((s) => s.id.startsWith("rail-"));
      shapes.forEach((c, i) => {
        const rail = rails[i];
        if (!rail) throw new Error("rail");
        const { x1, y1, x2, y2 } = c.shading;
        expect(Math.hypot(x2 - x1, y2 - y1)).toBeCloseTo(CUSHION_DEPTH_M, 9);
        // At right angles to the nose line, on screen.
        const a = t.toScreen(rail.a);
        const b = t.toScreen(rail.b);
        expect((x2 - x1) * (b.x - a.x) + (y2 - y1) * (b.y - a.y)).toBeCloseTo(0, 9);
        expect(c.nose.startsWith("M ")).toBe(true);
        expect(c.nose).not.toContain("Z");
      });
    });
  });
});

/** Parses `M x y A r r 0 large sweep x y`. */
function parseArc(d: string) {
  const m = /^M (\S+) (\S+) A (\S+) (\S+) 0 (\d) (\d) (\S+) (\S+)$/.exec(d);
  if (!m) throw new Error(`unexpected arc path: ${d}`);
  const n = (i: number) => Number(m[i]);
  return {
    start: { x: n(1), y: n(2) },
    r: n(3),
    large: n(5),
    sweep: n(6),
    end: { x: n(7), y: n(8) },
  };
}

describe("the snooker D", () => {
  const table = getTablePreset("snooker-12@1");
  if (!table) throw new Error("missing preset");
  const spots = spotsFor(table);
  const spot = (name: string) => {
    const s = spots.find((x) => x.name === name);
    if (!s) throw new Error(name);
    return s;
  };
  const baulkY = spot("brown").y;

  test.each(orientations)("%s: runs green to yellow and bulges towards the baulk cushion", (o) => {
    const t = makeViewTransform(
      { widthM: table.playingArea.widthM, lengthM: table.playingArea.lengthM },
      o,
    );
    const shape = markingShapes(markingsFor(table), t).find((s) => s.kind === "arc");
    if (shape?.kind !== "arc") throw new Error("no D");
    const arc = parseArc(shape.d);

    const green = t.toScreen(spot("green"));
    const yellow = t.toScreen(spot("yellow"));
    expect(arc.start.x).toBeCloseTo(green.x, 3);
    expect(arc.start.y).toBeCloseTo(green.y, 3);
    expect(arc.end.x).toBeCloseTo(yellow.x, 3);
    expect(arc.end.y).toBeCloseTo(yellow.y, 3);

    // Counter-clockwise on the table is counter-clockwise on screen: SVG sweep-flag 0.
    expect(arc.sweep).toBe(0);
    expect(arc.large).toBe(0);

    // Find the middle of the arc from the SVG endpoint parameters and check which side it is on.
    const cx = (arc.start.x + arc.end.x) / 2;
    const cy = (arc.start.y + arc.end.y) / 2;
    const a0 = Math.atan2(arc.start.y - cy, arc.start.x - cx);
    const mid = a0 + (arc.sweep === 1 ? 1 : -1) * (Math.PI / 2);
    const bulge = t.toTable({ x: cx + arc.r * Math.cos(mid), y: cy + arc.r * Math.sin(mid) });
    expect(bulge.y).toBeLessThan(baulkY);
    expect(bulge.y).toBeCloseTo(baulkY - arc.r, 3);
  });
});

describe("bed corners", () => {
  test.each(TABLE_PRESETS.map((t) => [t.id, t] as const))(
    "%s: four squares inside the cloth, outside the nose rectangle, one at each corner",
    (_id, table) => {
      for (const orientation of orientations) {
        const t = makeViewTransform(
          { widthM: table.playingArea.widthM, lengthM: table.playingArea.lengthM },
          orientation,
        );
        const bed = tableRect(t, CUSHION_DEPTH_M);
        const nose = tableRect(t, 0);
        const squares = bedCorners(bed, CUSHION_DEPTH_M);
        expect(squares).toHaveLength(4);
        const eps = 1e-9;
        for (const s of squares) {
          expect(s.width).toBeCloseTo(CUSHION_DEPTH_M, 12);
          expect(s.height).toBeCloseTo(CUSHION_DEPTH_M, 12);
          // Inside the cloth rectangle.
          expect(s.x).toBeGreaterThanOrEqual(bed.x - eps);
          expect(s.y).toBeGreaterThanOrEqual(bed.y - eps);
          expect(s.x + s.width).toBeLessThanOrEqual(bed.x + bed.width + eps);
          expect(s.y + s.height).toBeLessThanOrEqual(bed.y + bed.height + eps);
          // No overlap with the playing area.
          const ox = Math.min(s.x + s.width, nose.x + nose.width) - Math.max(s.x, nose.x);
          const oy = Math.min(s.y + s.height, nose.y + nose.height) - Math.max(s.y, nose.y);
          expect(Math.min(ox, oy)).toBeLessThanOrEqual(eps);
        }
        // Each corner of the nose rectangle is the inner corner of one square.
        const noseCorners = [
          [nose.x, nose.y],
          [nose.x + nose.width, nose.y],
          [nose.x + nose.width, nose.y + nose.height],
          [nose.x, nose.y + nose.height],
        ] as const;
        for (const [cx, cy] of noseCorners) {
          const touching = squares.filter((s) =>
            [
              [s.x, s.y],
              [s.x + s.width, s.y],
              [s.x + s.width, s.y + s.height],
              [s.x, s.y + s.height],
            ].some(
              ([x, y]) =>
                Math.abs((x as number) - cx) < 1e-9 && Math.abs((y as number) - cy) < 1e-9,
            ),
          );
          expect(touching).toHaveLength(1);
        }
      }
    },
  );
});
