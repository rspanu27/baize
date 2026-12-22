import { buildTableGeometry } from "@baize/physics";
import { markingsFor } from "@baize/tables";
import { useId, useMemo } from "react";
import type { ReactNode } from "react";
import type { Scene } from "../doc/resolve";
import type { DiagramStyle } from "../doc/types";
import {
  CAPTION_UNITS,
  CHAR_WIDTH_EM,
  LINE_HEIGHT,
  captionLayout,
  withCaptionBand,
} from "../view/caption";
import type { CaptionLayout } from "../view/caption";
import {
  CUSHION_DARKEN,
  CUSHION_DEPTH_M,
  MARKING_WIDTH_M,
  RAIL_CORNER_RADIUS_M,
  RAIL_WIDTH_M,
  SIGHT_RADIUS_M,
  SPOT_RADIUS_M,
} from "../view/constants";
import { DrawStyleContext } from "../view/drawStyleContext";
import { shade } from "../view/shade";
import { svgIdPrefix } from "../view/svgIds";
import {
  bedCorners,
  cushionShapes,
  markingShapes,
  pocketCircles,
  railStrips,
  tableRect,
} from "../view/tableArt";
import { resolveDrawStyle, themeCssVars } from "../view/theme";
import type { ThemeColours } from "../view/theme";
import { makeViewTransform } from "../view/transform";
import type { Orientation } from "../view/transform";
import { ViewTransformContext } from "../view/viewContext";
import { BallGradientContext, BallGradientDefs, ballGradientIds } from "./BallShading";
import {
  RailAndLamp,
  RealisticCushion,
  RealisticPocket,
  RealisticSight,
  TableGradients,
  tableGradientIds,
} from "./TableRealism";
import "./TableView.css";

/** Width of the thin outline themes may draw around the rails. */
const OUTLINE_WIDTH_M = 0.004;

export interface TableViewProps {
  scene: Scene;
  orientation: Orientation;
  /** How the diagram is drawn (theme, caption); absent means the defaults. */
  style?: DiagramStyle | undefined;
  /** Drawn on top of the table, in screen space; use `useViewTransform()` to place things. */
  children?: ReactNode;
}

/** The caption, in a band under the table: centred, squeezed to fit if a line is too long. */
function CaptionBand({ layout, colours }: { layout: CaptionLayout; colours: ThemeColours }) {
  const { band, textLength } = layout;
  return (
    <g data-caption="">
      <rect
        x={band.x}
        y={band.y}
        width={band.width}
        height={band.height}
        fill={colours.captionBackground}
      />
      {layout.lines.map((line, i) => {
        const y = layout.y + i * LINE_HEIGHT * layout.fontSize;
        const squeezed =
          textLength !== undefined && [...line].length * CHAR_WIDTH_EM * CAPTION_UNITS > textLength;
        return (
          <text
            key={i}
            transform={`translate(${String(layout.x)} ${String(y)}) scale(${String(layout.scale)})`}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={CAPTION_UNITS}
            fontFamily="system-ui, sans-serif"
            fill={colours.captionText}
            textLength={squeezed ? textLength : undefined}
            lengthAdjust={squeezed ? "spacingAndGlyphs" : undefined}
          >
            {line}
          </text>
        );
      })}
    </g>
  );
}

