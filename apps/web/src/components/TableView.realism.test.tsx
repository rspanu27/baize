import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { newDoc, resolveDoc } from "../doc/resolve";
import type { Scene } from "../doc/resolve";
import type { DiagramStyle } from "../doc/types";
import { clothLampStops } from "../view/realism";
import { shade } from "../view/shade";
import { THEMES } from "../view/theme";
import { RealisticSight, sightShapeFor, tableGradientIds } from "./TableRealism";
import { TableView } from "./TableView";

function sceneFor(id: string, colour?: string): Scene {
  const doc = newDoc(id);
  const r = resolveDoc(colour ? { ...doc, cloth: { ...doc.cloth, colour } } : doc);
  if (!r.ok) throw new Error(r.problems.join(" "));
  return r.scene;
}

function render(scene: Scene, style?: DiagramStyle): string {
  return renderToStaticMarkup(<TableView scene={scene} orientation="landscape" style={style} />);
}

function ids(markup: string): string[] {
  return [...markup.matchAll(/ id="([^"]+)"/g)].map((m) => m[1] as string);
}

function refs(markup: string): string[] {
  return [...markup.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1] as string);
}

const pool = sceneFor("pool-9@1");

describe("the realistic table look", () => {
  test("the table theme is drawn with gradients; print and dark stay flat", () => {
    const table = render(pool);
    expect(table).toContain("<radialGradient");
    expect(table).toContain("<linearGradient");
    expect(table).toContain("data-cloth-lamp");
    expect(table).toContain("data-rail-bevel");
    for (const theme of ["print", "dark"] as const) {
      const flat = render(pool, { theme });
      expect(flat).not.toContain("Gradient");
      expect(flat).not.toContain("url(#");
      expect(flat).not.toContain("data-realistic");
      expect(flat).not.toContain("data-sight");
    }
  });

  test("behind each corner pocket the rail is cut away, so no cloth shows past the jaws", () => {
    const table = render(pool);
    const cuts = [...table.matchAll(/<rect data-pocket-cut=""[^>]*fill="([^"]+)"/g)];
    expect(cuts).toHaveLength(4);
    for (const c of cuts) expect(c[1]).toBe(shade(THEMES.table.rail, -0.5));
    // Cut-outs come before the pockets and cushions, which are drawn over them.
    const firstPocket = table.search(/fill="url\(#[^)]*-pocket\)"/);
    expect(firstPocket).toBeGreaterThan(0);
    expect(table.lastIndexOf("data-pocket-cut")).toBeLessThan(firstPocket);
    for (const theme of ["print", "dark"] as const) {
      expect(render(pool, { theme })).not.toContain("data-pocket-cut");
    }
  });

  test("no filters: dragging must stay smooth", () => {
    expect(render(pool)).not.toMatch(/<filter|filter=/);
  });

  test("every gradient reference points at a gradient in the same drawing", () => {
    const markup = render(pool);
    const defined = new Set(ids(markup));
    const used = refs(markup);
    expect(used.length).toBeGreaterThan(0);
    for (const id of used) expect(defined.has(id), id).toBe(true);
    // One gradient per rail strip and per cushion, plus cloth, pocket, sight and the two
    // gradients every ball shares.
    expect(defined.size).toBe(4 + 6 + 3 + 2);
  });

  test("two tables on one page have ids of their own", () => {
    const both = renderToStaticMarkup(
      <>
        <TableView scene={pool} orientation="landscape" />
        <TableView scene={pool} orientation="portrait" />
      </>,
    );
    const all = ids(both);
    expect(all.length).toBe(2 * 15);
    expect(new Set(all).size).toBe(all.length);
    // Each drawing paints only with its own gradients.
    const [first, second] = both.split("</svg>") as [string, string];
    for (const part of [first, second]) {
      const own = new Set(ids(part));
      for (const id of refs(part)) expect(own.has(id), id).toBe(true);
    }
    // Ids are safe inside url(#...): no colons or other odd characters.
    for (const id of all) expect(id).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  test("the lamp over the cloth is derived from the document's cloth, even a custom one", () => {
    const custom = "#7a2d55";
    const markup = render(sceneFor("pool-9@1", custom));
    const lamp = /<radialGradient id="[^"]*-cloth"[^>]*>(.*?)<\/radialGradient>/.exec(markup);
    expect(lamp).not.toBeNull();
    const stops = [...(lamp?.[1] ?? "").matchAll(/stop-color="([^"]+)"/g)].map((m) => m[1]);
    expect(stops).toEqual(clothLampStops(custom).map((s) => s.colour));
    expect(stops[0]).toBe(shade(custom, 0.06));
    expect(stops[stops.length - 1]).toBe(shade(custom, -0.1));
    // The flat cloth underneath is still the document's colour.
    expect(markup).toContain(`fill="${custom}"`);
  });

  test("the cushions are shaded from the cloth colour along their own normals", () => {
    const markup = render(sceneFor("pool-9@1", "#336699"));
    const cushions = [...markup.matchAll(/<linearGradient id="[^"]*-cushion-\d"([^>]*)>/g)];
    expect(cushions).toHaveLength(6);
    for (const [, attrs] of cushions) expect(attrs).toContain('gradientUnits="userSpaceOnUse"');
    expect(markup).toContain(`stop-color="${shade("#336699", -0.05)}"`);
  });

  test("pockets keep the geometry's radius and fall away into black", () => {
    const markup = render(pool);
    const flat = render(pool, { theme: "print" });
    const radii = (m: string, fill: RegExp) =>
      [...m.matchAll(/<circle cx="[^"]+" cy="[^"]+" r="([^"]+)" fill="([^"]+)"/g)]
        .filter((c) => fill.test(c[2] as string))
        .map((c) => Number(c[1]));
    expect(radii(markup, /-pocket\)$/)).toEqual(radii(flat, /^#4a4a4a$/));
    expect(markup).toContain('stop-color="#000000"');
  });

  test("pool tables get diamond sights where the flat look puts round ones", () => {
    const markup = render(pool);
    const diamonds = [...markup.matchAll(/data-sight="diamond"/g)];
    expect(diamonds).toHaveLength(18);
    expect(markup).not.toContain('data-sight="dot"');
    // Same centres as the flat sights.
    const flatCentres = [
      ...render(pool, { theme: "dark" }).matchAll(
        new RegExp(`<circle cx="([^"]+)" cy="([^"]+)" r="[^"]+" fill="${THEMES.dark.sight}"`, "g"),
      ),
    ].map((m) => [Number(m[1]), Number(m[2])]);
    const tips = [
      ...markup.matchAll(/<path d="M (\S+) (\S+) L (\S+) (\S+) L[^"]*"[^>]*data-sight/g),
    ].map((m) => [Number(m[1]), Number(m[4])]);
    expect(tips).toHaveLength(flatCentres.length);
    tips.forEach(([x, y], i) => {
      expect(x).toBeCloseTo(flatCentres[i]?.[0] ?? NaN, 4);
      expect(y).toBeCloseTo(flatCentres[i]?.[1] ?? NaN, 4);
    });
  });

  test("snooker sights are dots and pool and blackball sights are diamonds", () => {
    expect(sightShapeFor("snooker")).toBe("dot");
    expect(sightShapeFor("pool")).toBe("diamond");
    expect(sightShapeFor("blackball")).toBe("diamond");
    const draw = (game: "snooker" | "pool") =>
      renderToStaticMarkup(
        <svg>
          <RealisticSight
            name="s"
            cx={0.1}
            cy={0.2}
            game={game}
            ids={tableGradientIds("t")}
            edge="#000000"
          />
        </svg>,
      );
    expect(draw("snooker")).toMatch(/<circle cx="0.1" cy="0.2"[^>]*fill="url\(#t-sight\)"/);
    expect(draw("pool")).toMatch(/<path d="M 0.1 [^"]+"[^>]*fill="url\(#t-sight\)"/);
  });
});
