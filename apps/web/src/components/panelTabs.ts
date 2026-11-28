import { useCallback, useState } from "react";
import type { Tool } from "../store/store";

/**
 * The side panel's tabs (docs/DESIGN.md, section 2), and remembering which one is open. Pure
 * apart from the hook, so it can be tested without a browser.
 */

export const PANEL_TABS = [
  { id: "balls", label: "Balls" },
  { id: "shot", label: "Shot" },
  { id: "plan", label: "Plan" },
  { id: "table", label: "Table" },
  { id: "import", label: "Import" },
  { id: "export", label: "Export" },
] as const;

export type PanelTabId = (typeof PANEL_TABS)[number]["id"];

export const DEFAULT_PANEL_TAB: PanelTabId = "balls";

/** The open tab is a per-browser convenience, never part of the document. */
export const PANEL_TAB_STORAGE_KEY = "baize.panelTab";

export interface TabStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function isPanelTab(value: unknown): value is PanelTabId {
  return PANEL_TABS.some((t) => t.id === value);
}

/** The remembered tab if there is a valid one, otherwise the first. Never throws. */
export function loadPanelTab(storage: TabStorage | undefined): PanelTabId {
  try {
    const stored = storage?.getItem(PANEL_TAB_STORAGE_KEY);
    if (isPanelTab(stored)) return stored;
  } catch {
    // Storage blocked: start on the first tab.
  }
  return DEFAULT_PANEL_TAB;
}

/** Remembers the tab; returns false (and does nothing else) if storage is unavailable. */
export function savePanelTab(storage: TabStorage | undefined, tab: PanelTabId): boolean {
  try {
    if (!storage) return false;
    storage.setItem(PANEL_TAB_STORAGE_KEY, tab);
    return true;
  } catch {
    return false;
  }
}

/**
 * Where a key moves the focus in a row of `count` tabs from `index`: the arrows step and wrap
 * round, Home and End go to the ends. Undefined for any other key.
 */
export function tabKeyTarget(key: string, index: number, count: number): number | undefined {
  if (count <= 0) return undefined;
  switch (key) {
    case "ArrowRight":
      return (index + 1) % count;
    case "ArrowLeft":
      return (index - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return undefined;
  }
}

/**
 * The tool to use after `tab` is opened: the measuring tool lives in the Shot tab, so leaving
 * that tab goes back to moving balls and aiming (a tool nobody can see the switch for would
 * keep taking the table's drags). Any other tool is kept.
 */
export function toolForTab(tool: Tool, tab: PanelTabId): Tool {
  return tool === "measure" && tab !== "shot" ? "select" : tool;
}

/** Ids tying each tab to its panel. */
export function tabId(tab: PanelTabId): string {
  return `panel-tab-${tab}`;
}

export function tabPanelId(tab: PanelTabId): string {
  return `panel-${tab}`;
}

function browserStorage(): TabStorage | undefined {
  try {
    return (globalThis as { localStorage?: TabStorage }).localStorage;
  } catch {
    return undefined;
  }
}

/** The open tab, starting from the remembered one, and a setter that remembers the choice. */
export function usePanelTab(): [PanelTabId, (tab: PanelTabId) => void] {
  const [tab, setTab] = useState<PanelTabId>(() => loadPanelTab(browserStorage()));
  const choose = useCallback((next: PanelTabId) => {
    setTab(next);
    savePanelTab(browserStorage(), next);
  }, []);
  return [tab, choose];
}
