import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { docToHash } from "../src/doc/codec";
import { setShot } from "../src/doc/ops";
import { newDoc } from "../src/doc/resolve";

/**
 * The editor's shell (task 8.3, docs/DESIGN.md section 2): the side panel's tabs with the
 * keyboard, the remembered tab, the problems in every tab, the Share popover, and the layout at
 * the checked sizes, short ones included: a phone on its side and a laptop at 200% zoom.
 */

const TABS = ["Balls", "Shot", "Plan", "Table", "Import", "Export"] as const;

async function selectedTab(page: Page): Promise<string | null> {
  return page.getByRole("tab", { selected: true }).textContent();
}

test("the tabs move with the arrow keys, Home and End, and show their panel", async ({ page }) => {
  await page.goto("/");
  const tablist = page.getByRole("tablist", { name: "Panels" });
  await expect(tablist.getByRole("tab")).toHaveCount(6);
  await page.getByRole("tab", { name: "Balls" }).click();
  await expect(page.getByRole("tabpanel", { name: "Balls" })).toBeVisible();

  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Shot" })).toBeFocused();
  await expect(page.getByRole("tab", { name: "Shot" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name: "Shot" })).toBeVisible();
  await expect(page.getByRole("tabpanel", { name: "Balls" })).toBeHidden();

  await page.keyboard.press("End");
  await expect(page.getByRole("tab", { name: "Export" })).toBeFocused();
  await expect(page.getByRole("tabpanel", { name: "Export" })).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Balls" })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("tab", { name: "Export" })).toBeFocused();
  await page.keyboard.press("Home");
  await expect(page.getByRole("tab", { name: "Balls" })).toBeFocused();
  expect(await selectedTab(page)).toBe("Balls");

  // Only the chosen tab is in the tab order: Tab goes on into its panel.
  await page.keyboard.press("Tab");
  await expect(page.getByRole("tab", { name: "Shot" })).not.toBeFocused();
});

test("leaving the Shot tab stops measuring", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Shot" }).click();
  await page.getByRole("button", { name: "Measure a distance" }).click();
  await expect(page.locator(".measure-surface")).toHaveCount(1);
  await page.getByRole("tab", { name: "Balls" }).click();
  await expect(page.locator(".measure-surface")).toHaveCount(0);
  await page.getByRole("tab", { name: "Shot" }).click();
  await expect(page.getByRole("button", { name: "Measure a distance" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
});

test("the space bar on a focused tab panel does not play the shot", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Balls" }).click();
  await page.getByRole("button", { name: "9-ball rack" }).click();
  await page.getByRole("banner").getByRole("button", { name: "Add a shot" }).click();
  await page.getByRole("tabpanel", { name: "Shot" }).focus();
  await page.keyboard.press(" ");
  await expect(page.getByRole("button", { name: /Play shot/ })).toBeVisible();
  await expect(page.locator("[data-playback-ball]")).toHaveCount(0);
});

test("the chosen tab is remembered for the next visit", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Plan" }).click();
  await page.reload();
  expect(await selectedTab(page)).toBe("Plan");
  await expect(page.getByRole("tabpanel", { name: "Plan" })).toBeVisible();

  // A stored value that is not a tab is ignored.
  await page.evaluate(() => {
    localStorage.setItem("baize.panelTab", "settings");
  });
  await page.reload();
  expect(await selectedTab(page)).toBe("Balls");
});

test("Add a shot opens the Shot tab", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Balls" }).click();
  await page.getByRole("button", { name: "9-ball rack" }).click();
  await page.getByRole("banner").getByRole("button", { name: "Add a shot" }).click();
  expect(await selectedTab(page)).toBe("Shot");
  await expect(page.locator("#shot-angle")).toBeVisible();
});

test("the diagram's problems stay in view whatever tab is open", async ({ page }) => {
  const base = newDoc("pool-9@1");
  const doc = setShot(
    {
      ...base,
      balls: [
        { id: "c", kind: "cue", x: 0.6, y: 0.6 },
        { id: "b1", kind: "1", x: 0.6, y: 0.61 },
      ],
    },
    { aimAngleRad: Math.PI / 2, speedMps: 2 },
  );
  await page.goto(`/${await docToHash(doc)}`);
  const alert = page.getByRole("alert").filter({ hasText: "Two balls overlap" });
  for (const name of TABS) {
    await page.getByRole("tab", { name }).click();
    await expect(alert, name).toBeVisible();
  }
});

