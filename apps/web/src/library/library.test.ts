import { describe, expect, test } from "vitest";
import {
  DAMAGED_KEY,
  LIBRARY_KEY,
  NAME_MAX_LENGTH,
  deleteDiagram,
  findByName,
  freeName,
  openLibrary,
  readLibrary,
  renameDiagram,
  restoreDiagram,
  saveDiagram,
} from "./library";
import type { LibraryStorage, SavedDiagram } from "./library";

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

describe("names and ids", () => {
  test.each([76, 77, 78, 79, 80])(
    "a taken name of %i characters still gets a free one",
    (length) => {
      const s = memory();
      const name = "x".repeat(length);
      saveDiagram(s, name, "#a", 1);
      const first = readLibrary(s)[0];
      if (!first) throw new Error("not saved");
      deleteDiagram(s, first.id);
      saveDiagram(s, name, "#b", 2);
      restoreDiagram(s, first);
      const names = readLibrary(s).map((d) => d.name);
      expect(new Set(names).size).toBe(2);
      expect(names.every((n) => [...n].length <= NAME_MAX_LENGTH)).toBe(true);
      expect(names.some((n) => n.endsWith("x 2"))).toBe(true);
    },
  );

  test("a hundred diagrams with the same long name", () => {
    const items: SavedDiagram[] = [];
    for (let id = 1; id <= 100; id++) {
      items.push({ id, name: freeName(items, "y".repeat(80)), link: "#a", savedAt: id });
    }
    expect(new Set(items.map((d) => d.name)).size).toBe(100);
  });

  test("an id is never used twice, also after the newest was deleted", () => {
    const s = memory();
    saveDiagram(s, "One", "#a", 1);
    saveDiagram(s, "Two", "#b", 2);
    deleteDiagram(s, 2);
    expect(saveDiagram(s, "Three", "#c", 3)).toMatchObject({ ok: true, saved: { id: 3 } });
  });

  test("a library written before ids were counted goes on after its highest", () => {
    const old = { v: 1, items: [{ id: 7, name: "Old", link: "#a", savedAt: 1 }] };
    const s = memory({ [LIBRARY_KEY]: JSON.stringify(old) });
    expect(saveDiagram(s, "New", "#b", 2)).toMatchObject({ saved: { id: 8 } });
  });

  test("a save that replaced a diagram can be taken back", () => {
    const s = memory();
    saveDiagram(s, "One", "#a", 1);
    const before = readLibrary(s);
    const result = saveDiagram(s, "one", "#b", 2);
    if (!result.ok || !result.replaced) throw new Error("nothing replaced");
    restoreDiagram(s, result.replaced, result.saved);
    expect(readLibrary(s)).toEqual(before);
    expect(saveDiagram(s, "Another", "#c", 3)).toMatchObject({ replaced: undefined });
  });
});

describe("another tab in between", () => {
  test("taking back a replace leaves what the other tab saved since", () => {
    const s = memory();
    saveDiagram(s, "A", "#first", 1);
    const mine = saveDiagram(s, "A", "#mine", 2);
    if (!mine.ok || !mine.replaced) throw new Error("nothing replaced");
    saveDiagram(s, "A", "#theirs", 3);
    restoreDiagram(s, mine.replaced, mine.saved);
    expect(readLibrary(s).map((d) => [d.name, d.link])).toEqual([
      ["A", "#theirs"],
      ["A 2", "#first"],
    ]);
  });

  test("undoing a delete leaves a diagram that got the same id from an older version", () => {
    const s = memory();
    saveDiagram(s, "Mine", "#mine", 1);
    const mine = readLibrary(s)[0];
    if (!mine) throw new Error("not saved");
    s.setItem(
      LIBRARY_KEY,
      JSON.stringify({ v: 1, items: [{ id: mine.id, name: "Theirs", link: "#t", savedAt: 2 }] }),
    );
    restoreDiagram(s, mine);
    expect(readLibrary(s).map((d) => d.link)).toEqual(["#t", "#mine"]);
    expect(new Set(readLibrary(s).map((d) => d.id)).size).toBe(2);
  });

  test("renaming one that was deleted says so", () => {
    const result = renameDiagram(memory(), 1, "x");
    expect(!result.ok && result.problem).toMatch(/deleted in another tab/);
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

  test("when an entry is dropped, all that was stored is put aside first, and it is said", () => {
    const good = { id: 1, name: "Good", link: "#a", savedAt: 1 };
    const text = JSON.stringify({ v: 1, items: [{ id: "x", name: "Lost" }, good] });
    const s = memory({ [LIBRARY_KEY]: text });
    expect(openLibrary(s).problem).toMatch(/could not be read/);
    saveDiagram(s, "New", "#b", 2);
    expect(s.data.get(DAMAGED_KEY)).toBe(text);
    expect(readLibrary(s).map((d) => d.name)).toEqual(["New", "Good"]);
    expect(openLibrary(s).problem).toBeUndefined();
  });

  test("a second damage does not write over the first copy", () => {
    const s = memory({ [LIBRARY_KEY]: "{one" });
    saveDiagram(s, "A", "#a", 1);
    s.setItem(LIBRARY_KEY, "{two");
    saveDiagram(s, "B", "#b", 2);
    expect(s.data.get(DAMAGED_KEY)).toBe("{one");
    expect(s.data.get(`${DAMAGED_KEY}.2`)).toBe("{two");
  });

  test("with no room to put it aside, damaged contents are left where they are", () => {
    const s: LibraryStorage = {
      getItem: (k) => (k === LIBRARY_KEY ? "{oops" : null),
      setItem: (k) => {
        if (k !== LIBRARY_KEY) throw new Error("QuotaExceededError");
        throw new Error("written over");
      },
    };
    const result = saveDiagram(s, "New", "#a", 1);
    expect(!result.ok && result.problem).toMatch(/no room/);
  });

  test("a library from a newer version is never written to", () => {
    const text = JSON.stringify({ v: 2, things: ["kept"] });
    const s = memory({ [LIBRARY_KEY]: text });
    expect(openLibrary(s).items).toEqual([]);
    expect(openLibrary(s).problem).toMatch(/newer version/);
    for (const r of [saveDiagram(s, "x", "#a", 1), deleteDiagram(s, 1), renameDiagram(s, 1, "y")]) {
      expect(r).toMatchObject({ ok: false });
    }
    expect([...s.data]).toEqual([[LIBRARY_KEY, text]]);
  });
});
