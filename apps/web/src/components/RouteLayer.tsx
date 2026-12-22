import { sampleAt } from "@baize/physics";
import type { PlannedShot } from "@baize/planner";
import { useMemo } from "react";
import type { Scene } from "../doc/resolve";
import { planFor, usePlanner } from "../planner/plannerStore";
import { buildPathModel } from "../sim/pathModel";
import type { PathModel, PathPiece, Point } from "../sim/pathModel";
import { useDoc } from "../store/store";
import { ballLook, ballName } from "../view/ballLook";
import { useDrawStyle } from "../view/drawStyleContext";
import {
  FAINT_OPACITY,
  FAINT_WIDTH_M,
  FINAL_OUTLINE_DASH_M,
  FINAL_OUTLINE_WIDTH_M,
  STRONG_WIDTH_M,
  dashArray,
  pathColour,
  pathData,
} from "../view/pathArt";
import { useViewTransform } from "../view/viewContext";

/**
 * The planner's route drawn on the table: for each step its number at the target ball, a line
 * from that ball to its pocket (its real path when the pot is not direct), the cue ball's path and a numbered outline where the cue ball
 * stops. The selected step stands out, with the paths of the other balls it moves drawn faintly.
 * Nothing here takes pointer events, so balls can still be dragged through it.
 */

/** Radius of a step number's badge, metres: a little larger than a ball, to read on a phone. */
export const BADGE_RADIUS_M = 0.03;
/** Badges are drawn in these units and scaled, as browsers floor tiny font sizes. */
const BADGE_UNITS = 100;
const POCKET_LINE_DASH_M: readonly [number, number] = [0.02, 0.014];

/** What the layer draws for one step, in table coordinates. */
export interface RouteStepArt {
  index: number;
  targetName: string;
  /** Where the target ball starts, and where it drops (absent if it does not drop as planned). */
  target: Point | undefined;
  pocket: Point | undefined;
  /** For a pot that is not direct, where the ball may touch a cushion on its way: its path. */
  targetPieces: PathPiece[] | undefined;
  /** For a combination, the ball the cue ball hits: where it starts, and its way to the target. */
  first: { at: Point; pieces: PathPiece[] } | undefined;
  cuePieces: PathPiece[];
  cueStop: Point;
  /** The paths of the other balls the step moves (drawn only while the step is selected). */
  otherPaths: { ballId: string; kind: string; pieces: PathPiece[] }[];
}

/** The ball a combination is played onto, up to where it meets the ball to pot. */
function firstBallOf(step: PlannedShot, model: PathModel): RouteStepArt["first"] {
  if (step.via?.kind !== "combination") return undefined;
  const id = step.via.firstBallId;
  const start = sampleAt(step.result, 0).find((b) => b.id === id);
  if (!start) return undefined;
  const contact = step.result.events.find(
    (e) =>
      e.type === "ball-ball" &&
      [e.ballId, e.otherBallId].includes(id) &&
      [e.ballId, e.otherBallId].includes(step.targetId),
  );
  const pieces = model.paths.find((p) => p.ballId === id)?.pieces ?? [];
  return {
    at: { x: start.position.x, y: start.position.y },
    pieces: contact ? pieces.filter((p) => p.t1 <= contact.t + 1e-9) : [],
  };
}

/** The drawable parts of a route; pure, so the layer and its tests share it. */
export function routeArt(
  steps: readonly PlannedShot[],
  scene: Scene,
  cueBallId: string,
  kindOf: ReadonlyMap<string, string>,
): RouteStepArt[] {
  return steps.map((step, index) => {
    const start = sampleAt(step.result, 0).find((b) => b.id === step.targetId);
    const drop = step.result.events.find((e) => e.type === "pocket" && e.ballId === step.targetId);
    const model = buildPathModel(step.result, scene);
    return {
      index,
      targetName: ballName(kindOf.get(step.targetId) ?? step.targetId),
      target: start ? { x: start.position.x, y: start.position.y } : undefined,
      pocket: drop && drop.type === "pocket" ? { x: drop.point.x, y: drop.point.y } : undefined,
      targetPieces: step.via
        ? model.paths.find((p) => p.ballId === step.targetId)?.pieces
        : undefined,
      first: firstBallOf(step, model),
      cuePieces: model.paths.find((p) => p.ballId === cueBallId)?.pieces ?? [],
      cueStop: { x: step.cueStop.x, y: step.cueStop.y },
      otherPaths: model.paths
        .filter((p) => p.ballId !== cueBallId && p.pieces.length > 0)
        .map((p) => ({ ballId: p.ballId, kind: p.kind, pieces: p.pieces })),
    };
  });
}

function Badge({
  at,
  n,
  fill,
  text,
  stroke,
}: {
  at: Point;
  n: number;
  fill: string;
  text: string;
  stroke: string;
}) {
  const k = BADGE_RADIUS_M / BADGE_UNITS;
  return (
    <g transform={`translate(${String(at.x)} ${String(at.y)}) scale(${String(k)})`}>
      <circle r={BADGE_UNITS} fill={fill} stroke={stroke} strokeWidth={BADGE_UNITS * 0.14} />
      <text
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={BADGE_UNITS * 1.2}
        fontWeight={700}
        fontFamily="system-ui, sans-serif"
        fill={text}
      >
        {n}
      </text>
    </g>
  );
}

export interface RouteLayerViewProps {
  art: readonly RouteStepArt[];
  selected: number | undefined;
  cueRadiusM: number;
  ballRadiusM: number;
}