/** The table seen from above: rails, cloth, pockets, cushions and markings. */
export function TableView({ scene, orientation, style, children }: TableViewProps) {
  const { table, cloth } = scene;
  const { widthM, lengthM } = table.playingArea;

  const transform = useMemo(
    () => makeViewTransform({ widthM, lengthM }, orientation),
    [widthM, lengthM, orientation],
  );
  const geometry = useMemo(() => buildTableGeometry(table), [table]);

  const draw = useMemo(() => resolveDrawStyle(style), [style]);
  const colours = draw.colours;
  const tableBox = transform.viewBox(RAIL_WIDTH_M);
  const box = withCaptionBand(tableBox, draw.caption);
  const caption = draw.caption === undefined ? undefined : captionLayout(draw.caption, tableBox);
  const rails = tableRect(transform, RAIL_WIDTH_M);
  const bed = tableRect(transform, CUSHION_DEPTH_M);
  const clothColour = colours.cloth ?? cloth.colour;
  const cushionColour = colours.cushion ?? shade(clothColour, -CUSHION_DARKEN);
  const cushionEdge = colours.cushionEdge ?? shade(clothColour, -CUSHION_DARKEN - 0.15);
  const cushions = cushionShapes(geometry, CUSHION_DEPTH_M, transform);
  const pockets = pocketCircles(geometry, transform);
  const markings = markingShapes(markingsFor(table), transform);
  const cssVars = themeCssVars(colours);
  // The realistic look's gradients, with ids of this drawing's own.
  const realistic = colours.realistic === true;
  const prefix = svgIdPrefix(useId());
  const ids = tableGradientIds(prefix);
  const ballIds = useMemo(() => ballGradientIds(prefix), [prefix]);
  const strips = realistic ? railStrips(rails, bed, RAIL_CORNER_RADIUS_M) : [];
  const sightEdge = shade(colours.rail, -0.5);
  // The rail's darkest wood, where it meets the rubber (the last stop of `railStops`).
  const railInner = sightEdge;

  return (
    <ViewTransformContext.Provider value={transform}>
      <DrawStyleContext.Provider value={draw}>
        <svg
          className="table-view"
          viewBox={`${String(box.x)} ${String(box.y)} ${String(box.width)} ${String(box.height)}`}
          preserveAspectRatio="xMidYMid meet"
          role="group"
          aria-label={`${table.name}, seen from above`}
          data-theme={draw.theme === "table" ? undefined : draw.theme}
          data-caption-band={caption ? caption.band.height : undefined}
          style={cssVars}
        >
          {realistic ? (
            <>
              <TableGradients
                ids={ids}
                colours={colours}
                cloth={clothColour}
                strips={strips}
                cushions={cushions}
              />
              <BallGradientDefs ids={ballIds} />
            </>
          ) : null}
          {colours.sheet ? (
            <rect
              data-sheet=""
              x={box.x}
              y={box.y}
              width={box.width}
              height={box.height}
              fill={colours.sheet}
            />
          ) : null}
          <rect
            {...rails}
            rx={RAIL_CORNER_RADIUS_M}
            fill={colours.rail}
            stroke={colours.railOutline}
            strokeWidth={colours.railOutline ? OUTLINE_WIDTH_M : undefined}
          />
          <rect {...bed} fill={clothColour} />
          {realistic ? (
            <RailAndLamp
              ids={ids}
              colours={colours}
              rails={rails}
              bed={bed}
              cornerRadius={RAIL_CORNER_RADIUS_M}
              strips={strips}
            />
          ) : null}
          {realistic
            ? // Behind each corner pocket the rail is cut away: no cloth shows past the jaws.
              bedCorners(bed, CUSHION_DEPTH_M).map((c, i) => (
                <rect key={i} data-pocket-cut="" {...c} fill={railInner} />
              ))
            : null}
          {pockets.map((p) =>
            realistic ? (
              <RealisticPocket key={p.id} pocket={p} ids={ids} />
            ) : (
              <circle key={p.id} cx={p.cx} cy={p.cy} r={p.r} fill={colours.pocket} />
            ),
          )}
          {cushions.map((c, i) =>
            realistic ? (
              <RealisticCushion
                key={i}
                cushion={c}
                index={i}
                ids={ids}
                cloth={clothColour}
                edge={cushionEdge}
              />
            ) : (
              <path key={i} d={c.d} fill={cushionColour} stroke={cushionEdge} strokeWidth={0.003} />
            ),
          )}
          {markings.map((m) => {
            switch (m.kind) {
              case "line":
                return (
                  <line
                    key={m.name}
                    x1={m.x1}
                    y1={m.y1}
                    x2={m.x2}
                    y2={m.y2}
                    stroke={colours.marking}
                    strokeOpacity={colours.lineOpacity}
                    strokeWidth={MARKING_WIDTH_M}
                  />
                );
              case "arc":
                return (
                  <path
                    key={m.name}
                    d={m.d}
                    fill="none"
                    stroke={colours.marking}
                    strokeOpacity={colours.lineOpacity}
                    strokeWidth={MARKING_WIDTH_M}
                  />
                );
              case "spot":
                return (
                  <circle
                    key={m.name}
                    cx={m.cx}
                    cy={m.cy}
                    r={SPOT_RADIUS_M}
                    fill={colours.marking}
                    fillOpacity={colours.spotOpacity}
                  />
                );
              case "sight":
                return realistic ? (
                  <RealisticSight
                    key={m.name}
                    name={m.name}
                    cx={m.cx}
                    cy={m.cy}
                    game={table.game}
                    ids={ids}
                    edge={sightEdge}
                  />
                ) : (
                  <circle
                    key={m.name}
                    cx={m.cx}
                    cy={m.cy}
                    r={SIGHT_RADIUS_M}
                    fill={colours.sight}
                  />
                );
            }
          })}
          {caption ? <CaptionBand layout={caption} colours={colours} /> : null}
          <BallGradientContext.Provider value={realistic ? ballIds : undefined}>
            {children}
          </BallGradientContext.Provider>
        </svg>
      </DrawStyleContext.Provider>
    </ViewTransformContext.Provider>
  );
}
