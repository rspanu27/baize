import { useState } from "react";
import { PANEL_TAB_STORAGE_KEY } from "../components/panelTabs";
import { UNITS_STORAGE_KEY } from "../units/usePreference";

/** Whether to greet someone with the welcome card: once per browser, and not over a shared link. */

export const WELCOMED_KEY = "baize.welcomed";

export interface WelcomeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Anything a visit leaves behind; someone who has been here before the card existed knows it. */
const SIGNS = [WELCOMED_KEY, PANEL_TAB_STORAGE_KEY, UNITS_STORAGE_KEY];

export function shouldWelcome(storage: WelcomeStorage | undefined, hash: string): boolean {
  // A link was opened to see its diagram; the card waits for a visit of its own.
  if (hash.length > 1) return false;
  try {
    // Without storage the card could not be put away for good, so it stays out of the way.
    return storage !== undefined && SIGNS.every((k) => storage.getItem(k) === null);
  } catch {
    return false;
  }
}

export function rememberWelcome(storage: WelcomeStorage | undefined): void {
  try {
    storage?.setItem(WELCOMED_KEY, "1");
  } catch {
    // Storage full or blocked: the card may be shown again.
  }
}

function browserStorage(): WelcomeStorage | undefined {
  try {
    return (globalThis as { localStorage?: WelcomeStorage }).localStorage;
  } catch {
    return undefined;
  }
}

export function useWelcome(): { open: boolean; close: () => void; show: () => void } {
  const [open, setOpen] = useState(
    () => typeof window !== "undefined" && shouldWelcome(browserStorage(), window.location.hash),
  );
  return {
    open,
    close: () => {
      rememberWelcome(browserStorage());
      setOpen(false);
    },
    show: () => {
      setOpen(true);
    },
  };
}
