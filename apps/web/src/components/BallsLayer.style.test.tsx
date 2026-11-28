import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { newDoc, resolveDoc } from "../doc/resolve";
import type { Scene } from "../doc/resolve";
import type { DiagramStyle } from "../doc/types";
import { DrawStyleContext } from "../view/drawStyleContext";
import { THEMES, resolveDrawStyle } from "../view/theme";
import { makeViewTransform } from "../view/transform";
import { ViewTransformContext } from "../view/viewContext";
import { BallBody } from "./BallBody";
import { BallsLayerView } from "./BallsLayer";
import { TableView } from "./TableView";

const resolved = resolveDoc({
  ...newDoc("pool-9@1"),
  balls: [
    { id: "b1", kind: "cue", x: 0.6, y: 0.6 },
    { id: "b2", kind: "9", x: 0.4, y: 1.5, confidence: 0.3 },
    { id: "b3", kind: "3", x: 0.8, y: 1.9 },
  ],
});
if (!resolved.ok) throw new Error("scene");
const scene: Scene = resolved.scene;

function renderLayer(style: DiagramStyle | undefined): string {
  const view = makeViewTransform(scene.table.playingArea, "landscape");
  return renderToStaticMarkup(
    <DrawStyleContext.Provider value={resolveDrawStyle(style)}>
      <ViewTransformContext.Provider value={view}>
        <svg>
          <BallsLayerView scene={scene} selectedBallId={undefined} />
        </svg>
      </ViewTransformContext.Provider>
    </DrawStyleContext.Provider>,
  );
}

function renderBall(kind: string, style: DiagramStyle | undefined): string {
  return renderToStaticMarkup(
    <DrawStyleContext.Provider value={resolveDrawStyle(style)}>
      <svg>
        <BallBody kind={kind} r={0.028} />
      </svg>
    </DrawStyleContext.Provider>,
  );
}

describe("BallsLayer style", () => {
  test("no style, an empty style and explicit defaults draw identical markup", () => {
    const plain = renderLayer(undefined);
    expect(renderLayer({})).toBe(plain);
    expect(renderLayer({ ballLabels: true, theme: "table" })).toBe(plain);
  });

  test("a pool ball has its number unless labels are off", () => {
    expect(renderBall("9", undefined)).toContain(">9</text>");
    const off = renderBall("9", { ballLabels: false });
    expect(off).not.toContain("<text");
    expect(off).not.toContain(">9<");
  });

  test("balls keep their colours and stripes when labels are off", () => {
    const on = renderBall("12", undefined);
    const off = renderBall("12", { ballLabels: false });
    expect(off).toContain("<path ");
    expect(off).toContain(on.match(/<path [^>]*fill="([^"]+)"/)?.[1] ?? "missing");
    expect(off).not.toContain("<text");
  });

  test("the uncertain mark stays when numbers are off: it is a warning, not a label", () => {
    expect(renderLayer(undefined)).toContain("uncertain position</title>");
    const off = renderLayer({ ballLabels: false });
    expect(off).toContain("ball-uncertain-ring");
    expect(off).toContain("uncertain position</title>");
    expect(off).toContain('aria-label="9 ball, uncertain position"');
    expect(off).not.toContain(">3</text>");
  });

  test("print gives balls a thin dark outline", () => {
    const html = renderBall("cue", { theme: "print" });
    expect(html).toContain(`stroke="${THEMES.print.ballOutline}"`);
    expect(html).toContain('stroke-opacity="1"');
  });

  test("the table look shades balls as spheres; print and dark keep the flat highlight", () => {
    const table = renderBall("9", undefined);
    expect(table).toContain("data-ball-shade");
    expect(table).toContain("<radialGradient");
    for (const theme of ["print", "dark"] as const) {
      const flat = renderBall("9", { theme });
      expect(flat).not.toContain("Gradient");
      expect(flat).not.toContain("url(#");
      expect(flat).toContain('fill-opacity="0.22"');
    }
  });

  test("a ball on its own (a palette button) defines the gradient it paints with", () => {
    const html = renderBall("cue", undefined);
    const id = /<radialGradient id="([^"]+-ball-shade)"/.exec(html)?.[1];
    expect(id).toBeDefined();
    expect(id).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(html).toContain(`fill="url(#${String(id)})"`);
  });

  test("balls on a table share the table's gradients instead of defining their own", () => {
    const html = renderToStaticMarkup(
      <TableView scene={scene} orientation="landscape">
        <BallsLayerView scene={scene} selectedBallId={undefined} />
      </TableView>,
    );
    expect([...html.matchAll(/-ball-shade"/g)]).toHaveLength(1);
    expect([...html.matchAll(/-ball-shadow"/g)]).toHaveLength(1);
    expect([...html.matchAll(/data-ball-shade=""/g)]).toHaveLength(scene.balls.length);
  });

  test("the contact shadows are one layer under all the balls, only in the table look", () => {
    const html = renderLayer(undefined);
    const layer = html.indexOf("data-ball-shadows");
    expect(layer).toBeGreaterThan(-1);
    expect(layer).toBeLessThan(html.indexOf("data-ball-id"));
    const shadows = html.slice(layer, html.indexOf("</g>", layer));
    expect([...shadows.matchAll(/<ellipse /g)]).toHaveLength(scene.balls.length);
    expect(shadows).toMatch(/pointer-events="none"/);
    // Each shadow is offset down and to the right of its ball.
    const view = makeViewTransform(scene.table.playingArea, "landscape");
    const first = scene.balls[0];
    if (!first) throw new Error("no ball");
    const c = view.toScreen(first);
    const m = /<ellipse cx="([^"]+)" cy="([^"]+)"/.exec(shadows);
    expect(Number(m?.[1])).toBeGreaterThan(c.x);
    expect(Number(m?.[2])).toBeGreaterThan(c.y);
    expect(renderLayer({ theme: "print" })).not.toContain("data-ball-shadows");
    expect(renderLayer({ theme: "dark" })).not.toContain("data-ball-shadows");
  });
});
