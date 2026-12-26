/**
 * @baize/vision: one photo of a table to a layout of balls, in the browser only.
 */
export type * from "./types";
export {
  homographyFromCorners,
  imageToTable,
  invertHomography,
  tableToImage,
} from "./geometry/homography";
export { importPhoto, importPhotoWithDetector } from "./importPhoto";
export { describeSummary, quantile, scorePhoto, summarise } from "./evaluate";
export type { PhotoScore, PlacedBall, SetSummary } from "./evaluate";
export { ballInPhoto, findBalls, placeAndNameBalls, placeDetectedBalls } from "./balls/findBalls";
export {
  DETECTOR_INPUT_SIDE,
  DETECTOR_MIN_SCORE,
  DETECTOR_NMS_IOU,
  cropAround,
  decodeDetections,
  detectorInput,
  roundHalfEven,
  tableCrop,
  trainingShrink,
} from "./balls/detector";
export {
  NAMER_KINDS,
  NAMER_SIDE,
  cheapestChoice,
  namerInput,
  namerKnows,
  namesFrom,
} from "./balls/namer";
export type { BallNamer, BallView, NamedBall, NamerInput } from "./balls/namer";
export type { BallDetector, DetectedBall, DetectorInput, PixelBox } from "./balls/detector";
export type { FoundBall } from "./balls/findBalls";
export { CORNER_OUTSIDE_SHARE, findTable } from "./table/findTable";
export type { FoundTable } from "./table/findTable";
export type { ClothModel } from "./table/clothModel";
export {
  ASSUMED_FOCAL_PER_LONG_SIDE,
  apparentRadiusPx,
  cameraFromCorners,
  cameraFromHomography,
  imageToTableAtHeight,
  projectPoint,
} from "./geometry/camera";
export { DEFAULT_TRACK_OPTIONS, createTracker } from "./video/track";
export type {
  TrackOptions,
  TrackStart,
  TrackState,
  TrackedBall,
  TrackedFrame,
  Tracker,
} from "./video/track";
export { cueBallOf, findShots } from "./video/shotTiming";
export type { ShotSpan } from "./video/shotTiming";
export { fitShot } from "./video/fit";
export type { FitInput, FitResult, FitRunner } from "./video/fit";
