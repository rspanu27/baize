import { shade } from "./shade";

/**
 * Colour stops for the realistic ("table" theme) drawing: a table seen from above under its
 * lamp. Every value here is a look, not a measurement. Stops are derived from the document's
 * colours with `shade()`, so any cloth, including a custom one, is lit the same way.
 */

export interface Stop {
  /** 0..1 along the gradient. */
  offset: number;
  colour: string;
  /** Absent: opaque. */
  opacity?: number;
}

/** How much lighter the cloth is under the lamp, at the centre of the bed. */
export const CLOTH_LAMP_LIGHTEN = 0.06;
/** How much darker the cloth is in the corners, away from the lamp. */
export const CLOTH_CORNER_DARKEN = 0.1;
/**
 * Radius of the lamp gradient as a fraction of the bed's box. A corner of the box is at
 * √2 / 2 ≈ 0.707 from the centre, so the full darkening lands right in the corners and the
 * middle of each cushion gets a little over half of it.
 */
export const CLOTH_LAMP_RADIUS = 0.71;

/** The cloth: lighter in the middle, the document's colour a little out, darker at the corners. */
export function clothLampStops(cloth: string): Stop[] {
  return [
    { offset: 0, colour: shade(cloth, CLOTH_LAMP_LIGHTEN) },
    { offset: 0.45, colour: shade(cloth, CLOTH_LAMP_LIGHTEN * 0.35) },
    { offset: 0.75, colour: shade(cloth, -CLOTH_CORNER_DARKEN * 0.45) },
    { offset: 1, colour: shade(cloth, -CLOTH_CORNER_DARKEN) },
  ];
}

/** A cushion, from its nose (offset 0, catching the lamp) to its back against the rail. */
export function cushionStops(cloth: string): Stop[] {
  return [
    { offset: 0, colour: shade(cloth, -0.05) },
    { offset: 0.3, colour: shade(cloth, -0.13) },
    { offset: 0.8, colour: shade(cloth, -0.27) },
    { offset: 1, colour: shade(cloth, -0.4) },
  ];
}

/** The thin lit line along a cushion's nose. */
export function cushionNoseColour(cloth: string): string {
  return shade(cloth, 0.22);
}

/**
 * The wooden rail across its width, from the outer edge (offset 0) to the rubber: lit along
 * its rounded outer edge, darker toward the cushion, with a few faint bands of straight grain
 * running along the rail.
 */
export function railStops(rail: string): Stop[] {
  return [
    { offset: 0, colour: shade(rail, 0.24) },
    { offset: 0.07, colour: shade(rail, 0.14) },
    { offset: 0.16, colour: shade(rail, 0.05) },
    { offset: 0.22, colour: shade(rail, 0.09) },
    { offset: 0.34, colour: shade(rail, 0.01) },
    { offset: 0.41, colour: shade(rail, 0.05) },
    { offset: 0.55, colour: rail },
    { offset: 0.62, colour: shade(rail, 0.03) },
    { offset: 0.74, colour: shade(rail, -0.12) },
    { offset: 0.9, colour: shade(rail, -0.3) },
    { offset: 1, colour: shade(rail, -0.5) },
  ];
}

/** The lighter bevel line on the rail's outer edge. */
export function railBevelColour(rail: string): string {
  return shade(rail, 0.42);
}

/** A pocket: its liner at the edge, falling away into black. */
export function pocketStops(pocket: string): Stop[] {
  return [
    { offset: 0, colour: "#000000" },
    { offset: 0.66, colour: "#000000" },
    { offset: 0.84, colour: shade(pocket, 0.05) },
    { offset: 1, colour: shade(pocket, 0.17) },
  ];
}

/** The pocket's dark rim ring, as a colour and a fraction of the pocket radius. */
export const POCKET_RIM_COLOUR = "#000000";
export const POCKET_RIM_OPACITY = 0.85;
export const POCKET_RIM_WIDTH = 0.045;

/** A sight inlay: pearl, lit from the top left. */
export function sightStops(sight: string): Stop[] {
  return [
    { offset: 0, colour: shade(sight, 0.75) },
    { offset: 0.55, colour: sight },
    { offset: 1, colour: shade(sight, -0.28) },
  ];
}

/** Where a sphere's highlight sits in its box (the lamp is above and a little to the top left). */
export const BALL_LIGHT = { fx: 0.36, fy: 0.31 } as const;

/**
 * Sphere shading laid over any ball colour: white near the highlight, clear in the middle,
 * darker toward the rim. One gradient serves every ball, whatever its colour or size.
 */
export const BALL_SHADE_STOPS: readonly Stop[] = [
  { offset: 0, colour: "#ffffff", opacity: 0.8 },
  { offset: 0.1, colour: "#ffffff", opacity: 0.42 },
  { offset: 0.32, colour: "#ffffff", opacity: 0 },
  { offset: 0.66, colour: "#000000", opacity: 0.06 },
  { offset: 0.88, colour: "#000000", opacity: 0.26 },
  { offset: 1, colour: "#000000", opacity: 0.48 },
];

/** The soft shadow a ball leaves on the cloth: dark under it, gone at its edge. */
export const BALL_SHADOW_STOPS: readonly Stop[] = [
  { offset: 0, colour: "#000000", opacity: 0.55 },
  { offset: 0.6, colour: "#000000", opacity: 0.32 },
  { offset: 1, colour: "#000000", opacity: 0 },
];

/** The contact shadow's ellipse, in ball radii: offset down and right, a little larger. */
export const BALL_SHADOW = { dx: 0.22, dy: 0.3, rx: 1.18, ry: 1.1 } as const;
