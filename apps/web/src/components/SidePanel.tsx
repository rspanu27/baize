import {
  CircleDot,
  Crosshair,
  FileInput,
  FileOutput,
  RectangleHorizontal,
  Route,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { PANEL_TABS, tabId, tabKeyTarget, tabPanelId } from "./panelTabs";
import type { PanelTabId } from "./panelTabs";
import { TAB_ICON } from "./ui/icons";
import "./SidePanel.css";

const TAB_ICONS: Record<PanelTabId, LucideIcon> = {
  balls: CircleDot,
  shot: Crosshair,
  plan: Route,
  table: RectangleHorizontal,
  import: FileInput,
  export: FileOutput,
};

export interface SidePanelViewProps {
  tab: PanelTabId;
  onTab: (tab: PanelTabId) => void;
  /** What each tab holds. Every panel stays mounted (hidden when not chosen) so its state lasts. */
  panels: Record<PanelTabId, ReactNode>;
  /** Shown above the panel whatever tab is open: the diagram's problems. */
  problems: readonly string[];
  /** Above the open tab's panel, whatever tab is open, and scrolling with it: the welcome card. */
  notice?: ReactNode;
  /** At the foot of the panel, under every tab. */
  footer: ReactNode;
}

/**
 * The side panel in tabs (docs/DESIGN.md, section 2): a tablist with an icon and a visible
 * label per tab, arrow keys and Home/End moving between them (the tab focused is the one
 * shown). The panel scrolls on its own and keeps each tab's place.
 */
export function SidePanelView({
  tab,
  onTab,
  panels,
  problems,
  notice,
  footer,
}: SidePanelViewProps) {
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const scrolls = useRef<Partial<Record<PanelTabId, number>>>({});
  const shown = useRef(tab);

  // Each tab comes back where it was left.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body || shown.current === tab) return;
    shown.current = tab;
    body.scrollTop = scrolls.current[tab] ?? 0;
  }, [tab]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const index = PANEL_TABS.findIndex((t) => t.id === tab);
    const target = tabKeyTarget(e.key, index, PANEL_TABS.length);
    const next = target === undefined ? undefined : PANEL_TABS[target];
    if (!next) return;
    e.preventDefault();
    onTab(next.id);
    document.getElementById(tabId(next.id))?.focus();
  };

  return (
    <aside className="side-panel" aria-label="Side panel">
      <div className="tab-strip" role="tablist" aria-label="Panels" onKeyDown={onKeyDown}>
        {PANEL_TABS.map((t) => {
          const Icon = TAB_ICONS[t.id];
          const selected = t.id === tab;
          return (
            <button
              key={t.id}
              id={tabId(t.id)}
              type="button"
              role="tab"
              className="tab"
              aria-selected={selected}
              aria-controls={tabPanelId(t.id)}
              tabIndex={selected ? 0 : -1}
              onClick={() => {
                if (!selected) onTab(t.id);
              }}
            >
              <Icon {...TAB_ICON} />
              <span className="tab-label">{t.label}</span>
            </button>
          );
        })}
      </div>
      {problems.length > 0 ? (
        <ul className="side-problems" role="alert">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      ) : null}
      <div
        className="side-panel-body"
        ref={bodyRef}
        onScroll={(e) => {
          scrolls.current[shown.current] = e.currentTarget.scrollTop;
        }}
      >
        {notice}
        {PANEL_TABS.map((t) => (
          <div
            key={t.id}
            id={tabPanelId(t.id)}
            className="tab-panel"
            role="tabpanel"
            aria-labelledby={tabId(t.id)}
            hidden={t.id !== tab}
            tabIndex={0}
          >
            {panels[t.id]}
          </div>
        ))}
        <footer className="side-panel-foot">{footer}</footer>
      </div>
    </aside>
  );
}