test("Share copies the link and opens a popover; Escape closes it", async ({ page }) => {
  await page.goto("/");
  const share = page.getByRole("button", { name: "Share" });
  await expect(share).toHaveAttribute("aria-expanded", "false");
  await share.click();
  await expect(share).toHaveAttribute("aria-expanded", "true");
  await expect.poll(() => page.url()).toContain("#v3.");
  await expect(page.getByRole("button", { name: "Copy link" })).toBeVisible();
  await expect(page.getByLabel("Link")).toHaveValue(/#v3\./);
  await page.getByRole("button", { name: "Copy link" }).focus();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Copy link" })).toHaveCount(0);
  await expect(share).toBeFocused();
});

test.describe("on a phone with a touch screen", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("every control is a 44 px target and the playback controls fit", async ({ page }) => {
    await page.goto("/");
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
    await page.getByRole("tab", { name: "Balls" }).tap();
    await page.getByRole("button", { name: "9-ball rack" }).tap();
    await page.getByRole("banner").getByRole("button", { name: "Add a shot" }).tap();

    // Every tab's panel, one at a time (a hidden panel's controls have no size to measure).
    for (const name of TABS) {
      await page.getByRole("tab", { name }).tap();
      await expect(page.getByRole("tabpanel", { name, exact: true })).toBeVisible();
      const small = await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            ".tab-panel:not([hidden]) :is(button, input, select, textarea)",
          ),
        ]
          .map((e) => {
            // A checkbox or radio button is tapped through its label, which is the target.
            const box = e instanceof HTMLInputElement && /^(checkbox|radio)$/.test(e.type);
            const target = (box ? (e.closest("label") ?? e.labels?.[0]) : null) ?? e;
            return {
              name:
                e.getAttribute("aria-label") ??
                (e instanceof HTMLInputElement ? e.labels?.[0]?.textContent : null) ??
                e.textContent,
              r: target.getBoundingClientRect(),
            };
          })
          // Visually hidden inputs (a file chooser behind its button) are not targets.
          .filter(({ r }) => r.width > 1 && (r.height < 43.5 || r.width < 43.5))
          .map(({ name }) => name),
      );
      expect(small, `${name} tab`).toEqual([]);
    }

    await page.getByRole("button", { name: /Play shot/ }).tap();
    await expect(page.getByRole("button", { name: "Back to setup" })).toBeVisible();
    const small = await page.evaluate(() =>
      [...document.querySelectorAll(".top-bar button, .tab-strip button")]
        .map((e) => ({
          name: e.getAttribute("aria-label") ?? e.textContent,
          r: e.getBoundingClientRect(),
        }))
        .filter(({ r }) => r.width > 0 && (r.height < 43.5 || r.width < 43.5))
        .map(({ name }) => name),
    );
    expect(small).toEqual([]);
    const outside = await page.evaluate(
      () =>
        [...document.querySelectorAll(".top-bar button, .top-bar input")].filter((e) => {
          const r = e.getBoundingClientRect();
          return r.width > 0 && (r.right > innerWidth + 0.5 || r.left < -0.5);
        }).length,
    );
    expect(outside).toBe(0);
    // The short Continue button keeps its full name.
    await expect(page.getByRole("button", { name: "Continue from result" })).toBeVisible();
  });
});

/** Checks one open tab at a short size: the panel has room and nothing sticks out of it. */
async function shortScreenProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const problems: string[] = [];
    const body = document.querySelector(".side-panel-body")?.getBoundingClientRect();
    if (!body || body.height < 150) problems.push(`panel body ${String(body?.height)} px tall`);
    const panel = document.querySelector(".side-panel")?.getBoundingClientRect();
    if (!panel) return ["no panel"];
    const name = (e: Element) => (e.getAttribute("aria-label") ?? e.textContent ?? "").trim();
    for (const e of document.querySelectorAll(
      ".tab-strip button, .tab-panel:not([hidden]) :is(button, input, select, textarea)",
    )) {
      const r = e.getBoundingClientRect();
      if (r.width <= 1) continue;
      if (r.left < panel.left - 0.5 || r.right > panel.right + 0.5) {
        problems.push(`outside the panel: ${name(e)}`);
      }
      // A label cut off inside its button (the tab strip's labels are checked by position).
      if (e instanceof HTMLButtonElement && e.scrollWidth > e.clientWidth + 1) {
        problems.push(`cut off: ${name(e)}`);
      }
    }
    // The top bar's controls never overlap one another (playback running under Share).
    const bar = [...document.querySelectorAll(".top-bar button, .top-bar input")]
      .map((e) => ({ e, r: e.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0);
    for (const [i, a] of bar.entries()) {
      for (const b of bar.slice(i + 1)) {
        if (a.e.contains(b.e) || b.e.contains(a.e)) continue;
        const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
        const y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (x > 0.5 && y > 0.5) problems.push(`overlap: ${name(a.e)} / ${name(b.e)}`);
      }
    }
    return problems;
  });
}

