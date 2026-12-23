import type { ShotParams } from "@baize/planner";
import { MAX_TIP, SPEED_MAX, describeTip, powerWord, spinWords } from "../shot/shotModel";
import { formatSpeed } from "../units/units";
import type { UnitSystem } from "../units/units";
import "./StrikeView.css";

/** Radius of the drawn ball, and of its box, in svg units. */
const FACE_R = 20;
const BOX = 44;

/**
 * How to hit a planned shot: where the tip goes on the cue ball, as the player sees it from behind,
 * with the power and the spin in words.
 */
export function StrikeView({
  shot,
  units,
}: {
  shot: Pick<ShotParams, "speedMps" | "tipOffset">;
  units: UnitSystem;
}) {
  const { side, vertical } = shot.tipOffset;
  const spin = spinWords(side, vertical);
  const share = Math.min(1, shot.speedMps / SPEED_MAX);
  return (
    <div className="strike">
      <svg viewBox={`0 0 ${String(BOX)} ${String(BOX)}`} className="strike-face" aria-hidden="true">
        <g transform={`translate(${String(BOX / 2)} ${String(BOX / 2)})`}>
          <circle r={FACE_R} className="strike-ball" />
          <circle r={FACE_R * MAX_TIP} className="strike-limit" />
          <path
            d={`M0 ${String(-FACE_R)}V${String(FACE_R)}M${String(-FACE_R)} 0H${String(FACE_R)}`}
            className="strike-cross"
          />
          <circle cx={side * FACE_R} cy={-vertical * FACE_R} r={3.4} className="strike-tip" />
        </g>
      </svg>
      <dl className="strike-words">
        <div>
          <dt>Power</dt>
          <dd>
            {powerWord(shot.speedMps)}{" "}
            <span className="mono">({formatSpeed(shot.speedMps, units)})</span>
            <span className="strike-meter" aria-hidden="true">
              <span style={{ width: `${(share * 100).toFixed(0)}%` }} />
            </span>
          </dd>
        </div>
        <div>
          <dt>Spin</dt>
          <dd>
            {spin}
            <span className="sr-only">. Tip: {describeTip(side, vertical)}</span>
          </dd>
        </div>
      </dl>
    </div>
  );
}
