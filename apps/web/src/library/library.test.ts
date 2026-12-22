import { describe, expect, test } from "vitest";
import {
  DAMAGED_KEY,
  LIBRARY_KEY,
  NAME_MAX_LENGTH,
  deleteDiagram,
  findByName,
  freeName,
  readLibrary,
  renameDiagram,
  restoreDiagram,
  saveDiagram,
} from "./library";
import type { LibraryStorage } from "./library";

function memory(
  start: Record<string, string> = {},
): LibraryStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(start));
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
  };
}

describe("saving", () => {
  test("newest first, and the link is kept as it is", () => {
    const s = memory();
    saveDiagram(s, "Long pot", "#v3.c.AAA", 1);
    saveDiagram(s, "  Stop   shot ", "#v3.c.BBB", 2);
    expect(readLibrary(s)).toEqual([
      { id: 2, name: "Stop shot", link: "#v3.c.BBB", savedAt: 2 },
      { id: 1, name: "Long pot", link: "#v3.c.AAA", savedAt: 1 },
    ]);
  });

  test("the same name, whatever its capitals, replaces and keeps its place in the ids", () => {
    const s = memory();
    saveDiagram(s, "Long pot", "#a", 1);
    saveDiagram(s, "Other", "#b", 2);
    saveDiagram(s, "LONG POT", "#c", 3);
    expect(readLibrary(s).map((d) => [d.id, d.name, d.link])).toEqual([
      [1, "LONG POT", "#c"],
      [2, "Other", "#b"],
    ]);
  });

  test("an empty name takes the next free one, and a long one is cut between characters", () => {
    const s = memory();
    saveDiagram(s, " ", "#a", 1);
    saveDiagram(s, "", "#b", 2);
    saveDiagram(s, "🎱".repeat(200), "#c", 3);
    const names = readLibrary(s).map((d) => d.name);
    expect(names.slice(1)).toEqual(["Diagram 2", "Diagram"]);
    expect([...(names[0] ?? "")]).toHaveLength(NAME_MAX_LENGTH);
    expect(freeName(readLibrary(s), "Diagram")).toBe("Diagram 3");
  });

  test("what another tab saved in the meantime is kept", () => {
    const s = memory();
    saveDiagram(s, "Mine", "#a", 1);
    readLibrary(s);
    saveDiagram(s, "From the other tab", "#b", 2);
    saveDiagram(s, "Mine too", "#c", 3);
    expect(readLibrary(s)).toHaveLength(3);
  });
});

describe("renaming and deleting", () => {
  test("a rename keeps the date; an empty or taken name changes nothing and says why", () => {
    const s = memory();
    saveDiagram(s, "One", "#a", 1);
    saveDiagram(s, "Two", "#b", 2);
    expect(renameDiagram(s, 1, " Uno ").ok).toBe(true);
    expect(findByName(readLibrary(s), "uno")).toMatchObject({ id: 1, savedAt: 1 });
    expect(renameDiagram(s, 1, "  ")).toMatchObject({ ok: false });
    expect(renameDiagram(s, 1, "two")).toMatchObject({
      ok: false,
      problem: "Another diagram is already called “Two”.",
    });
    // Only its capitals.
    expect(renameDiagram(s, 1, "UNO").ok).toBe(true);
    expect(readLibrary(s).map((d) => d.name)).toEqual(["Two", "UNO"]);
  });

  test("a deleted diagram comes back as it was, renamed if its name was taken", () => {
    const s = memory();
    saveDiagram(s, "One", "#a", 1);
    const one = readLibrary(s)[0];
    if (!one) throw new Error("not saved");
    deleteDiagram(s, one.id);
    expect(readLibrary(s)).toEqual([]);
    restoreDiagram(s, one);
    expect(readLibrary(s)).toEqual([one]);
    deleteDiagram(s, one.id);
    saveDiagram(s, "One", "#new", 5);
    restoreDiagram(s, one);
    expect(readLibrary(s).map((d) => [d.name, d.link])).toEqual([
      ["One", "#new"],
      ["One 2", "#a"],
    ]);
  });
});

describe("storage that misbehaves", () => {
  test("blocked or missing: a plain message and no exception", () => {
    const blocked: LibraryStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(readLibrary(blocked)).toEqual([]);
    for (const s of [blocked, undefined]) {
      expect(saveDiagram(s, "x", "#a", 1)).toMatchObject({ ok: false });
    }
  });

  test("full: the problem is said and nothing already saved is lost", () => {
    const s = memory();
    saveDiagram(s, "One", "#a", 1);
    const full: LibraryStorage = {
      getItem: (k) => s.getItem(k),
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    const result = saveDiagram(full, "Two", "#b", 2);
    expect(result).toMatchObject({ ok: false });
    expect(!result.ok && result.problem).toMatch(/no room/);
    expect(readLibrary(s).map((d) => d.name)).toEqual(["One"]);
  });

  test("damaged contents are put aside, not written over", () => {
    const s = memory({ [LIBRARY_KEY]: "{oops" });
    expect(readLibrary(s)).toEqual([]);
    saveDiagram(s, "New", "#a", 1);
    expect(s.data.get(DAMAGED_KEY)).toBe("{oops");
    expect(readLibrary(s).map((d) => d.name)).toEqual(["New"]);
  });

  test("an entry that is not a diagram is skipped, the others are kept", () => {
    const good = { id: 1, name: "Good", link: "#a", savedAt: 1 };
    const s = memory({ [LIBRARY_KEY]: JSON.stringify({ v: 1, items: [{ id: "x" }, good, null] }) });
    expect(readLibrary(s)).toEqual([good]);
  });
});
