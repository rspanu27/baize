import { getBallSet, getTablePreset, rackLayout } from "@baize/tables";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { loadLayout, setShot } from "../doc/ops";
import { newDoc } from "../doc/resolve";
import type { DiagramDoc } from "../doc/types";
import { simulateDoc } from "../sim/useSimulation";
import { STRONG_WIDTH_M, ringColours } from "../view/pathArt";
import { ballLook } from "../view/ballLook";
import { makeViewTransform } from "../view/transform";
import { ViewTransformContext } from "../view/viewContext";
import { PathsLayer } from "./PathsLayer";

// The static renderer reads the store's initial snapshot, so the document is supplied directly.
let current: DiagramDoc = newDoc("pool-9@1");
vi.mock("../store/store", () => ({ useDoc: () => current }));

function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`missing ${what}`);
  return value;
}

const table = must(getTablePreset("pool-9@1"), "table");
const set = must(getBallSet(table.defaultBallSetId), "set");

function breakDoc(showAll?: boolean): DiagramDoc {
  const racked = loadLayout(newDoc("pool-9@1"), rackLayout(table, set, "pool-9ball"), {
    source: "rack",
    mode: "replace",
  });
  const doc = setShot(racked, { aimAngleRad: Math.PI / 2, speedMps: 7 });
  return showAll ? { ...doc, style: { showAllPaths: true } } : doc;
}

function render(doc: DiagramDoc, withPaths = true): string {
  current = doc;
  const sim = simulateDoc(doc);
  const view = makeViewTransform(table.playingArea, "landscape");
  return renderToStaticMarkup(
    <ViewTransformContext.Provider value={view}>
      <svg>
        <PathsLayer paths={withPaths ? sim.paths : undefined} />
      </svg>
    </ViewTransformContext.Provider>,
  );
}

function count(html: string, re: RegExp): number {
  return html.match(re)?.length ?? 0;
}

describe("PathsLayer", () => {
  beforeEach(() => {
    current = newDoc("pool-9@1");
  });

  test("nothing is drawn without paths", () => {
    expect(render(breakDoc(), false)).toBe("<svg></svg>");
  });

  test("the group does not capture pointer events", () => {
    expect(render(breakDoc())).toContain("pointer-events:none");
  });

  test("only the cue ball and the first ball hit have paths, with one first contact", () => {
    const html = render(breakDoc());
    expect(html).toContain("cue ball path");
    expect(html).toContain("(first ball hit)");
    expect(count(html, /data-role="cue"/g)).toBe(1);
    expect(count(html, /data-role="first-object"/g)).toBe(1);
    expect(count(html, /data-role="other"/g)).toBe(0);
    expect(count(html, /data-path=/g)).toBe(2);
    expect(html).toContain(`stroke-width="${STRONG_WIDTH_M}"`);
    expect(count(html, /data-mark="first-contact"/g)).toBe(1);
  });

  test("a contact between two other balls is marked only when every path is shown", () => {
    const doc = breakDoc();
    const paths = must(simulateDoc(doc).paths, "paths");
    const role = new Map(paths.paths.map((p) => [p.ballId, p.role] as const));
    const others = paths.marks.filter(
      (m) => m.kind === "ball-ball" && m.ballIds.every((id) => role.get(id) === "other"),
    ).length;
    expect(others).toBeGreaterThan(0);
    const contacts = (html: string) => count(html, /data-mark="ball-ball"/g);
    expect(contacts(render(breakDoc(true))) - contacts(render(doc))).toBe(others);
  });

  test("each final ring is in its ball's own colour, the cue ball's in the cue path colour", () => {
    const doc = breakDoc();
    const paths = must(simulateDoc(doc).paths, "paths");
    const role = new Map(paths.paths.map((p) => [p.ballId, p.role] as const));
    const html = render(doc);
    for (const f of paths.finals.filter((x) => x.moved && !x.pocketed)) {
      const ring = new RegExp(`<circle data-final="${f.ballId}"[^>]*stroke="([^"]+)"`).exec(html);
      // The ring's edge also depends on the cloth (a ball close to the cloth's colour gets one).
      const want = ringColours(
        role.get(f.ballId) ?? "other",
        ballLook(f.kind).colour,
        undefined,
        doc.cloth.colour,
      );
      expect(ring?.[1], f.kind).toBe(want.stroke);
      if (f.kind !== "cue") expect(ring?.[1], f.kind).toBe(ballLook(f.kind).colour);
      // Dark balls (the 8 and the like), and balls close to the cloth's colour, get an edge.
      expect(html.includes(`data-final-halo="${f.ballId}"`), f.kind).toBe(want.halo !== undefined);
    }
    // Not all white: the object balls' rings carry their colours.
    expect(count(html, /<circle data-final="[^"]*"[^>]*stroke="#ffffff"/g)).toBe(1);
  });

  test("one final outline per moved, unpocketed ball", () => {
    const doc = breakDoc();
    const paths = must(simulateDoc(doc).paths, "paths");
    const expected = paths.finals.filter((f) => f.moved && !f.pocketed).length;
    expect(expected).toBeGreaterThan(2);
    expect(count(render(doc), /data-final=/g)).toBe(expected);
  });

  test("show all: every moving ball has its path, drawn as strongly as the cue ball's", () => {
    const doc = breakDoc(true);
    const paths = must(simulateDoc(doc).paths, "paths");
    const html = render(doc);
    expect(count(html, /data-path=/g)).toBe(paths.paths.length);
    expect(count(html, /data-role="other"/g)).toBeGreaterThan(2);
    for (const w of html.matchAll(/<path [^>]*stroke-width="([^"]+)"/g)) {
      expect(Number(w[1])).toBe(STRONG_WIDTH_M);
    }
  });
});
