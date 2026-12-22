/**
 * "My diagrams": diagrams kept in this browser, by name. Each is stored as the text of its link
 * (doc/codec.ts), so a saved diagram goes through the same version checks and migrations as a
 * shared one and still opens after the format changes. Pure apart from the storage handed in.
 */

export const LIBRARY_KEY = "baize.diagrams";
/** Where unreadable contents are put aside before they would be written over. */
export const DAMAGED_KEY = "baize.diagrams.damaged";
export const NAME_MAX_LENGTH = 80;

export interface LibraryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface SavedDiagram {
  id: number;
  name: string;
  /** The diagram as a link's hash, "#v3.c...". */
  link: string;
  /** Milliseconds since 1970. */
  savedAt: number;
}

export type LibraryResult =
  | {
      ok: true;
      items: SavedDiagram[];
      /** The diagram written, for a save or a restore. */
      saved?: SavedDiagram | undefined;
      /** What that diagram was before, when a save replaced it. */
      replaced?: SavedDiagram | undefined;
    }
  | { ok: false; problem: string; items: SavedDiagram[] };

const BLOCKED =
  "This browser does not let Baize keep anything on this device. Use Share and keep the link instead.";
const FULL =
  "There is no room left to save on this device. Delete a saved diagram, or keep the link from Share.";
const NEWER =
  "The diagrams here were saved by a newer version of Baize. Close every Baize tab and open it again.";
const DAMAGED =
  "Some saved diagrams could not be read. What was stored is put aside, not deleted, before anything new is saved.";

function isSaved(v: unknown): v is SavedDiagram {
  if (typeof v !== "object" || v === null) return false;
  const d = v as Record<string, unknown>;
  return (
    Number.isSafeInteger(d.id) &&
    typeof d.name === "string" &&
    typeof d.link === "string" &&
    typeof d.savedAt === "number"
  );
}

export interface Library {
  /** Newest first. */
  items: SavedDiagram[];
  /** The id for the next diagram. Ids are never used twice, so an old one never means another. */
  nextId: number;
  /** Part of what is stored cannot be read, or it was written by a newer version. */
  trouble: "damaged" | "newer" | undefined;
}

export function parseLibrary(text: string | null): Library {
  if (text === null) return { items: [], nextId: 1, trouble: undefined };
  let data: { v?: unknown; items?: unknown; next?: unknown } | null;
  try {
    data = JSON.parse(text) as typeof data;
  } catch {
    data = null;
  }
  if (typeof data?.v === "number" && data.v > 1) return { items: [], nextId: 1, trouble: "newer" };
  if (data?.v !== 1 || !Array.isArray(data.items)) {
    return { items: [], nextId: 1, trouble: "damaged" };
  }
  const items = data.items.filter(isSaved).sort((a, b) => b.savedAt - a.savedAt || b.id - a.id);
  const next = Number.isSafeInteger(data.next) ? (data.next as number) : 1;
  return {
    items,
    nextId: Math.max(next, ...items.map((d) => d.id + 1)),
    trouble: items.length < data.items.length ? "damaged" : undefined,
  };
}

/** What is stored, and what to tell the person when it cannot all be read. */
export function openLibrary(storage: LibraryStorage | undefined): {
  items: SavedDiagram[];
  problem: string | undefined;
} {
  let text: string | null = null;
  try {
    text = storage?.getItem(LIBRARY_KEY) ?? null;
  } catch {
    // Blocked: nothing can have been saved. Saving says so.
  }
  const { items, trouble } = parseLibrary(text);
  return {
    items,
    problem: trouble === "newer" ? NEWER : trouble === "damaged" ? DAMAGED : undefined,
  };
}

export function readLibrary(storage: LibraryStorage | undefined): SavedDiagram[] {
  return openLibrary(storage).items;
}

/** Keeps a copy of contents that cannot all be read, without touching an earlier copy. */
function putAside(storage: LibraryStorage, text: string): void {
  for (let n = 1; ; n++) {
    const key = n === 1 ? DAMAGED_KEY : `${DAMAGED_KEY}.${String(n)}`;
    const there = storage.getItem(key);
    if (there === text) return;
    if (there === null) {
      storage.setItem(key, text);
      return;
    }
  }
}

interface Edit {
  items: SavedDiagram[];
  saved?: SavedDiagram | undefined;
  replaced?: SavedDiagram | undefined;
}

/**
 * Applies a change to what is stored now (not to what this page last saw: another tab may have
 * saved since), and reports in plain words when it could not be stored.
 */
