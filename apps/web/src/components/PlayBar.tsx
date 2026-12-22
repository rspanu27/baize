import { CornerDownRight, Pause, Play, Plus, Repeat, Square } from "lucide-react";
import { PLAYBACK_RATES } from "../sim/usePlayback";
import type { Playback } from "../sim/usePlayback";
import { Segmented } from "./ui/Segmented";
import type { SegmentedOption } from "./ui/Segmented";
import { ICON, sliderFill } from "./ui/icons";
import "./PlayBar.css";

/** The Play button, when there is a shot to play. */
export const PLAY_BUTTON_ID = "play-shot";

export interface PlayBarProps {
  hasCueBall: boolean;
  hasShot: boolean;
  /** Length of the simulated shot in seconds; undefined when it could not be simulated. */
  durationS: number | undefined;
  playback: Playback;
  onAddShot: () => void;
  /** Keeps the result of the shot as the new layout. */
  onContinue: () => void;
}

export function rateLabel(rate: number): string {
  if (rate === 1) return "Full speed";
  if (rate === 0.5) return "Half speed";
  if (rate === 0.25) return "Quarter speed";
  return "Tenth speed";
}

/** "1×", "0.5×": the short form a speed segment shows. */
export function rateShort(rate: number): string {
  return `${String(rate)}×`;
}

const RATE_OPTIONS: readonly SegmentedOption<number>[] = PLAYBACK_RATES.map((rate) => ({
  value: rate,
  label: rateShort(rate),
  name: rateLabel(rate),
  title: rateLabel(rate),
}));

/** Playing the shot: in the top bar, always in view. */
export function PlayBar({
  hasCueBall,
  hasShot,
  durationS,
  playback,
  onAddShot,
  onContinue,
}: PlayBarProps) {
  if (!hasCueBall) {
    return (
      <div className="play-bar">
        <p className="play-hint">Add a cue ball, then a shot, to play it.</p>
      </div>
    );
  }
  if (!hasShot) {
    return (
      <div className="play-bar">
        <button type="button" onClick={onAddShot}>
          <Plus {...ICON} />
          Add a shot
        </button>
        <p className="play-hint">Then drag on the table to aim and press Play.</p>
      </div>
    );
  }
  if (durationS === undefined) {
    return (
      <div className="play-bar">
        <p className="play-hint">This shot cannot be played yet; see the note in the panel.</p>
      </div>
    );
  }

  const showing = playback.t !== undefined;
  // With repeat on, the clock runs a little past the end while the result is held.
  const t = Math.min(playback.t ?? 0, durationS);
  const playLabel =
    showing && t < durationS && t > 0 ? "Resume" : showing ? "Play again" : "Play shot";
  return (
    <div className="play-bar" role="group" aria-label="Playback">
      {playback.running ? (
        <button
          type="button"
          className="play-main"
          onClick={playback.pause}
          title="Space bar"
          aria-keyshortcuts="Space"
        >
          <Pause {...ICON} />
          Pause
        </button>
      ) : (
        <button
          type="button"
          id={PLAY_BUTTON_ID}
          className="play-main"
          onClick={playback.play}
          title="Space bar"
          aria-keyshortcuts="Space"
        >
          <Play {...ICON} />
          {playLabel}
        </button>
      )}
      <div className="play-track">
        <input
          className="play-scrub"
          type="range"
          min={0}
          max={durationS}
          step={0.01}
          value={t}
          style={sliderFill(t, 0, durationS)}
          aria-label="Time in the shot"
          onChange={(e) => {
            playback.seek(Number(e.target.value));
          }}
        />
        <span className="play-time mono">
          {t.toFixed(1)} / {durationS.toFixed(1)} s
        </span>
      </div>
      <div className="play-options">
        <Segmented
          className="play-rate"
          label="Playback speed"
          options={RATE_OPTIONS}
          value={playback.rate}
          onChange={playback.setRate}
        />
        <button
          type="button"
          className="btn-ghost btn-icon"
          aria-label="Repeat"
          title="Repeat"
          aria-pressed={playback.repeat}
          onClick={() => {
            playback.setRepeat(!playback.repeat);
          }}
        >
          <Repeat {...ICON} />
        </button>
        {showing ? (
          <button
            type="button"
            className="btn-ghost btn-icon"
            aria-label="Back to setup"
            title="Back to setup"
            onClick={playback.stop}
          >
            <Square {...ICON} />
          </button>
        ) : null}
        <button
          type="button"
          className="btn-ghost play-continue"
          onClick={onContinue}
          aria-label="Continue from result"
          title="Leave the balls where this shot puts them, ready for the next shot. Undo brings the old layout back."
        >
          <CornerDownRight {...ICON} />
          <span className="play-continue-text">
            Continue<span className="play-continue-more"> from result</span>
          </span>
        </button>
      </div>
    </div>
  );
}
