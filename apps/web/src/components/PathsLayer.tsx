import { ballLook } from "../view/ballLook";
import type { BallPath, PathModel, PathRole } from "../sim/pathModel";
import { simulationFor } from "../sim/useSimulation";
import { useDoc } from "../store/store";
import {
  CONTACT_DOT_RADIUS_M,
  CUSHION_DOT_RADIUS_M,
  FINAL_OUTLINE_DASH_M,
  FINAL_OUTLINE_WIDTH_M,
  FIRST_CONTACT_RADIUS_M,
  RING_HALO_OPACITY,
  FIRST_CONTACT_WIDTH_M,
  POCKET_RING_RADIUS_M,
  POCKET_RING_WIDTH_M,
  SLIDING_DASH_M,
  dashArray,
  lineDash,
  markVisible,
  pathColour,
  pathData,
  pathStyle,
  pieceRuns,
  ringColours,
  weighted,
} from "../view/pathArt";
import { useDrawStyle } from "../view/drawStyleContext";
import { useViewTransform } from "../view/viewContext";

function ballName(kind: string): string {
  return kind === "cue" ? "cue ball" : `${kind} ball`;
}

/**
 * Draws the simulated shot: ball paths, contact marks and final positions. Without "Show every
 * ball's path" only the cue ball and the first ball hit have paths; every ball that moves still
 * gets a ring, in its own colour, where it stops.
 */
export function PathsLayer({ paths }: { paths: PathModel | undefined }) {
  const doc = useDoc();
  const view = useViewTransform();
  const { colours, pathLine, pathWeight } = useDrawStyle();
  if (!paths) return null;

  const showAll = doc.style?.showAllPaths === true;
  const radiusOf = new Map(
    (simulationFor(doc).scene?.balls ?? []).map((b) => [b.id, b.radiusM] as const),
  );
  const roleOf = new Map<string, PathRole>(paths.paths.map((p) => [p.ballId, p.role] as const));
  const kindOf = new Map(paths.finals.map((f) => [f.ballId, f.kind] as const));

  const renderPath = (path: BallPath) => {
    const style = pathStyle(path.role, showAll);
    if (!style.visible) return null;
    const colour = pathColour(path.role, ballLook(path.kind).colour, colours);
    const widthM = weighted(style.widthM, pathWeight);
    // A dashed or dotted line is one run, so the pattern does not restart where the ball
    // changes from sliding to rolling.
    const patterned = lineDash(pathLine, widthM);
    const runs = patterned
      ? [path.pieces]
      : style.emphasised
        ? pieceRuns(path.pieces)
        : [path.pieces];
    const title =
      path.role === "first-object"
        ? `${ballName(path.kind)} path (first ball hit)`
        : `${ballName(path.kind)} path`;
    return (
      <g key={path.ballId} data-path={path.ballId} data-role={path.role}>
        <title>{title}</title>
        {runs.map((run, i) => (
          <path
            key={i}
            d={pathData(run, view)}
            fill="none"
            stroke={colour}
            strokeWidth={widthM}
            strokeOpacity={style.opacity}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={
              patterned
                ? dashArray(patterned)
                : style.emphasised && run[0]?.sliding
                  ? dashArray(SLIDING_DASH_M)
                  : undefined
            }
          />
        ))}
      </g>
    );
  };

  return (
    <g
      data-paths-layer=""
      data-incomplete={paths.complete ? undefined : "true"}
      pointerEvents="none"
      style={{ pointerEvents: "none" }}
    >
      {paths.paths.map(renderPath)}
      {paths.marks.map((m, i) => {
        if (!markVisible(m, (id) => roleOf.get(id), showAll)) return null;
        const c = view.toScreen(m.point);
        if (m.kind === "pocket") {
          const kind = kindOf.get(m.ballIds[0] ?? "") ?? "";
          return (
            <circle
              key={i}
              data-mark="pocket"
              cx={c.x}
              cy={c.y}
              r={POCKET_RING_RADIUS_M}
              fill="none"
              stroke={colours.mark}
              strokeWidth={POCKET_RING_WIDTH_M}
            >
              <title>{`${ballName(kind)} potted`}</title>
            </circle>
          );
        }
        if (m.kind === "ball-ball" && m.firstContact) {
          return (
            <circle
              key={i}
              data-mark="first-contact"
              cx={c.x}
              cy={c.y}
              r={FIRST_CONTACT_RADIUS_M}
              fill="none"
              stroke={colours.mark}
              strokeWidth={FIRST_CONTACT_WIDTH_M}
            >
              <title>first contact</title>
            </circle>
          );
        }
        return (
          <circle
            key={i}
            data-mark={m.kind}
            cx={c.x}
            cy={c.y}
            r={m.kind === "cushion" ? CUSHION_DOT_RADIUS_M : CONTACT_DOT_RADIUS_M}
            fill={colours.mark}
            fillOpacity={0.9}
          >
            <title>{m.kind === "cushion" ? "cushion contact" : "ball contact"}</title>
          </circle>
        );
      })}
      {paths.finals.map((f) => {
        if (!f.moved || f.pocketed) return null;
        const r = radiusOf.get(f.ballId);
        if (r === undefined) return null;
        const c = view.toScreen(f.position);
        // In the ball's own colour, so each ring says which ball stops there (see ringColours).
        const ring = ringColours(
          roleOf.get(f.ballId) ?? "other",
          ballLook(f.kind).colour,
          colours,
          colours.cloth ?? doc.cloth.colour,
        );
        const dash = dashArray(FINAL_OUTLINE_DASH_M);
        return (
          <g key={f.ballId}>
            {ring.halo ? (
              <circle
                data-final-halo={f.ballId}
                cx={c.x}
                cy={c.y}
                r={r}
                fill="none"
                stroke={ring.halo}
                strokeOpacity={ring.haloOpacity ?? RING_HALO_OPACITY}
                strokeWidth={FINAL_OUTLINE_WIDTH_M * 2}
                strokeDasharray={dash}
              />
            ) : null}
            <circle
              data-final={f.ballId}
              cx={c.x}
              cy={c.y}
              r={r}
              fill="none"
              stroke={ring.stroke}
              strokeOpacity={0.9}
              strokeWidth={FINAL_OUTLINE_WIDTH_M}
              strokeDasharray={dash}
            >
              <title>{`${ballName(f.kind)} final position`}</title>
            </circle>
          </g>
        );
      })}
    </g>
  );
}
