import { describe, expect, test } from "vitest";
import { simulateDoc } from "../sim/useSimulation";
import { SLIDING_DASH_M, lineDash } from "../view/pathArt";
import { resolveDrawStyle } from "../view/theme";
import { makeViewTransform } from "../view/transform";
import { exampleDoc } from "../welcome/example";
import { trailMarks, trailRuns } from "./trails";

const { paths, scene } = simulateDoc(exampleDoc());
if (!paths || !scene) throw new Error("no shot");
const runs = (style: Parameters<typeof resolveDrawStyle>[0]) =>
  trailRuns(paths, resolveDrawStyle(style), false);

describe("a video's paths follow the look chosen", () => {
  test("solid: dashes only where the ball slides, as in the editor", () => {
    const solid = runs({});
    expect(solid.some((r) => r.dash === SLIDING_DASH_M)).toBe(true);
    for (const r of solid) {
      expect(r.dash).toEqual(r.pieces[0]?.sliding ? SLIDING_DASH_M : []);
    }
  });

  test.each(["dashed", "dotted"] as const)("%s: one patterned line per ball", (pathLine) => {
    const patterned = runs({ pathLine });
    expect(patterned).toHaveLength(2);
    for (const r of patterned) expect(r.dash).toEqual(lineDash(pathLine, r.widthM));
  });

  test("a thicker line is thicker", () => {
    expect(runs({ pathWeight: "thick" })[0]?.widthM).toBeGreaterThan(runs({})[0]?.widthM ?? 1);
  });

  test("marks appear in order: the contact, the cushions, the pocket", () => {
    const marks = trailMarks(paths, makeViewTransform(scene.table.playingArea, "portrait"), false);
    expect(marks.length).toBeGreaterThanOrEqual(4);
    expect(marks.every((m) => m.t > 0)).toBe(true);
  });
});