function change(
  storage: LibraryStorage | undefined,
  edit: (items: SavedDiagram[], nextId: number) => Edit,
): LibraryResult {
  if (!storage) return { ok: false, problem: BLOCKED, items: [] };
  let text: string | null;
  try {
    text = storage.getItem(LIBRARY_KEY);
  } catch {
    return { ok: false, problem: BLOCKED, items: [] };
  }
  const before = parseLibrary(text);
  if (before.trouble === "newer") return { ok: false, problem: NEWER, items: [] };
  const { items, saved, replaced } = edit(before.items, before.nextId);
  const next = Math.max(before.nextId, ...items.map((d) => d.id + 1));
  const written = JSON.stringify({ v: 1, next, items });
  try {
    if (before.trouble === "damaged" && text !== null) putAside(storage, text);
    storage.setItem(LIBRARY_KEY, written);
    return { ok: true, items: parseLibrary(written).items, saved, replaced };
  } catch {
    // Some browsers block writing altogether; with something stored already, it is full.
    return { ok: false, problem: text === null ? BLOCKED : FULL, items: before.items };
  }
}

/** A name as it is kept: one line, trimmed, at most `NAME_MAX_LENGTH` characters. */
export function cleanName(name: string): string {
  return [...name.replace(/\s+/g, " ").trim()].slice(0, NAME_MAX_LENGTH).join("").trimEnd();
}

/** The saved diagram with this name, whatever its capitals. */
export function findByName(items: readonly SavedDiagram[], name: string): SavedDiagram | undefined {
  const wanted = cleanName(name).toLowerCase();
  return wanted === "" ? undefined : items.find((d) => d.name.toLowerCase() === wanted);
}

/** `base`, or `base 2`, `base 3` and so on: the first that is not taken, within the length. */
export function freeName(items: readonly SavedDiagram[], base: string): string {
  const kept = cleanName(base);
  if (!findByName(items, kept)) return kept;
  for (let n = 2; ; n++) {
    const suffix = ` ${String(n)}`;
    // Room is made for the number: cut off afterwards, every name would be the same one.
    const start = [...kept]
      .slice(0, NAME_MAX_LENGTH - suffix.length)
      .join("")
      .trimEnd();
    if (!findByName(items, start + suffix)) return start + suffix;
  }
}

/** Saves under a name; a diagram already saved under it is replaced (the button says so). */
export function saveDiagram(
  storage: LibraryStorage | undefined,
  name: string,
  link: string,
  now: number,
): LibraryResult {
  return change(storage, (items, nextId) => {
    const kept = cleanName(name) || freeName(items, "Diagram");
    const replaced = findByName(items, kept);
    const saved = { id: replaced?.id ?? nextId, name: kept, link, savedAt: now };
    return { items: [...items.filter((d) => d !== replaced), saved], saved, replaced };
  });
}

export function deleteDiagram(storage: LibraryStorage | undefined, id: number): LibraryResult {
  return change(storage, (items) => ({ items: items.filter((d) => d.id !== id) }));
}

/**
 * Puts a diagram back as it was before it was deleted, or replaced by `over`. Anything else that
 * has its name or its id by now (saved from another tab) stays: the diagram then comes back
 * beside it, under a free name.
 */
export function restoreDiagram(
  storage: LibraryStorage | undefined,
  diagram: SavedDiagram,
  over?: SavedDiagram,
): LibraryResult {
  return change(storage, (items, nextId) => {
    const there = items.find((d) => d.id === diagram.id);
    const undone = there && over && there.link === over.link && there.savedAt === over.savedAt;
    const others = undone ? items.filter((d) => d !== there) : items;
    const id = there && !undone ? nextId : diagram.id;
    const saved = { ...diagram, id, name: freeName(others, diagram.name) };
    return { items: [...others, saved], saved };
  });
}

/** Renames; an empty name or one that another diagram has leaves everything as it was. */
export function renameDiagram(
  storage: LibraryStorage | undefined,
  id: number,
  name: string,
): LibraryResult {
  const kept = cleanName(name);
  const items = readLibrary(storage);
  if (kept === "") return { ok: false, problem: "Give the diagram a name.", items };
  if (!items.some((d) => d.id === id)) {
    return { ok: false, problem: "This diagram was deleted in another tab.", items };
  }
  const other = findByName(items, kept);
  if (other && other.id !== id) {
    return { ok: false, problem: `Another diagram is already called “${other.name}”.`, items };
  }
  return change(storage, (now) => ({
    items: now.map((d) => (d.id === id ? { ...d, name: kept } : d)),
  }));
}
