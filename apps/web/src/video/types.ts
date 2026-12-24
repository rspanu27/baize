import type { SimResult } from "@baize/physics";
import type { BallKind, BallSetSpec, TableSpec } from "@baize/tables";
import type { Camera, TrackedFrame } from "@baize/vision";
import type { DiagramTheme } from "../doc/types";
import type { UnitSystem } from "../units/units";

/**
 * What the video screen passes between its parts (Phase 7): the analysis of a clip (tracking,
 * shots and the physics fit), the overlays chosen, and the timeline of the video to write.
 * Plain data: none of it holds the clip's pixels.
 */

/** What every shot found in the clip has, fitted or not. */
interface ClipShotSpan {
  /** 0 for the first shot in the clip; also its index in `ClipAnalysis.shots`. */
  readonly index: number;
  /** Clip time at which the cue ball starts to move and at which every ball is still again. */
  readonly startS: number;
  readonly endS: number;
  /** True when the clip ends while balls are still moving (`endS` is then the clip's end). */
  readonly cutOff?: boolean;
  readonly cueBallId: string;
  /**
   * The balls at rest before the shot, in table metres: where the tracker had them, made
   * placeable by `sanitizeLayout` (no overlaps, none over a pocket). The fit simulated exactly
   * these, and "Open in editor" puts exactly these on the table.
   */
  readonly balls: readonly {
    readonly id: string;
    readonly kind: BallKind;
    readonly x: number;
    readonly y: number;
  }[];
}

/**
 * A shot found in the clip that the physics fit could not explain (for example the cue ball was
 * not on the table, or no simulated strike came close). It is listed, has no overlays and cannot
 * be opened in the editor.
 */
export interface UnfittedClipShot extends ClipShotSpan {
  readonly fitted: false;
}

/** A shot found in the clip: every span the shot finder reports is kept, fitted or not. */
export type ClipShot = FittedClipShot | UnfittedClipShot;

/** A shot found in the clip and explained by the physics fit. */
export interface FittedClipShot extends ClipShotSpan {
  readonly fitted: true;
  /** Clip time of the strike, from the fit (the simulation's time 0). */
  readonly strikeS: number;
  /** The strike the fit found. */
  readonly shot: {
    readonly aimAngleRad: number;
    readonly speedMps: number;
    readonly tipOffset: { readonly side: number; readonly vertical: number };
  };
  /** The fitted shot simulated with the editor's physics; its time 0 is `strikeS`. */
  readonly result: SimResult;
  /** How well the fit matches the tracked balls: root-mean-square distance, metres. */
  readonly rmsM: number;
}

/** A clip after analysis. */
export interface ClipAnalysis {
  /**
   * Size of the clip's frames as shown; `camera` maps table points into these pixels, on the
   * first frame.
   */
  readonly widthPx: number;
  readonly heightPx: number;
  readonly camera: Camera;
  readonly table: TableSpec;
  readonly ballSet: BallSetSpec;
  readonly durationS: number;
  /**
   * The tracked balls, one entry per decoded frame (clip time order), with where the camera had
   * moved to (`view`, in these pixels) when it was not quite still.
   */
  readonly frames: readonly TrackedFrame[];
  readonly shots: readonly ClipShot[];
  /**
   * What the cue ball was marked as on the first frame, when the clip showed another ball to be
   * the one struck (the two have exchanged names in `frames` and `shots`).
   */
  readonly cueBallWas?: BallKind;
  /** The document's cloth colour when the clip was analysed (the "table" theme's cloth). */
  readonly clothColour?: string;
}

/** The overlays drawn on the video. */
export interface OverlayOptions {
  /** The cue ball's path so far. */
  readonly cueTrail: boolean;
  /** Every moving ball's path so far. */
  readonly allTrails: boolean;
  /** A ghost ball where the cue ball meets the first object ball. */
  readonly ghostBall: boolean;
  /** A top-down table in a corner, in sync with the clip. */
  readonly minimap: boolean;
  /** The cue ball's speed off the tip. */
  readonly speed: boolean;
  /** Slow motion around the first contact, with the paths traced. */
  readonly slowMotion: boolean;
  /** Ball labels on the minimap. */
  readonly labels: boolean;
  /** Colours, as in the editor's Look panel. */
  readonly theme: DiagramTheme;
  readonly units: UnitSystem;
}

export const DEFAULT_OVERLAYS: OverlayOptions = {
  cueTrail: true,
  allTrails: false,
  ghostBall: true,
  minimap: true,
  speed: true,
  slowMotion: true,
  labels: false,
  theme: "table",
  units: "metric",
};

/** One frame of the video to write: when it is shown, and which moment of the clip it shows. */
export interface TimelineFrame {
  readonly outTimeS: number;
  readonly clipTimeS: number;
  /** Shown slowed down (part of a slow-motion stretch). */
  readonly slow: boolean;
}
