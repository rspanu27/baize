import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import {
  DEFAULT_PANEL_TAB,
  PANEL_TABS,
  PANEL_TAB_STORAGE_KEY,
  loadPanelTab,
  savePanelTab,
  tabId,
  tabKeyTarget,
  tabPanelId,
  toolForTab,
} from "./panelTabs";
import type { PanelTabId, TabStorage } from "./panelTabs";
import { SidePanelView } from "./SidePanel";
import { Segmented } from "./ui/Segmented";
import { fillPercent, sliderFill } from "./ui/icons";

function panels(): Record<PanelTabId, string> {
  return {
    balls: "balls content",
    shot: "shot content",
    plan: "plan content",
    table: "table content",
    import: "import content",
    export: "export content",
  };
}

function render(tab: PanelTabId, problems: string[] = []): string {
  return renderToStaticMarkup(
    <SidePanelView
      tab={tab}
      onTab={vi.fn()}
      panels={panels()}
      problems={problems}
      footer={<p>footer note</p>}
    />,
  );
}

/** The opening tag of the element with this id. */
function tagWithId(markup: string, id: string): string {
  const m = new RegExp(`<[a-z]+[^>]*id="${id}"[^>]*>`).exec(markup);
  if (!m) throw new Error(`no element ${id}`);
  return m[0];
}

function memory(initial?: string): TabStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set(PANEL_TAB_STORAGE_KEY, initial);
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      data.set(k, v);
    },
  };
}

const broken: TabStorage = {
  getItem: () => {
    throw new Error("blocked");
  },
  setItem: () => {
    throw new Error("blocked");
  },
};

describe("side panel tabs", () => {
  test("six tabs, each with an icon and a visible label, in one named tablist", () => {
    const markup = render("balls");
    expect(markup).toContain('<aside class="side-panel" aria-label="Side panel">');
    expect(markup).toContain('role="tablist" aria-label="Panels"');
    expect(markup.match(/role="tab"/g)).toHaveLength(6);
    for (const t of PANEL_TABS) {
      const tab = new RegExp(`id="${tabId(t.id)}"[^>]*>(<svg[\\s\\S]*?</svg>)<span[^>]*>([^<]*)<`);
      const m = tab.exec(markup);
      expect(m?.[1], t.id).toContain('aria-hidden="true"');
      expect(m?.[2]).toBe(t.label);
    }
  });

  test("each tab controls its panel, and each panel is labelled by its tab", () => {
    const markup = render("plan");
    for (const t of PANEL_TABS) {
      const tab = tagWithId(markup, tabId(t.id));
      expect(tab).toContain(`aria-controls="${tabPanelId(t.id)}"`);
      const panel = tagWithId(markup, tabPanelId(t.id));
      expect(panel).toContain('role="tabpanel"');
      expect(panel).toContain(`aria-labelledby="${tabId(t.id)}"`);
    }
  });

  test("only the chosen tab is selected, in the tab order and shown", () => {
    const markup = render("table");
    for (const t of PANEL_TABS) {
      const chosen = t.id === "table";
      const tab = tagWithId(markup, tabId(t.id));
      expect(tab).toContain(`aria-selected="${String(chosen)}"`);
      expect(tab).toContain(`tabindex="${chosen ? "0" : "-1"}"`);
      expect(tagWithId(markup, tabPanelId(t.id)).includes("hidden")).toBe(!chosen);
    }
    // Every panel stays rendered, so what it holds (a search, a draft) lasts across tabs.
    for (const content of Object.values(panels())) expect(markup).toContain(content);
  });

  test("the problems are shown whatever tab is open, outside the panels", () => {
    const problem = "Two balls overlap.";
    for (const t of PANEL_TABS) {
      const markup = render(t.id, [problem]);
      const alert = /<ul class="side-problems" role="alert"><li>([^<]*)<\/li><\/ul>/.exec(markup);
      expect(alert?.[1], t.id).toBe(problem);
      // Before the panels, not inside a hidden one.
      expect(markup.indexOf(problem)).toBeLessThan(markup.indexOf('role="tabpanel"'));
    }
    expect(render("balls")).not.toContain('role="alert"');
  });

  test("the footer is at the foot of the panel, under every tab", () => {
    const markup = render("export");
    expect(markup).toMatch(/<footer class="side-panel-foot"><p>footer note<\/p><\/footer>/);
    expect(markup.lastIndexOf('role="tabpanel"')).toBeLessThan(markup.indexOf("<footer"));
  });

  test("arrow keys step and wrap round, Home and End go to the ends", () => {
    expect(tabKeyTarget("ArrowRight", 0, 6)).toBe(1);
    expect(tabKeyTarget("ArrowRight", 5, 6)).toBe(0);
    expect(tabKeyTarget("ArrowLeft", 0, 6)).toBe(5);
    expect(tabKeyTarget("ArrowLeft", 3, 6)).toBe(2);
    expect(tabKeyTarget("Home", 4, 6)).toBe(0);
    expect(tabKeyTarget("End", 1, 6)).toBe(5);
    for (const key of ["Enter", " ", "Tab", "ArrowDown", "a"]) {
      expect(tabKeyTarget(key, 2, 6)).toBeUndefined();
    }
    expect(tabKeyTarget("ArrowRight", 0, 0)).toBeUndefined();
  });

  test("the chosen tab is remembered, and a bad or blocked store falls back to the first", () => {
    const store = memory();
    expect(loadPanelTab(store)).toBe(DEFAULT_PANEL_TAB);
    expect(savePanelTab(store, "plan")).toBe(true);
    expect(store.data.get(PANEL_TAB_STORAGE_KEY)).toBe("plan");
    expect(loadPanelTab(store)).toBe("plan");
    expect(loadPanelTab(memory("settings"))).toBe(DEFAULT_PANEL_TAB);
    expect(loadPanelTab(broken)).toBe(DEFAULT_PANEL_TAB);
    expect(loadPanelTab(undefined)).toBe(DEFAULT_PANEL_TAB);
    expect(savePanelTab(broken, "shot")).toBe(false);
    expect(savePanelTab(undefined, "shot")).toBe(false);
  });

  test("leaving the Shot tab, which holds the measuring tool's switch, stops measuring", () => {
    for (const t of PANEL_TABS) {
      expect(toolForTab("measure", t.id), t.id).toBe(t.id === "shot" ? "measure" : "select");
      // Other tools are not the tab's business.
      expect(toolForTab("select", t.id), t.id).toBe("select");
      expect(toolForTab("aim", t.id), t.id).toBe("aim");
    }
  });
});

