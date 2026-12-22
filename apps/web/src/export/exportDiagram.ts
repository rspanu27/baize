/**
 * Exporting the diagram as an SVG or PNG file. Everything happens in the browser: the table
 * that is on screen is copied, made self-contained, and handed to the browser as a download.
 */

import { CHAR_WIDTH_EM } from "../view/caption";
import { THEMES } from "../view/theme";
import type { ThemeColours } from "../view/theme";

/** The colours of the theme the live drawing says it uses ("table" when it says nothing). */
function themeNamed(name: string | undefined): ThemeColours {
  return name !== undefined && Object.hasOwn(THEMES, name)
    ? THEMES[name as keyof typeof THEMES]
    : THEMES.table;
}

/** Width of an exported PNG, in pixels, along the long side of the table. */
export const PNG_LONG_SIDE_PX = 2000;

/** Printed on every export, so a diagram is not mistaken for more than the model gives. */
export const EXPORT_NOTE = "Baize, physics v2: throw, squirt and nap modelled; no swerve";
/** Added to the note when the debug panel's numbers were changed for the picture. */
export const EXPORT_TUNED_NOTE = "; non-standard physics numbers";

/** Parts of the editor that are controls, not part of the diagram. */
const CONTROL_SELECTOR =
  ".aim-handle, .aim-surface, .measure-surface, .ball-focus, .ball-selection, .measure-draft";

/** Style properties copied from the page's style sheets onto each exported element. */
const COPIED_STYLES = [
  "fill",
  "fill-opacity",
  "stroke",
  "stroke-opacity",
  "stroke-width",
  "stroke-dasharray",
  "stroke-linecap",
  "stroke-linejoin",
  "opacity",
  "font-family",
  "font-weight",
  "paint-order",
] as const;

/**
 * A paint value with every `url(...)` turned into a bare fragment, `url(#id)`. Some browsers
 * give a gradient reference read from the page as an absolute address (the page's own, plus
 * `#id`), which in a saved file would point at the web page instead of the file's own
 * gradient.
 */
export function localPaint(value: string): string {
  return value.replace(/url\(\s*(["']?)[^"')#]*(#[^"')]+)\1\s*\)/g, "url($2)");
}

/** FNV-1a (32 bit) of a string's UTF-16 code units, in base 36. */
export function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

/**
 * Serialised SVG markup with every id, and every reference to one (`url(#id)` in an attribute
 * or a style, `href="#id"`), given a prefix that comes from the markup itself. The editor's
 * gradient ids are the same in every export, so without it two exports placed in one HTML page
 * would paint with each other's gradients; with it, different pictures have different ids and
 * the same picture always gets the same ones (no randomness, so an export is reproducible).
 *
 * Only the inside of tags is changed: text (a caption) is left as it is. Serialised attribute
 * values cannot contain `<` or `>`, so a tag always ends at the first `>`.
 */
