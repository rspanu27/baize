import type { GameType } from "@baize/tables";
import { SIGHT_RADIUS_M } from "../view/constants";
import {
  CLOTH_LAMP_RADIUS,
  POCKET_RIM_COLOUR,
  POCKET_RIM_OPACITY,
  POCKET_RIM_WIDTH,
  clothLampStops,
  cushionNoseColour,
  cushionStops,
  pocketStops,
  railBevelColour,
  railStops,
  sightStops,
} from "../view/realism";
import { paint } from "../view/svgIds";
import { diamondPath } from "../view/tableArt";
import type { CushionShape, PocketCircle, RailStrip } from "../view/tableArt";
import type { ThemeColours } from "../view/theme";
import type { Box } from "../view/transform";
import { GradientStops } from "./GradientStops";

/**
 * The realistic ("table" theme) parts of the table drawing: wood rails, a lamp over the cloth,
 * shaded cushions, deep pockets and pearl sights. Gradients only, no filters, and every shape
 * is the same one the flat themes draw.
 */

/** Width of the lit line along a cushion's nose, metres. */
const NOSE_LINE_M = 0.003;
/** Width of the bevel line on the outer edge of the rail, metres. */
const BEVEL_M = 0.004;
/** A pool sight's half diagonal, as a multiple of the round sight's radius. */
const DIAMOND_HALF = 1.45;
/** Width of a sight's dark edge, metres. */
const SIGHT_EDGE_M = 0.0012;

export interface TableGradientIds {
  cloth: string;
  pocket: string;
  sight: string;
  rail: (side: RailStrip["side"]) => string;
  cushion: (index: number) => string;
}

export function tableGradientIds(prefix: string): TableGradientIds {
  return {
    cloth: `${prefix}-cloth`,
    pocket: `${prefix}-pocket`,
    sight: `${prefix}-sight`,
    rail: (side) => `${prefix}-rail-${side}`,
    cushion: (index) => `${prefix}-cushion-${String(index)}`,
  };
}

/** The table's gradients: one per rail strip and per cushion (each runs its own way). */
export function TableGradients({
  ids,
  colours,
  cloth,
  strips,
  cushions,
}: {
  ids: TableGradientIds;
  colours: ThemeColours;
  cloth: string;
  strips: readonly RailStrip[];
  cushions: readonly CushionShape[];
}) {
  const rail = railStops(colours.rail);
  const cushion = cushionStops(cloth);
  return (
    <defs>
      <radialGradient id={ids.cloth} cx={0.5} cy={0.5} r={CLOTH_LAMP_RADIUS}>
        <GradientStops stops={clothLampStops(cloth)} />
      </radialGradient>
      <radialGradient id={ids.pocket} cx={0.5} cy={0.5} r={0.5}>
        <GradientStops stops={pocketStops(colours.pocket)} />
      </radialGradient>
      <radialGradient id={ids.sight} cx={0.5} cy={0.5} r={0.5} fx={0.35} fy={0.3}>
        <GradientStops stops={sightStops(colours.sight)} />
      </radialGradient>
      {strips.map((s) => (
        <linearGradient
          key={s.side}
          id={ids.rail(s.side)}
          gradientUnits="userSpaceOnUse"
          {...s.shading}
        >
          <GradientStops stops={rail} />
        </linearGradient>
      ))}
      {cushions.map((c, i) => (
        <linearGradient key={i} id={ids.cushion(i)} gradientUnits="userSpaceOnUse" {...c.shading}>
          <GradientStops stops={cushion} />
        </linearGradient>
      ))}
    </defs>
  );
}

/** Wood across the rail's width, a bevel on its outer edge, and the lamp over the cloth. */
export function RailAndLamp({
  ids,
  colours,
  rails,
  bed,
  cornerRadius,
  strips,
}: {
  ids: TableGradientIds;
  colours: ThemeColours;
  rails: Box;
  bed: Box;
  cornerRadius: number;
  strips: readonly RailStrip[];
}) {
  return (
    <g data-realistic="">
      {strips.map((s) => (
        <path key={s.side} d={s.d} fill={paint(ids.rail(s.side))} />
      ))}
      <rect
        x={rails.x + BEVEL_M / 2}
        y={rails.y + BEVEL_M / 2}
        width={rails.width - BEVEL_M}
        height={rails.height - BEVEL_M}
        rx={Math.max(0, cornerRadius - BEVEL_M / 2)}
        fill="none"
        stroke={railBevelColour(colours.rail)}
        strokeOpacity={0.55}
        strokeWidth={BEVEL_M}
        data-rail-bevel=""
      />
      <rect {...bed} fill={paint(ids.cloth)} data-cloth-lamp="" />
    </g>
  );
}

/** A pocket: into black, with a dark rim ring inside the drop circle. */
export function RealisticPocket({ pocket, ids }: { pocket: PocketCircle; ids: TableGradientIds }) {
  const w = pocket.r * POCKET_RIM_WIDTH;
  return (
    <g>
      <circle cx={pocket.cx} cy={pocket.cy} r={pocket.r} fill={paint(ids.pocket)} />
      <circle
        cx={pocket.cx}
        cy={pocket.cy}
        r={pocket.r - w / 2}
        fill="none"
        stroke={POCKET_RIM_COLOUR}
        strokeOpacity={POCKET_RIM_OPACITY}
        strokeWidth={w}
      />
    </g>
  );
}

/** A cushion shaded from nose to back, with the lamp catching its nose. */
export function RealisticCushion({
  cushion,
  index,
  ids,
  cloth,
  edge,
}: {
  cushion: CushionShape;
  index: number;
  ids: TableGradientIds;
  cloth: string;
  edge: string;
}) {
  return (
    <g>
      <path d={cushion.d} fill={paint(ids.cushion(index))} stroke={edge} strokeWidth={0.003} />
      <path
        d={cushion.nose}
        fill="none"
        stroke={cushionNoseColour(cloth)}
        strokeOpacity={0.6}
        strokeWidth={NOSE_LINE_M}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </g>
  );
}

/** How sights are inlaid on a game's tables: diamonds on pool tables, dots on snooker tables. */
export function sightShapeFor(game: GameType): "diamond" | "dot" {
  return game === "snooker" ? "dot" : "diamond";
}

/** One pearl sight, at the same place the flat themes put it. */
export function RealisticSight({
  name,
  cx,
  cy,
  game,
  ids,
  edge,
}: {
  name: string;
  cx: number;
  cy: number;
  game: GameType;
  ids: TableGradientIds;
  edge: string;
}) {
  const common = {
    fill: paint(ids.sight),
    stroke: edge,
    strokeOpacity: 0.6,
    strokeWidth: SIGHT_EDGE_M,
    "data-sight": sightShapeFor(game),
    "data-name": name,
  };
  return sightShapeFor(game) === "dot" ? (
    <circle cx={cx} cy={cy} r={SIGHT_RADIUS_M} {...common} />
  ) : (
    <path d={diamondPath(cx, cy, SIGHT_RADIUS_M * DIAMOND_HALF)} {...common} />
  );
}
