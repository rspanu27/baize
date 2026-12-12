/**
 * Shared data types for tables, balls, cloth and layouts.
 *
 * Units are SI: metres, kilograms, radians. Coordinates: origin at the baulk/head-end left
 * corner of the playing area (the cushion-nose rectangle), x across the width (0..widthM),
 * y along the length (0..lengthM) towards the top/foot end.
 */

/** Drives markings, spots and the default ball set. Chinese 8-ball uses 'pool'. */
export type GameType = "snooker" | "pool" | "blackball";

/**
 * One pocket type (corner or middle).
 *
 * Definitions. The "pocket origin" is the rectangle corner where the two nose lines meet (corner
 * pocket) or the point on the long nose line at half the length (middle pocket). The "pocket
 * axis" is the unit vector from the origin out of the table: along the outward diagonal for a
 * corner, square to the rail for a middle pocket.
 *
 * Each straight nose stops at a "jaw point". The jaw then turns away from the table on a knuckle
 * arc of radius `jawRadiusM` (0 = sharp point) through the angle pi - `facingAngleRad`, and
 * continues as a straight facing. `facingAngleRad` is the angle between the rail nose line and
 * the facing, measured inside the cushion: pi/2 means the facing is square to the rail.
 *
 * `mouthM` is the width of the opening where the two facings BEGIN (the ends of the knuckle
 * arcs), measured across the pocket axis. It is not the distance between the jaw points: the two
 * agree to a fraction of a millimetre for a tiny radius, but with a large radius the jaw points
 * are further apart than `mouthM`.
 *
 * A ball is potted when its centre enters the drop circle, which models the slate cut. The
 * circle has radius `dropRadiusM` and its centre lies on the pocket axis, `dropSetbackM` outward
 * from the pocket origin (0 puts the centre on the origin itself).
 */
export interface PocketSpec {
  mouthM: number;
  jawRadiusM: number;
  facingAngleRad: number;
  dropRadiusM: number;
  dropSetbackM: number;
}

export interface CushionSpec {
  /** Height of the cushion nose above the bed. */
  noseHeightM: number;
  /** Normal restitution of the cushion (0..1). */
  restitution: number;
  /** Ball-cushion sliding friction coefficient. */
  friction: number;
}

export interface TableSpec {
  /** Preset id with revision, e.g. 'snooker-12@1', or 'custom'. Immutable once public. */
  id: string;
  name: string;
  game: GameType;
  /** Cushion nose to cushion nose. */
  playingArea: { lengthM: number; widthM: number };
  pockets: { corner: PocketSpec; middle: PocketSpec };
  cushion: CushionSpec;
  defaultBallSetId: string;
}

export type JawStyle = "angled" | "rounded";

/** What a user enters for a custom table. Everything else is derived. */
export interface CustomTableFields {
  game: GameType;
  lengthM: number;
  widthM: number;
  cornerMouthM: number;
  middleMouthM: number;
  /** Advanced. Default: 'angled' for pool, 'rounded' for snooker and blackball. */
  jawStyle?: JawStyle;
}

export type PoolNumber =
  "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "10" | "11" | "12" | "13" | "14" | "15";

/**
 * Ball identity. Snooker uses cue, red and the six colours; pool uses cue and 1-15;
 * blackball uses cue, red, yellow and black.
 */
export type BallKind =
  "cue" | "red" | "yellow" | "green" | "brown" | "blue" | "pink" | "black" | PoolNumber;

export interface BallSize {
  diameterM: number;
  massKg: number;
}

/**
 * How the object balls of a pool-type set (pool or blackball) are marked: seven reds, seven
 * yellows and the black, or the numbered balls 1 to 15 (solids 1 to 7, the 8, stripes 9 to 15).
 * Snooker sets have no style.
 */
export type BallStyle = "reds-yellows" | "spots-stripes";

export interface BallSetSpec {
  id: string;
  name: string;
  game: GameType;
  /** Pool-type sets only: how the object balls are marked. Must agree with `kinds`. */
  style?: BallStyle;
  /** Kinds that exist in this set, with how many of each. */
  kinds: { kind: BallKind; count: number }[];
  object: BallSize;
  /** Present only when the cue ball differs from the object balls. */
  cue?: BallSize;
  /** Ball-ball normal restitution (0..1). */
  restitution: number;
}

export type ClothSpeed = "slow" | "medium" | "fast";

export interface NapSpec {
  /** Direction the nap runs, counter-clockwise from +x. pi/2 = baulk to top. */
  directionRad: number;
  /** 0 = none, 1 = heavy. `napDrift` turns it into the coefficient the physics uses. */
  strength: number;
}

export interface ClothSpec {
  /** Hex colour, visual only. */
  colour: string;
  speedPreset: ClothSpeed | "custom";
  slidingFriction: number;
  rollingResistance: number;
  spinningFriction: number;
  nap?: NapSpec;
}

/** A set of balls on a table: the exchange type for racks, templates, URLs and photo import. */
export interface Layout {
  balls: LayoutBall[];
}

export interface LayoutBall {
  kind: BallKind;
  x: number;
  y: number;
  /** 0..1, set by automatic sources such as photo import. Absent = certain. */
  confidence?: number;
}

export type RackKind =
  "snooker-15" | "snooker-10" | "snooker-6" | "pool-8ball" | "pool-9ball" | "pool-15" | "blackball";

/** A built-in practice drill: a layout of balls only, no shot. Task 4.3. */
export interface DrillTemplate {
  /** Stable id, e.g. "snooker-line-up". Never changes once published. */
  id: string;
  name: string;
  game: GameType;
  /** One or two plain sentences: what to do. Shown to the user. */
  description: string;
}

export interface Spot {
  /** Stable name, e.g. 'black', 'pink', 'blue', 'brown', 'green', 'yellow', 'foot', 'head'. */
  name: string;
  x: number;
  y: number;
}

export type Marking =
  | { kind: "line"; name: string; from: { x: number; y: number }; to: { x: number; y: number } }
  | {
      kind: "arc";
      name: string;
      centre: { x: number; y: number };
      radiusM: number;
      /** Counter-clockwise from +x, start to end. */
      startRad: number;
      endRad: number;
    }
  | { kind: "spot"; name: string; at: { x: number; y: number } }
  /** Rail sight (diamond) on pool tables; drawn on the rail, outside the playing area. */
  | { kind: "sight"; name: string; at: { x: number; y: number } };

export type IssueSeverity = "error" | "warning";

export interface ValidationIssue {
  /** Field of CustomTableFields the issue is about, or 'ballDiameterM'. */
  field: keyof CustomTableFields | "ballDiameterM";
  severity: IssueSeverity;
  /** Stable machine-readable code, e.g. 'pocket-narrower-than-ball'. */
  code: string;
  /** Plain-words explanation for the UI, in metric; no jargon. */
  message: string;
}

/** Result of sanitising a layout: the cleaned layout plus what was changed. */
export interface SanitizeResult {
  layout: Layout;
  /** Indices (into the input) of balls that were moved. */
  moved: number[];
  /** Indices (into the input) of balls that were dropped. */
  removed: number[];
}
