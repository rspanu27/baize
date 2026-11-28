import { useDrawStyle } from "../view/drawStyleContext";
import { BALL_SHADOW } from "../view/realism";
import { paint } from "../view/svgIds";
import type { Point } from "../view/transform";
import { useBallGradients } from "./BallShading";

export interface ShadowedBall {
  id: string;
  /** Centre, in screen space. */
  at: Point;
  r: number;
}

/**
 * The balls' soft contact shadows on the cloth, drawn as one layer under all the balls so no
 * shadow falls on a neighbouring ball. Only the realistic look has them.
 */
export function BallShadows({ balls }: { balls: readonly ShadowedBall[] }) {
  const { colours } = useDrawStyle();
  const realistic = colours.realistic === true;
  const gradients = useBallGradients(realistic);
  if (!realistic) return null;
  const fill = paint(gradients.ids.shadow);
  return (
    <g data-ball-shadows="" pointerEvents="none" aria-hidden="true">
      {gradients.defs}
      {balls.map((b) => (
        <ellipse
          key={b.id}
          cx={b.at.x + b.r * BALL_SHADOW.dx}
          cy={b.at.y + b.r * BALL_SHADOW.dy}
          rx={b.r * BALL_SHADOW.rx}
          ry={b.r * BALL_SHADOW.ry}
          fill={fill}
        />
      ))}
    </g>
  );
}
