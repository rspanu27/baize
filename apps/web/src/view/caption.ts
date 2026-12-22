import type { Box } from "./transform";

/**
 * Where and how big the caption is drawn. Everything is a fraction of the drawn width of the
 * table (rails included), so the caption scales with any table, unit and orientation.
 */

/** Height of the caption band under the table. */
export const BAND_FRACTION = 0.07;
/** Preferred and smallest font size. */
export const FONT_FRACTION = 0.032;
export const MIN_FONT_FRACTION = 0.02;
/** Text may use this much of the width. */
export const TEXT_WIDTH_FRACTION = 0.94;
/** Typical width of a character as a fraction of the font size (a deliberately honest guess). */
export const CHAR_WIDTH_EM = 0.52;
/** Font size, in the units the text is drawn in before it is scaled down to size. */
export const CAPTION_UNITS = 16;

/** Lines a caption may take under an upright table, where a line holds few characters. */
export const UPRIGHT_LINES = 3;
/** From one line to the next, as a multiple of the font size. */
export const LINE_HEIGHT = 1.35;

export interface CaptionLayout {
  /** The whole band, from the bottom of the table drawing to the new bottom edge. */
  band: Box;
  /** The text as drawn, line by line: one line, or up to three under an upright table. */
  lines: string[];
  /** Middle of the line. */
  x: number;
  /** Where the baseline middle of the first line sits. */
  y: number;
  /** Font size in metres of the drawing. */
  fontSize: number;
  /** Scale that turns the `CAPTION_UNITS` font size into `fontSize`. */
  scale: number;
  /**
   * When even the smallest font would overflow, the length (in the scaled units of the text)
   * the browser must squeeze a too long line into.
   */
  textLength?: number;
}

const lengthOf = (text: string): number => [...text].length;

/** Words put on lines of at most `perLine` characters; a longer word has a line of its own. */
function wrap(text: string, perLine: number): string[] {
  const lines: string[] = [];
  for (const word of text.split(/\s+/).filter((w) => w !== "")) {
    const last = lines[lines.length - 1];
    if (last !== undefined && lengthOf(last) + 1 + lengthOf(word) <= perLine) {
      lines[lines.length - 1] = `${last} ${word}`;
    } else {
      lines.push(word);
    }
  }
  return lines.length > 0 ? lines : [text];
}

/** The caption's lines: one, or as few as hold it in the preferred size under an upright table. */
function captionLines(caption: string, box: Box): string[] {
  const total = lengthOf(caption);
  let perLine = Math.floor(TEXT_WIDTH_FRACTION / (CHAR_WIDTH_EM * FONT_FRACTION));
  if (box.height <= box.width || total <= perLine) return [caption];
  let lines = wrap(caption, perLine);
  // Too many lines: longer ones, in a smaller font.
  while (lines.length > UPRIGHT_LINES && perLine < total) lines = wrap(caption, ++perLine);
  return lines;
}

function bandHeight(lines: number, box: Box): number {
  return box.width * (BAND_FRACTION + (lines - 1) * LINE_HEIGHT * FONT_FRACTION);
}

/** Layout of a caption in a band added below `box`. */
export function captionLayout(caption: string, box: Box): CaptionLayout {
  const lines = captionLines(caption, box);
  const height = bandHeight(lines.length, box);
  const available = box.width * TEXT_WIDTH_FRACTION;
  const chars = Math.max(...lines.map(lengthOf));
  const natural = (size: number): number => chars * CHAR_WIDTH_EM * size;
  const preferred = box.width * FONT_FRACTION;
  const smallest = box.width * MIN_FONT_FRACTION;

  let fontSize = preferred;
  if (natural(preferred) > available) {
    fontSize = Math.max(smallest, available / (chars * CHAR_WIDTH_EM));
  }
  const scale = fontSize / CAPTION_UNITS;
  const overflows = natural(fontSize) > available * 1.0001;
  return {
    band: { x: box.x, y: box.y + box.height, width: box.width, height },
    lines,
    x: box.x + box.width / 2,
    y: box.y + box.height + height / 2 - ((lines.length - 1) / 2) * LINE_HEIGHT * fontSize,
    fontSize,
    scale,
    ...(overflows ? { textLength: available / scale } : {}),
  };
}

/** The viewBox with room for the caption band added below. */
export function withCaptionBand(box: Box, caption: string | undefined): Box {
  if (caption === undefined) return box;
  return { ...box, height: box.height + bandHeight(captionLines(caption, box).length, box) };
}
