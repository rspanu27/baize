import { describe, expect, test } from "vitest";
import {
  EXPORT_NOTE,
  EXPORT_TUNED_NOTE,
  fnv1a,
  localPaint,
  noteScale,
  scopeIds,
} from "./exportDiagram";

describe("localPaint", () => {
  test("gradient references read from the page point at the file's own gradient", () => {
    expect(localPaint('url("http://localhost:5173/#baize-r0-cloth")')).toBe("url(#baize-r0-cloth)");
    expect(localPaint("url(https://example.org/editor?x=1#g)")).toBe("url(#g)");
    expect(localPaint('url("#baize-r0-pocket")')).toBe("url(#baize-r0-pocket)");
    expect(localPaint("url(#a) none")).toBe("url(#a) none");
  });

  test("plain colours and other values are left alone", () => {
    expect(localPaint("rgb(31, 122, 95)")).toBe("rgb(31, 122, 95)");
    expect(localPaint("none")).toBe("none");
    expect(localPaint("#ffffff")).toBe("#ffffff");
  });
});

/**
 * Markup shaped like a serialised export of the "table" theme: gradients in `<defs>` under the
 * editor's ids, referenced from presentation attributes, from styles (which the serialiser
 * writes with `&quot;`) and from `href`, plus a ball id and a caption that look like ids but
 * are not.
 */
function exportLike(ballX: number, caption: string): string {
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2.54 1.27" width="2000" height="1000">',
    "<defs>",
    '<radialGradient id="baize-r0-cloth" cx="0.5"><stop offset="0" stop-color="#2a8"/></radialGradient>',
    '<radialGradient id="baize-r1-shade" r="0.5"><stop offset="1" stop-opacity="0.4"/></radialGradient>',
    '<linearGradient id="baize-r0-rail-top" xlink:href="#baize-r0-cloth"/>',
    "</defs>",
    '<rect width="2.54" height="1.27" fill="url(#baize-r0-cloth)" style="fill: url(&quot;#baize-r0-cloth&quot;);"/>',
    '<rect width="2.54" height="0.1" style="fill: url(\'#baize-r0-rail-top\'); stroke: none;"/>',
    `<g data-ball-id="b1"><circle cx="${String(ballX)}" cy="0.6" r="0.028" fill="url( #baize-r1-shade)"/></g>`,
    '<use href="#baize-r1-shade"/>',
    `<text>${caption}</text>`,
    "</svg>",
  ].join("");
}

const idsOf = (markup: string): string[] =>
  [...markup.matchAll(/\sid="([^"]*)"/g)].map((m) => m[1] ?? "");
const referencesOf = (markup: string): string[] => [
  ...[...markup.matchAll(/url\(\s*(?:&quot;|"|')?#([^"'&)\s]+)/g)].map((m) => m[1] ?? ""),
  ...[...markup.matchAll(/\s(?:xlink:)?href="#([^"]+)"/g)].map((m) => m[1] ?? ""),
];

describe("scopeIds", () => {
  test("every reference still points at an id in the same file, and nothing points outside", () => {
    const out = scopeIds(exportLike(0.5, "Break shot"));
    const ids = new Set(idsOf(out));
    expect(ids.size).toBe(3);
    const refs = referencesOf(out);
    expect(refs).toHaveLength(6);
    for (const ref of refs) expect(ids.has(ref), ref).toBe(true);
    const leaves = /url\((?!\s*(?:&quot;|"|')?#)/;
    expect(out).not.toMatch(leaves);
    expect("url(&quot;http://localhost/#a&quot;)").toMatch(leaves);
    expect(out).not.toContain('url("http');
  });

  test("two different pictures get disjoint ids; the same picture always gets the same ones", () => {
    const a = scopeIds(exportLike(0.5, "Break shot"));
    const b = scopeIds(exportLike(0.7, "Break shot"));
    const idsA = idsOf(a);
    const idsB = new Set(idsOf(b));
    expect(idsA.filter((id) => idsB.has(id))).toEqual([]);
    expect(scopeIds(exportLike(0.5, "Break shot"))).toBe(a);
    // The prefix comes from the markup (FNV-1a), not from chance or the clock.
    expect(idsA[0]).toBe(`b${fnv1a(exportLike(0.5, "Break shot"))}-baize-r0-cloth`);
  });

  test("only ids are changed: ball ids, colours and text that looks like an id are not", () => {
    const out = scopeIds(exportLike(0.5, 'see id="x" and url(#x)'));
    expect(out).toContain('data-ball-id="b1"');
    expect(out).toContain('stop-color="#2a8"');
    expect(out).toContain('<text>see id="x" and url(#x)</text>');
    expect(out.replace(/b[0-9a-z]+-baize-/g, "baize-")).toBe(
      exportLike(0.5, 'see id="x" and url(#x)'),
    );
  });

  test("FNV-1a gives the published 32-bit values", () => {
    expect(fnv1a("")).toBe((0x811c9dc5).toString(36));
    expect(fnv1a("a")).toBe((0xe40c292c).toString(36));
    expect(fnv1a("foobar")).toBe((0xbf9cf968).toString(36));
  });
});

test("the note keeps its size on a normal drawing and shrinks to fit a narrow one", () => {
  const tuned = EXPORT_NOTE + EXPORT_TUNED_NOTE;
  expect(noteScale(tuned, { width: 2.84, height: 1.57 })).toBeCloseTo(2.84 / 1400, 12);
  const narrow = noteScale(tuned, { width: 0.8, height: 4.8 });
  expect(narrow).toBeLessThan(4.8 / 1400);
  expect(narrow * tuned.length * 0.52 * 11).toBeLessThanOrEqual(0.74 + 1e-9);
});
