/** Kept until the web placeholder page is replaced. */
export const TABLES_PLACEHOLDER = "baize-tables";

export type * from "./types";
export { PRESET_BALL_DIAMETER_M, TABLE_PRESETS, getTablePreset } from "./presets/tables";
export { BALL_SETS, getBallSet } from "./presets/balls";
export {
  BALL_STYLES,
  ballStyleKinds,
  defaultBallStyle,
  restyleBalls,
  withBallStyle,
} from "./ballStyle";
export { CUE_BALL_COLOUR, UNKNOWN_BALL_COLOUR, ballAppearance } from "./presets/ballColours";
export type { BallAppearance } from "./presets/ballColours";
export {
  BALL_BALL_FRICTION,
  BALL_TO_CUE_END_MASS_RATIO,
  CUE_SHAFT_RADIUS_M,
  cueEndMassKg,
} from "./presets/contact";
export {
  CLOTH_COLOURS,
  CLOTH_SPEEDS,
  NAP_FULL_DRIFT_RATIO,
  makeCloth,
  napDrift,
} from "./presets/cloth";
export type { ClothColour, ClothCoefficients } from "./presets/cloth";
export {
  CUSHION_TOP_DEPTH_M,
  RAIL_TOP_WIDTH_M,
  TABLE_DEFAULTS,
  pocketCutBackM,
  pocketDropCircles,
  resolveCustomTable,
  validateTable,
} from "./validate";
export type { DropCircle } from "./validate";
export { POOL_SIGHT_SETBACK_M, markingsFor, spotsFor } from "./markings";
export { rackFits, rackLayout, racksFor } from "./racks";
export { DRILL_TEMPLATES, drillFits, drillLayout, drillsFor } from "./drills";
export { TOUCH_TOLERANCE_M, ballSizeOf, noseContactDistanceM, sanitizeLayout } from "./layout";
export { CLUSTER_GAP_M, ON_SPOT_M, carryLayout } from "./carry";
export type { TableWithBalls } from "./carry";
