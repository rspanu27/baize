import { useSyncExternalStore } from "react";
import { LIBRARY_KEY, openLibrary } from "./library";
import type { LibraryResult, LibraryStorage, SavedDiagram } from "./library";

/** The library in this browser, kept in step between the panels and between open tabs. */

export function browserStorage(): LibraryStorage | undefined {
  try {
    return (globalThis as { localStorage?: LibraryStorage }).localStorage;
  } catch {
    return undefined;
  }
}

export interface LibraryNow {
  items: readonly SavedDiagram[];
  /** Why some saved diagrams are not listed. Stays for the visit, also once they are put aside. */
  problem: string | undefined;
}

const EMPTY: LibraryNow = { items: [], problem: undefined };
let current: LibraryNow | undefined;
const listeners = new Set<() => void>();

function refresh(): void {
  const { items, problem } = openLibrary(browserStorage());
  current = { items, problem: problem ?? current?.problem };
  for (const l of listeners) l();
}

/** Runs a change on the browser's storage and shows its outcome everywhere. */
export function updateLibrary(
  run: (storage: LibraryStorage | undefined) => LibraryResult,
): LibraryResult {
  const result = run(browserStorage());
  refresh();
  return result;
}

function onStorage(e: StorageEvent): void {
  // A null key means everything was cleared.
  if (e.key === LIBRARY_KEY || e.key === null) refresh();
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    window.addEventListener("storage", onStorage);
    // A page brought back by the Back button was not told what changed while it was away.
    window.addEventListener("pageshow", refresh);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", refresh);
    }
  };
}

export function useLibrary(): LibraryNow {
  return useSyncExternalStore(
    subscribe,
    () => (current ??= openLibrary(browserStorage())),
    () => EMPTY,
  );
}

/** Asks the browser not to clear the site's storage when space runs low. It may say no. */
export function askToKeep(): void {
  const storage = (globalThis.navigator as Partial<Navigator> | undefined)?.storage;
  storage?.persist().catch(() => undefined);
}
