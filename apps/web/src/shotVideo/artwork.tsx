import type { SimResult } from "@baize/physics";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { PlaybackLayer } from "../components/PlaybackLayer";
import { TableView } from "../components/TableView";
import type { Scene } from "../doc/resolve";
import type { DiagramStyle } from "../doc/types";
import { svgCanvas, svgText } from "../export/exportDiagram";
import type { Orientation } from "../view/transform";

/**
 * The drawing of a shot taken apart for a video: the empty table once, and each ball and its
 * shadow as small pictures to place on every frame. They come from the editor's own components,
 * drawn out of sight, so a video looks like the diagram in every theme.
 */
export interface Artwork {
  /** The drawing's own area, in screen metres (the table, its rails and the caption). */
  box: { x: number; y: number; width: number; height: number };
  table: CanvasImageSource;
  balls: readonly BallArt[];
}

export interface BallArt {
  id: string;
  body: CanvasImageSource;
  /** Absent in the themes without shadows. */
  shadow: CanvasImageSource | undefined;
  /** The pictures reach this far from the ball's centre on every side, metres. */
  reachM: number;
}

/** How far a ball's picture reaches past its centre, in radii: enough for the shadow. */
const REACH_RADII = 2;

/** The diagram as self-contained SVG, drawn off the screen with the balls where they start. */
function setupSvg(
  scene: Scene,
  result: SimResult,
  style: DiagramStyle | undefined,
  orientation: Orientation,
  tuned: boolean,
): string {
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = "position:fixed;left:-10000px;top:0;width:1000px;height:1000px";
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    flushSync(() => {
      root.render(
        <TableView scene={scene} orientation={orientation} style={style}>
          <PlaybackLayer scene={scene} result={result} t={0} />
        </TableView>,
      );
    });
    const svg = host.querySelector<SVGSVGElement>("svg.table-view");
    if (!svg) throw new Error("The diagram could not be drawn.");
    return svgText(svg, undefined, tuned);
  } finally {
    root.unmount();
    host.remove();
  }
}

export async function makeArtwork(
  scene: Scene,
  result: SimResult,
  style: DiagramStyle | undefined,
  orientation: Orientation,
  tuned: boolean,
  scaleFor: (box: Artwork["box"]) => number,
): Promise<Artwork> {
  const whole = new DOMParser().parseFromString(
    setupSvg(scene, result, style, orientation, tuned),
    "image/svg+xml",
  ).documentElement as unknown as SVGSVGElement;
  const [x = 0, y = 0, width = 1, height = 1] = (whole.getAttribute("viewBox") ?? "")
    .split(/\s+/)
    .map(Number);
  const box = { x, y, width, height };
  const scale = scaleFor(box);

  const draw = (root: Element, area: Artwork["box"]): Promise<HTMLCanvasElement> => {
    const size = {
      width: Math.max(1, Math.round(area.width * scale)),
      height: Math.max(1, Math.round(area.height * scale)),
    };
    root.setAttribute("viewBox", [area.x, area.y, area.width, area.height].join(" "));
    root.setAttribute("width", String(size.width));
    root.setAttribute("height", String(size.height));
    return svgCanvas(new XMLSerializer().serializeToString(root), size);
  };

  const table = whole.cloneNode(true) as Element;
  table.querySelector("[data-playback-layer]")?.remove();

  /** One part of the drawing with the gradients it may use, seen through a square round `at`. */
  const cutOut = (part: Element, at: { x: number; y: number }, reachM: number) => {
    const root = whole.cloneNode(false) as Element;
    for (const defs of whole.querySelectorAll("defs")) root.appendChild(defs.cloneNode(true));
    root.appendChild(part.cloneNode(true));
    const side = 2 * reachM;
    return draw(root, { x: at.x - reachM, y: at.y - reachM, width: side, height: side });
  };

  const shadows = [...whole.querySelectorAll("[data-ball-shadows] > ellipse")];
  const balls = await Promise.all(
    [...whole.querySelectorAll("[data-playback-ball]")].map(async (body, i): Promise<BallArt> => {
      const id = body.getAttribute("data-playback-ball") ?? "";
      const [bx = 0, by = 0] = (
        /translate\(([^)]*)\)/.exec(body.getAttribute("transform") ?? "")?.[1] ?? ""
      )
        .split(/[\s,]+/)
        .map(Number);
      const reachM = REACH_RADII * (scene.balls.find((b) => b.id === id)?.radiusM ?? 0.03);
      const shadow = shadows[i];
      return {
        id,
        body: await cutOut(body, { x: bx, y: by }, reachM),
        shadow: shadow ? await cutOut(shadow, { x: bx, y: by }, reachM) : undefined,
        reachM,
      };
    }),
  );
  return { box, table: await draw(table, box), balls };
}