describe("segmented control", () => {
  const options = [
    { value: "a", label: "Alpha" },
    { value: "b", label: "Beta", name: "Second letter", title: "B" },
  ] as const;

  test("a named group of toggle buttons, the chosen one pressed", () => {
    const markup = renderToStaticMarkup(
      <Segmented label="Letter" options={options} value="b" onChange={vi.fn()} />,
    );
    expect(markup).toMatch(/^<div class="segmented" role="group" aria-label="Letter">/);
    expect(markup).toContain('<button type="button" aria-pressed="false">Alpha</button>');
    expect(markup).toContain(
      '<button type="button" aria-pressed="true" aria-label="Second letter" title="B">Beta</button>',
    );
  });

  test("labelled by a visible label instead, and disabled as a whole", () => {
    const markup = renderToStaticMarkup(
      <Segmented
        labelledBy="the-label"
        className="extra"
        options={options}
        value={undefined}
        disabled
        onChange={vi.fn()}
      />,
    );
    expect(markup).toContain('class="segmented extra" role="group" aria-labelledby="the-label"');
    expect(markup).not.toContain('aria-pressed="true"');
    expect(markup.match(/disabled=""/g)).toHaveLength(2);
  });
});

describe("slider fill", () => {
  test("the share of the range the value is at, kept within 0 to 100", () => {
    expect(fillPercent(5, 0, 10)).toBe(50);
    expect(fillPercent(0.2, 0.2, 10)).toBe(0);
    expect(fillPercent(12, 0, 10)).toBe(100);
    expect(fillPercent(-1, 0, 10)).toBe(0);
    expect(fillPercent(1, 0, 0)).toBe(0);
    expect(sliderFill(2.5, 0, 10)).toEqual({ "--fill": "25.00%" });
  });
});
