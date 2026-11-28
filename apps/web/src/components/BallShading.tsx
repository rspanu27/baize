import { createContext, useContext, useId } from "react";
import type { ReactNode } from "react";
import { BALL_LIGHT, BALL_SHADE_STOPS, BALL_SHADOW_STOPS } from "../view/realism";
import { svgIdPrefix } from "../view/svgIds";
import { GradientStops } from "./GradientStops";

/**
 * The two gradients every ball shares in the realistic look: the sphere shading laid over the
 * ball, and the contact shadow on the cloth. Neither depends on the ball's colour or size, so
 * one pair per `<svg>` serves all of them.
 */
export interface BallGradientIds {
  shade: string;
  shadow: string;
}

/** Provided by `TableView`, which defines the gradients once for the whole drawing. */
export const BallGradientContext = createContext<BallGradientIds | undefined>(undefined);

export function ballGradientIds(prefix: string): BallGradientIds {
  return { shade: `${prefix}-ball-shade`, shadow: `${prefix}-ball-shadow` };
}

/** The `<defs>` for the ball gradients. */
export function BallGradientDefs({ ids }: { ids: BallGradientIds }) {
  return (
    <defs>
      <radialGradient
        id={ids.shade}
        cx={0.5}
        cy={0.5}
        r={0.5}
        fx={BALL_LIGHT.fx}
        fy={BALL_LIGHT.fy}
      >
        <GradientStops stops={BALL_SHADE_STOPS} />
      </radialGradient>
      <radialGradient id={ids.shadow} cx={0.5} cy={0.5} r={0.5}>
        <GradientStops stops={BALL_SHADOW_STOPS} />
      </radialGradient>
    </defs>
  );
}

/**
 * The ball gradient ids to paint with. Inside a `TableView` these are the drawing's shared
 * ones; anywhere else (a palette button's own little `<svg>`) the caller gets ids of its own
 * and the `<defs>` to draw with them. Nothing is defined when `enabled` is false.
 */
export function useBallGradients(enabled: boolean): { ids: BallGradientIds; defs: ReactNode } {
  const shared = useContext(BallGradientContext);
  const own = ballGradientIds(svgIdPrefix(useId()));
  if (shared) return { ids: shared, defs: null };
  return { ids: own, defs: enabled ? <BallGradientDefs ids={own} /> : null };
}
