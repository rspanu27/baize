import type { BallInput, PocketId, ShotInput, SimResult, Vec2 } from "@baize/physics";
import type { BallKind, ClothSpec, TableSpec } from "@baize/tables";

/** A ball as the planner sees it: the physics input plus what it is. */
export interface PlanBall extends BallInput {
  readonly kind: BallKind;
  /**
   * How sure the photo import is of the ball (0 to 1; absent: certain). When two balls have to be
   * moved apart the less certain one gives way, as in the editor.
   */
  readonly confidence?: number;
}

/** How a shot is played: what the planner chooses. The struck ball is always the cue ball. */
export interface ShotParams {
  readonly aimAngleRad: number;
  readonly speedMps: number;
  readonly tipOffset: { readonly side: number; readonly vertical: number };
  /** How far the cue is raised, radians: only in shots set up by hand, planned ones are level. */
  readonly elevationRad?: number;
}

/**
 * Runs one shot. Built by the caller, with the same physics the editor draws with (models,
 * squirt, nap, debug-panel numbers), so that a planned shot is exactly what the editor shows
 * when it is used. Must be deterministic.
 */
export type ShotRunner = (
  balls: readonly BallInput[],
  shot: Pick<ShotInput, "ballId" | "aimAngleRad" | "speedMps" | "tipOffset" | "elevationRad">,
) => SimResult;

/** Which ball a player is on, per game. Not stored in the document. */
export type GameState =
  | {
      readonly game: "snooker";
      /** `red`: a red is on; `colour`: any colour after a red; `colours`: the colours in order. */
      readonly phase: "red" | "colour" | "colours";
    }
  | { readonly game: "nine-ball" }
  | {
      readonly game: "eight-ball";
      /** The player's group. Solids and stripes for pool, reds and yellows for blackball. */
      readonly group: "solids" | "stripes" | "reds" | "yellows";
    }
  | { readonly game: "straight" };

/**
 * How well the player hits the ball: the spread of their errors, used to turn a shot's margins
 * into a chance. Estimates, see `levels.ts`.
 */
export interface PlayerLevel {
  readonly id: string;
  readonly name: string;
  /** Standard deviation of the cue ball's starting direction, radians. */
  readonly aimErrorRad: number;
  /** Standard deviation of the cue ball's speed, as a share of the intended speed. */
  readonly speedError: number;
  /** Standard deviation of how high the tip strikes, as a share of the ball's radius. */
  readonly tipError: number;
}

/**
 * Where the rules let a player put the cue ball that is in hand: anywhere (after most fouls in
 * pool), behind the baulk line or head string (blackball, and pool where so agreed), or in the D
 * (snooker).
 */
export type CueArea = "anywhere" | "behind-line" | "d";

/** Everything one planning run needs. */
export interface PlanInput {
  readonly table: TableSpec;
  readonly balls: readonly PlanBall[];
  readonly cueBallId: string;
  readonly state: GameState;
  readonly level: PlayerLevel;
  /** The cloth's friction, used only to choose sensible speeds to try. */
  readonly cloth: Pick<ClothSpec, "slidingFriction" | "rollingResistance">;
  readonly run: ShotRunner;
  /**
   * Set when the cue ball is in hand before the first shot: the route then starts from the best
   * place found in this area (`PlannedShot.cueStart`), not from where the cue ball lies. A shot
   * that is rated (`rateShot`) is played from where it lies, by the rules of this area.
   */
  readonly inHand?: CueArea;
}

/**
 * How a pot that is not direct is played: the cue ball off one or two cushions first (`kick`), the
 * potted ball off one or two cushions (`bank`), the cue ball onto `firstBallId`, which pots the
 * other ball, itself or through `secondBallId` (`combination`; a plant in snooker), or the cue
 * ball off `firstBallId` onto the ball it pots (`carom`; a cannon in snooker).
 */
export type PotVia =
  | { readonly kind: "kick"; readonly cushions: 1 | 2 }
  | { readonly kind: "bank"; readonly cushions: 1 | 2 }
  | {
      readonly kind: "combination";
      readonly firstBallId: string;
      readonly secondBallId?: string;
    }
  | { readonly kind: "carom"; readonly firstBallId: string };

/** One shot of a route. */
export interface PlannedShot {
  readonly kind: "pot" | "safety";
  /** The ball to pot (safeties: the ball aimed at). */
  readonly targetId: string;
  /** Pots only: how the ball is potted when it is not a direct pot. Absent for a direct pot. */
  readonly via?: PotVia;
  /** The pocket aimed at (pots only). */
  readonly pocketId?: PocketId;
  readonly shot: ShotParams;
  /** With the cue ball in hand, where it is put before this shot (first shots only). */
  readonly cueStart?: Vec2;
  /** Chance the shot does what it is meant to (pot: the ball drops and no foul). */
  readonly chance: number;
  /** What the shot is worth if it succeeds: points (snooker) or balls (pool). */
  readonly value: number;
  /** The shot played exactly as planned. */
  readonly result: SimResult;
  /** Where the cue ball stops. */
  readonly cueStop: Vec2;
  /** Safeties only: expected value of the opponent's best pot afterwards. */
  readonly leaves?: number;
}

export interface Route {
  readonly steps: readonly PlannedShot[];
  /** Expected value of the route: chances compounded along it, times the values. */
  readonly expectedValue: number;
}

/** Reported while a search runs and when it ends. */
export interface PlanProgress {
  /** Shots deep the search has finished. */
  readonly depth: number;
  /** Runner calls used so far. */
  readonly runnerCalls: number;
  readonly best?: Route;
  /**
   * Safety shots, least left for the opponent first: given when no route was found or its
   * first pot is less likely than the search's `safetyBelow` (only on the last report).
   */
  readonly safeties?: readonly PlannedShot[];
  readonly done: boolean;
}