test.describe("on a phone on its side", () => {
  test.use({ viewport: { width: 667, height: 375 }, hasTouch: true, isMobile: true });

  test("the panel is beside the table, every tab fits and is a 44 px target", async ({ page }) => {
    await page.goto("/");
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
    await page.getByRole("tab", { name: "Balls" }).tap();
    await page.getByRole("button", { name: "9-ball rack" }).tap();
    await page.getByRole("banner").getByRole("button", { name: "Add a shot" }).tap();
    for (const name of TABS) {
      await page.getByRole("tab", { name }).tap();
      await expect(page.getByRole("tabpanel", { name, exact: true })).toBeVisible();
      expect(await shortScreenProblems(page), name).toEqual([]);
    }
    const small = await page.evaluate(() =>
      [...document.querySelectorAll(".top-bar button, .tab-strip button")]
        .map((e) => ({
          name: e.getAttribute("aria-label") ?? e.textContent,
          r: e.getBoundingClientRect(),
        }))
        .filter(({ r }) => r.width > 0 && (r.height < 43.5 || r.width < 43.5))
        .map(({ name }) => name),
    );
    expect(small).toEqual([]);
    // Share is an icon here and keeps its name.
    await expect(page.getByRole("banner").getByRole("button", { name: "Share" })).toBeVisible();
    // The page itself does not scroll: the table stays in view.
    await expect(page.locator("svg.table-view")).toBeInViewport({ ratio: 1 });
  });
});

for (const [width, height] of [
  [1440, 900],
  [1024, 768],
  [768, 1024],
  [390, 844],
  // Small phones held upright.
  [375, 667],
  [360, 640],
  // A phone on its side, and a small one.
  [844, 390],
  [667, 375],
  // Laptops at 200% zoom: 1366 by 768 and 1920 by 1080 screens, less the browser's own bars.
  [683, 330],
  [960, 470],
] as const) {
  test(`at ${String(width)} by ${String(height)} nothing scrolls sideways or overlaps`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await page.getByRole("tab", { name: "Balls" }).click();
    await page.getByRole("button", { name: "9-ball rack" }).click();
    await page.getByRole("banner").getByRole("button", { name: "Add a shot" }).click();
    for (const name of TABS) {
      await page.getByRole("tab", { name }).click();
      const box = await page.evaluate(() => {
        const rect = (sel: string) => {
          const r = document.querySelector(sel)?.getBoundingClientRect();
          return r ? { top: r.top, bottom: r.bottom, left: r.left, right: r.right } : undefined;
        };
        const doc = document.documentElement;
        return {
          scrollWidth: doc.scrollWidth,
          clientWidth: doc.clientWidth,
          scrollHeight: doc.scrollHeight,
          clientHeight: doc.clientHeight,
          bar: rect(".top-bar"),
          table: rect("svg.table-view"),
          panel: rect(".side-panel"),
          tabs: rect(".tab-strip"),
          // Every control in the top bar inside the window.
          barOverflow: [...document.querySelectorAll(".top-bar button, .top-bar input")]
            .map((e) => e.getBoundingClientRect())
            .filter((r) => r.width > 0 && (r.right > window.innerWidth + 0.5 || r.left < -0.5))
            .length,
        };
      });
      expect(box.scrollWidth, name).toBe(box.clientWidth);
      expect(box.scrollHeight, name).toBe(box.clientHeight);
      expect(box.barOverflow, name).toBe(0);
      const { bar, table, panel, tabs } = box;
      if (!bar || !table || !panel || !tabs) throw new Error("missing part of the shell");
      expect(table.top).toBeGreaterThanOrEqual(bar.bottom - 0.5);
      expect(panel.top).toBeGreaterThanOrEqual(bar.bottom - 0.5);
      expect(panel.right).toBeLessThanOrEqual(width + 0.5);
      if (width < 800 && height > width) {
        // A phone held upright: the table on top at the full width, the tabs under it.
        expect(table.right - table.left).toBeGreaterThan(width - 40);
        expect(tabs.top).toBeGreaterThanOrEqual(table.bottom - 0.5);
      } else {
        // The table beside the panel, even when the window is narrow but short.
        expect(table.right).toBeLessThanOrEqual(panel.left + 0.5);
      }
      if (height < 600) expect(await shortScreenProblems(page), name).toEqual([]);
    }
  });
}
