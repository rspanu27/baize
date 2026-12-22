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
  { ok: true; items: SavedDiagram[] } | { ok: false; problem: string; items: SavedDiagram[] };

const BLOCKED =
  "This browser does not let Baize keep anything on this device. Use Share and keep the link instead.";
const FULL =
  "There is no room left to save on this device. Delete a saved diagram, or keep the link from Share.";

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

/** The saved diagrams in stored text, newest first; undefined when it is not a library at all. */
export function parseLibrary(text: string | null): SavedDiagram[] | undefined {
  if (text === null) return [];
  try {
    const data = JSON.parse(text) as { v?: unknown; items?: unknown };
    if (data.v !== 1 || !Array.isArray(data.items)) return undefined;
    return data.items.filter(isSaved).sort((a, b) => b.savedAt - a.savedAt || b.id - a.id);
  } catch {
    return undefined;
  }
}

export function readLibrary(storage: LibraryStorage | undefined): SavedDiagram[] {
  try {
    return parseLibrary(storage?.getItem(LIBRARY_KEY) ?? null) ?? [];
  } catch {
    return [];
  }
}

/**
 * Applies a change to what is stored now (not to what this page last saw: another tab may have
 * saved since), and reports in plain words when it could not be stored.
 */
function change(
  storage: LibraryStorage | undefined,
  edit: (items: SavedDiagram[]) => SavedDiagram[],
): LibraryResult {
  if (!storage) return { ok: false, problem: BLOCKED, items: [] };
  let text: string | null;
  try {
    text = storage.getItem(LIBRARY_KEY);
  } catch {
    return { ok: false, problem: BLOCKED, items: [] };
  }
  const before = parseLibrary(text);
  const items = parseLibrary(JSON.stringify({ v: 1, items: edit(before ?? []) })) ?? [];
  try {
    if (before === undefined && text !== null) storage.setItem(DAMAGED_KEY, text);
    storage.setItem(LIBRARY_KEY, JSON.stringify({ v: 1, items }));
    return { ok: true, items };
  } catch {
    // Some browsers block writing altogether; with something stored already, it is full.
    return { ok: false, problem: text === null ? BLOCKED : FULL, items: before ?? [] };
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

/** `base`, or `base 2`, `base 3` and so on: the first that is not taken. */
export function freeName(items: readonly SavedDiagram[], base: string): string {
  if (!findByName(items, base)) return base;
  for (let n = 2; ; n++) {
    const name = `${base} ${String(n)}`;
    if (!findByName(items, name)) return name;
  }
}

/** Saves under a name; a diagram already saved under it is replaced (the button says so). */
export function saveDiagram(
  storage: LibraryStorage | undefined,
  name: string,
  link: string,
  now: number,
): LibraryResult {
  return change(storage, (items) => {
    const kept = cleanName(name) || freeName(items, "Diagram");
    const same = findByName(items, kept);
    const id = same?.id ?? Math.max(0, ...items.map((d) => d.id)) + 1;
    return [...items.filter((d) => d !== same), { id, name: kept, link, savedAt: now }];
  });
}

export function deleteDiagram(storage: LibraryStorage | undefined, id: number): LibraryResult {
  return change(storage, (items) => items.filter((d) => d.id !== id));
}

/** Puts a deleted diagram back as it was, under a free name if its own was taken meanwhile. */
export function restoreDiagram(
  storage: LibraryStorage | undefined,
  diagram: SavedDiagram,
): LibraryResult {
  return change(storage, (items) => {
    const taken = items.some((d) => d.id === diagram.id);
    const id = taken ? Math.max(0, ...items.map((d) => d.id)) + 1 : diagram.id;
    return [...items, { ...diagram, id, name: freeName(items, diagram.name) }];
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
  const other = findByName(items, kept);
  if (other && other.id !== id) {
    return { ok: false, problem: `Another diagram is already called “${other.name}”.`, items };
  }
  return change(storage, (now) => now.map((d) => (d.id === id ? { ...d, name: kept } : d)));
}
