import { describe, expect, test } from "vitest";
import {
  BALL_SHADE_STOPS,
  BALL_SHADOW_STOPS,
  clothLampStops,
  cushionStops,
  pocketStops,
  railStops,
} from "./realism";
import { shade } from "./shade";
import { svgIdPrefix } from "./svgIds";

/** Luma, enough to order two colours by brightness. */
function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
}

describe.each(["#1f7a5f", "#336699", "#7a2d55", "#c0b090", "#000000", "#ffffff"])(
  "cloth %s",
  (cloth) => {
    test("the lamp is about 6 % lighter in the middle and 10 % darker in the corners", () => {
      const stops = clothLampStops(cloth);
      expect(stops[0]?.colour).toBe(shade(cloth, 0.06));
      expect(stops[stops.length - 1]?.colour).toBe(shade(cloth, -0.1));
      const l = stops.map((s) => luminance(s.colour));
      for (let i = 1; i < l.length; i++) expect(l[i]).toBeLessThanOrEqual(l[i - 1] as number);
      const offsets = stops.map((s) => s.offset);
      expect(offsets).toEqual([...offsets].sort((a, b) => a - b));
    });

    test("cushions are lighter at the nose than at the back", () => {
      const stops = cushionStops(cloth);
      expect(luminance(stops[0]?.colour ?? "")).toBeGreaterThanOrEqual(
        luminance(stops[stops.length - 1]?.colour ?? ""),
      );
    });
  },
);

describe("rails, pockets and balls", () => {
  test("the rail is lighter at its outer edge than where it meets the rubber", () => {
    const stops = railStops("#4a2f1c");
    expect(luminance(stops[0]?.colour ?? "")).toBeGreaterThan(luminance("#4a2f1c"));
    expect(luminance(stops[stops.length - 1]?.colour ?? "")).toBeLessThan(luminance("#4a2f1c"));
  });

  test("a pocket is black in the middle", () => {
    expect(pocketStops("#0d0d0d")[0]?.colour).toBe("#000000");
  });

  test("ball shading is light at the highlight, clear in the middle and dark at the rim", () => {
    expect(BALL_SHADE_STOPS[0]?.colour).toBe("#ffffff");
    expect(BALL_SHADE_STOPS.some((s) => s.opacity === 0)).toBe(true);
    expect(BALL_SHADE_STOPS[BALL_SHADE_STOPS.length - 1]?.colour).toBe("#000000");
    expect(BALL_SHADOW_STOPS[BALL_SHADOW_STOPS.length - 1]?.opacity).toBe(0);
  });
});

describe("svgIdPrefix", () => {
  test("React's ids become safe for url(#...)", () => {
    expect(svgIdPrefix(":r0:")).toBe("baize-r0");
    expect(svgIdPrefix("«r1»")).toBe("baize-r1");
    expect(svgIdPrefix("_r_2_")).toBe("baize-_r_2_");
  });
});