export function RouteLayerView({ art, selected, cueRadiusM, ballRadiusM }: RouteLayerViewProps) {
  const view = useViewTransform();
  const { colours } = useDrawStyle();
  const opacityOf = (i: number) => (selected === undefined ? 0.9 : selected === i ? 1 : 0.4);
  const widthOf = (i: number) => (selected === i ? STRONG_WIDTH_M * 1.5 : STRONG_WIDTH_M);
  // The selected step is drawn last, on top of the others.
  const order = [...art].sort(
    (a, b) => Number(a.index === selected) - Number(b.index === selected) || a.index - b.index,
  );
  // Badges sit up and to the left of the target ball on screen, clear of its own number.
  const offset = (ballRadiusM + BADGE_RADIUS_M) * Math.SQRT1_2;

  return (
    <g data-route-layer="" pointerEvents="none" style={{ pointerEvents: "none" }}>
      {order.map((s) => {
        const n = s.index + 1;
        const target = s.target ? view.toScreen(s.target) : undefined;
        const pocket = s.pocket ? view.toScreen(s.pocket) : undefined;
        const stop = view.toScreen(s.cueStop);
        return (
          <g
            key={s.index}
            data-route-step={n}
            data-selected={selected === s.index ? "true" : undefined}
            opacity={opacityOf(s.index)}
          >
            <title>{`Shot ${String(n)}: ${s.targetName}`}</title>
            {selected === s.index
              ? s.otherPaths.map((p) => (
                  <path
                    key={p.ballId}
                    data-route-ball-path={p.ballId}
                    d={pathData(p.pieces, view)}
                    fill="none"
                    stroke={pathColour("other", ballLook(p.kind).colour, colours)}
                    strokeWidth={FAINT_WIDTH_M}
                    strokeOpacity={FAINT_OPACITY}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ))
              : null}
            {pocket && s.targetPieces ? (
              <path
                data-route-pocket-line=""
                d={pathData(s.targetPieces, view)}
                fill="none"
                stroke={colours.mark}
                strokeWidth={widthOf(s.index)}
                strokeDasharray={dashArray(POCKET_LINE_DASH_M)}
                strokeLinecap="round"
              />
            ) : target && pocket ? (
              <line
                data-route-pocket-line=""
                x1={target.x}
                y1={target.y}
                x2={pocket.x}
                y2={pocket.y}
                stroke={colours.mark}
                strokeWidth={widthOf(s.index)}
                strokeDasharray={dashArray(POCKET_LINE_DASH_M)}
                strokeLinecap="round"
              />
            ) : null}
            {s.first && s.first.pieces.length > 0 ? (
              <path
                data-route-first-path=""
                d={pathData(s.first.pieces, view)}
                fill="none"
                stroke={colours.mark}
                strokeWidth={widthOf(s.index)}
                strokeDasharray={dashArray(POCKET_LINE_DASH_M)}
                strokeLinecap="round"
              />
            ) : null}
            {s.cuePieces.length > 0 ? (
              <path
                data-route-cue-path=""
                d={pathData(s.cuePieces, view)}
                fill="none"
                stroke={colours.cuePath}
                strokeWidth={widthOf(s.index)}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null}
            {s.index > 0
              ? // Where a later step expects its balls, which an earlier step may have moved.
                [target, s.first ? view.toScreen(s.first.at) : undefined].map((at, i) =>
                  at ? (
                    <circle
                      key={i}
                      data-route-target={i === 0 ? "" : "first"}
                      cx={at.x}
                      cy={at.y}
                      r={ballRadiusM}
                      fill="none"
                      stroke={colours.mark}
                      strokeWidth={FINAL_OUTLINE_WIDTH_M}
                      strokeDasharray={dashArray(FINAL_OUTLINE_DASH_M)}
                    />
                  ) : null,
                )
              : null}
            <circle
              data-route-stop=""
              cx={stop.x}
              cy={stop.y}
              r={cueRadiusM}
              fill="none"
              stroke={colours.cuePath}
              strokeWidth={FINAL_OUTLINE_WIDTH_M * (selected === s.index ? 1.5 : 1)}
              strokeDasharray={dashArray(FINAL_OUTLINE_DASH_M)}
            />
            <Badge
              at={stop}
              n={n}
              fill={colours.captionBackground}
              text={colours.captionText}
              stroke={colours.cuePath}
            />
            {target ? (
              <Badge
                at={{ x: target.x - offset, y: target.y - offset }}
                n={n}
                fill={colours.captionBackground}
                text={colours.captionText}
                stroke={colours.mark}
              />
            ) : null}
          </g>
        );
      })}
    </g>
  );
}

/** The route of the planner panel, when there is one for the current document. */
export function RouteLayer({ scene }: { scene: Scene }) {
  const doc = useDoc();
  const plan = usePlanner((s) => s.plan);
  const owned = planFor(plan, doc);
  const route = owned?.route;
  const planDoc = owned?.planDoc;
  const cueBallId = owned?.cueBallId ?? "";
  const art = useMemo(() => {
    if (!route || !planDoc) return [];
    const kindOf = new Map<string, string>(planDoc.balls.map((b) => [b.id, b.kind]));
    return routeArt(route.steps, scene, cueBallId, kindOf);
  }, [route, planDoc, scene, cueBallId]);
  if (!owned || art.length === 0) return null;
  const cue = scene.balls.find((b) => b.id === cueBallId);
  const radius = cue?.radiusM ?? scene.balls[0]?.radiusM ?? 0;
  return (
    <RouteLayerView art={art} selected={owned.selected} cueRadiusM={radius} ballRadiusM={radius} />
  );
}