export function scopeIds(markup: string): string {
  const prefix = `b${fnv1a(markup)}-`;
  return markup.replace(/<[^>]+>/g, (tag) =>
    tag
      .replace(/(\s)id="/g, `$1id="${prefix}`)
      .replace(/(\s(?:xlink:)?href)="#/g, `$1="#${prefix}`)
      .replace(/url\((\s*)(&quot;|"|')?#/g, `url($1$2#${prefix}`),
  );
}

export interface PixelSize {
  width: number;
  height: number;
}

/** Pixel size of an export of a drawing `width` by `height` (any unit), long side given. */
export function pixelSize(width: number, height: number, longSidePx: number): PixelSize {
  if (!(width > 0) || !(height > 0)) return { width: longSidePx, height: longSidePx };
  const k = longSidePx / Math.max(width, height);
  return { width: Math.round(width * k), height: Math.round(height * k) };
}

/** A file name such as "baize-pool-9-ft-2026-11-13.svg": lower case, no odd characters. */
export function exportFileName(tableName: string, date: string, extension: string): string {
  const slug = tableName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `baize-${slug || "diagram"}-${date}.${extension}`;
}

/** The note's font size, in the units it is drawn in before it is scaled. */
const NOTE_UNITS = 11;
/** Room kept beside the note on each side, metres. */
const NOTE_MARGIN_M = 0.03;

/** Scale of the note: in proportion to the drawing, smaller where it would not fit across. */
export function noteScale(text: string, box: { width: number; height: number }): number {
  const natural = text.length * CHAR_WIDTH_EM * NOTE_UNITS;
  return Math.min(
    Math.max(box.width, box.height) / 1400,
    Math.max(0, box.width - 2 * NOTE_MARGIN_M) / natural,
  );
}

/**
 * A self-contained copy of the table drawing as SVG text: controls removed, styles from the
 * page written onto the elements, a pixel size set, and the physics note added. The drawing's
 * gradients (the realistic look) are in its own `<defs>`, so they travel with the copy, under
 * ids of their own (`scopeIds`).
 */
export function svgText(svg: SVGSVGElement, longSidePx = PNG_LONG_SIDE_PX, tuned = false): string {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  // Styles are read from the live elements, which are in the same order as the copies.
  const live = [...svg.querySelectorAll("*")];
  const copies = [...copy.querySelectorAll("*")];
  copies.forEach((el, i) => {
    const source = live[i];
    if (!source) return;
    const style = getComputedStyle(source);
    for (const property of COPIED_STYLES) {
      const value = style.getPropertyValue(property);
      if (value) (el as SVGElement).style.setProperty(property, localPaint(value));
    }
    el.removeAttribute("class");
    el.removeAttribute("tabindex");
  });
  // Remove controls after the styles were copied, so the two lists stayed in step.
  const controls = [...svg.querySelectorAll(CONTROL_SELECTOR)];
  for (const control of controls) {
    const index = live.indexOf(control);
    copies[index]?.remove();
  }

  const box = svg.viewBox.baseVal;
  const size = pixelSize(box.width, box.height, longSidePx);
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("width", String(size.width));
  copy.setAttribute("height", String(size.height));
  copy.removeAttribute("class");
  copy.removeAttribute("style");

  // The note sits on the bottom rail (above the caption band, if there is one), drawn at a
  // normal font size and scaled to the drawing, in the colour the theme gives rails.
  const theme = themeNamed(svg.dataset.theme);
  const band = Number(svg.dataset.captionBand ?? 0);
  const text = tuned ? EXPORT_NOTE + EXPORT_TUNED_NOTE : EXPORT_NOTE;
  const scale = noteScale(text, box);
  const note = document.createElementNS("http://www.w3.org/2000/svg", "text");
  note.setAttribute(
    "transform",
    `translate(${String(box.x + box.width - NOTE_MARGIN_M)} ${String(box.y + box.height - (Number.isFinite(band) ? band : 0) - 0.02)}) scale(${String(scale)})`,
  );
  note.setAttribute("text-anchor", "end");
  note.setAttribute("font-size", String(NOTE_UNITS));
  note.setAttribute("font-family", "system-ui, sans-serif");
  note.setAttribute("fill", theme.note);
  note.setAttribute("fill-opacity", String(theme.noteOpacity));
  note.textContent = text;
  copy.appendChild(note);

  const markup = scopeIds(new XMLSerializer().serializeToString(copy));
  return `<?xml version="1.0" encoding="UTF-8"?>\n${markup}`;
}

/** Draws SVG text onto a canvas of its own. Rejects if the browser cannot draw it. */
export async function svgCanvas(svg: string, size: PixelSize): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    image.decoding = "async";
    await new Promise<void>((resolve, reject) => {
      image.onload = () => {
        resolve();
      };
      image.onerror = () => {
        reject(new Error("The diagram could not be drawn as an image."));
      };
      image.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser cannot make images.");
    context.drawImage(image, 0, 0, size.width, size.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Renders SVG text to a PNG. Rejects if the browser cannot draw it. */
export async function pngBlob(svg: string, size: PixelSize): Promise<Blob> {
  const canvas = await svgCanvas(svg, size);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("The image could not be saved."));
    }, "image/png");
  });
}

/** Hands a file to the browser as a download. */
export function download(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Give the browser a moment to start the download before the address is withdrawn.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 10_000);
}
