import { useSyncExternalStore } from "react";
import { LIBRARY_KEY, readLibrary } from "./library";
import type { LibraryResult, LibraryStorage, SavedDiagram } from "./library";

/** The library in this browser, kept in step between the panels and between open tabs. */

export function browserStorage(): LibraryStorage | undefined {
  try {
    return (globalThis as { localStorage?: LibraryStorage }).localStorage;
  } catch {
    return undefined;
  }
}

const EMPTY: readonly SavedDiagram[] = [];
let current: readonly SavedDiagram[] | undefined;
const listeners = new Set<() => void>();

function refresh(): void {
  current = readLibrary(browserStorage());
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
  if (listeners.size === 0) window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
  };
}

export function useLibrary(): readonly SavedDiagram[] {
  return useSyncExternalStore(
    subscribe,
    () => (current ??= readLibrary(browserStorage())),
    () => EMPTY,
  );
}

/** Asks the browser not to clear the site's storage when space runs low. It may say no. */
export function askToKeep(): void {
  const storage = (globalThis.navigator as Partial<Navigator> | undefined)?.storage;
  storage?.persist().catch(() => undefined);
}
