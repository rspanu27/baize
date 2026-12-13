import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

/**
 * The Phase 2 acceptance flow: set up a custom table, build a coaching diagram on it, play
 * the shot, share it, and reopen the link to find the same diagram.
 */

/** What a diagram looks like on screen, for comparing two pages. */
async function snapshot(page: Page) {
  return page.evaluate(() => {
    const svg = document.querySelector("svg.table-view");
    return {
      viewBox: svg?.getAttribute("viewBox"),
      balls: [...document.querySelectorAll("[data-ball-id]")].map((b) => [
        b.getAttribute("data-kind"),
        b.getAttribute("transform"),
      ]),
      paths: [...document.querySelectorAll("[data-path] path")].map((p) => p.getAttribute("d")),
      measures: document.querySelectorAll("[data-measure]").length,
      angle: document.querySelector<HTMLInputElement>("#shot-angle")?.value,
    };
  });
}

test("custom table, diagram, play, share, reopen identical", async ({ page, browser }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto("/");
  // Table, ball set, cloth and units are in the Table tab.
  await page.getByRole("tab", { name: "Table" }).click();
  await page.getByRole("button", { name: "Metric" }).click();

  // A custom table, a little over two metres long.
  const before = await page.locator("svg.table-view").getAttribute("viewBox");
  // The table chooser (the Table tab's panel is labelled "Table" too).
  await page.getByRole("combobox", { name: "Table", exact: true }).selectOption("custom");
  const length = page.getByLabel("Length", { exact: true });
  await length.fill("2.1 m");
  await length.blur();
  const width = page.getByLabel("Width", { exact: true });
  await width.fill("1.05 m");
  await width.blur();
  await expect.poll(() => page.locator("svg.table-view").getAttribute("viewBox")).not.toBe(before);

  // Balls and a shot. "Add a shot" (in the top bar) opens the Shot tab.
  await page.getByRole("tab", { name: "Balls" }).click();
  await page.getByRole("button", { name: "9-ball rack" }).click();
  await expect(page.locator("[data-ball-id]")).toHaveCount(10);
  await page.getByRole("button", { name: "Add a shot" }).first().click();
  await expect(page.getByRole("button", { name: /Play shot/ })).toBeVisible();

  // Aim by dragging on the cloth: the angle follows the pointer.
  const box = await page.locator("svg.table-view").boundingBox();
  if (!box) throw new Error("no table");
  const angleBefore = await page.locator("#shot-angle").inputValue();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.25);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.42, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator("#shot-angle")).not.toHaveValue(angleBefore);
  await expect(page.locator("[data-path] path").first()).toBeAttached();

  // A measuring line.
  await page.getByRole("button", { name: "Measure a distance" }).click();
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.7);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.8, { steps: 3 });
  await page.mouse.up();
  await expect(page.locator("[data-measure]")).toHaveCount(1);
  await page.getByRole("button", { name: /Measuring/ }).click();

  // Play the shot: the table is still there, and the setup comes back.
  await page.getByRole("button", { name: /Play shot/ }).click();
  await expect(page.getByRole("button", { name: "Back to setup" })).toBeVisible();
  await expect(page.locator("[data-playback-ball]").first()).toBeAttached();
  await page.getByRole("button", { name: "Back to setup" }).click();
  await expect(page.locator("[data-ball-id]")).toHaveCount(10);

  // A playback does not come back with undo and redo: they return to the setup.
  await page.getByRole("button", { name: /Play shot/ }).click();
  await expect(page.getByRole("button", { name: "Back to setup" })).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(page.getByRole("button", { name: /Play shot/ })).toBeVisible();
  await expect(page.locator("[data-playback-ball]")).toHaveCount(0);

  // Save as SVG (Export tab): a self-contained picture without the editor's controls.
  await page.getByRole("tab", { name: "Export" }).click();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download SVG" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^baize-.*\.svg$/);
  const svg = await readFile(await download.path(), "utf8");
  expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
  expect(svg).toContain("physics v2");
  expect(svg).toMatch(/width="2000"/);
  expect(svg).not.toMatch(/class=|tabindex=|role="slider"/);
  // Ten balls, each with its outline, and the measuring label keeps its halo.
  expect(svg.match(/data-ball-id=/g)).toHaveLength(10);
  expect(svg).toMatch(/<text[^>]*stroke-width: 3\.5/);
  // The "table" theme's gradients travel with the file: no reference leaves it, and every
  // url(#x) and href="#x" has its id="x" in the same file.
  expect(svg).toContain("<radialGradient");
  expect(svg).not.toMatch(/url\((?!\s*(?:&quot;|"|')?#)/);
  const ids = new Set([...svg.matchAll(/\sid="([^"]*)"/g)].map((m) => m[1]));
  const refs = [
    ...[...svg.matchAll(/url\(\s*(?:&quot;|"|')?#([^"'&)\s]+)/g)].map((m) => m[1]),
    ...[...svg.matchAll(/\s(?:xlink:)?href="#([^"]+)"/g)].map((m) => m[1]),
  ];
  expect(refs.length).toBeGreaterThan(0);
  expect(refs.filter((ref) => !ids.has(ref))).toEqual([]);

  // Share, and open the link in a fresh browser context.
  // Share makes the link, copies it and shows it in its popover.
  await page.getByRole("button", { name: "Share" }).click();
  await expect.poll(() => page.url()).toContain("#v3.");
  await expect(page.getByRole("button", { name: "Copy link" })).toBeVisible();
  const original = await snapshot(page);

  const context = await browser.newContext();
  const reopened = await context.newPage();
  reopened.on("pageerror", (e) => errors.push(e.message));
  await reopened.goto(page.url());
  await expect(reopened.locator("[data-ball-id]")).toHaveCount(10);
  await expect(reopened.locator("[data-measure]")).toHaveCount(1);
  expect(await snapshot(reopened)).toEqual(original);
  await context.close();

  expect(errors).toEqual([]);
});

/** How many balls of each kind are on the table. */
async function kindCounts(page: Page): Promise<Record<string, number>> {
  return page.evaluate(() => {
    const out: Record<string, number> = {};
    for (const b of document.querySelectorAll("svg.table-view [data-ball-id]")) {
      const k = b.getAttribute("data-kind") ?? "";
      out[k] = (out[k] ?? 0) + 1;
    }
    return out;
  });
}

const NUMBERED = Object.fromEntries([
  ["cue", 1],
  ...Array.from({ length: 15 }, (_, i) => [String(i + 1), 1]),
]) as Record<string, number>;

test("ball style: either style on any pool table, one undo step, kept in links", async ({
  page,
  browser,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const style = (p: Page) => p.getByRole("group", { name: "Ball style" });

  // A UK table starts with reds and yellows.
  await page.goto("/");
  await page.getByRole("tab", { name: "Table" }).click();
  await page.getByRole("combobox", { name: "Table", exact: true }).selectOption("blackball-7@1");
  await expect(style(page).getByRole("button", { name: "Reds and yellows" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByRole("tab", { name: "Balls" }).click();
  await page.getByRole("button", { name: "Blackball rack" }).click();
  await expect(page.locator("svg.table-view [data-ball-id]")).toHaveCount(16);
  expect(await kindCounts(page)).toEqual({ cue: 1, red: 7, yellow: 7, black: 1 });
  const places = await page
    .locator("svg.table-view [data-ball-id]")
    .evaluateAll((bs) => bs.map((b) => b.getAttribute("transform")));

  // Spots and stripes: the same rack, numbered, in the same places.
  await page.getByRole("tab", { name: "Table" }).click();
  await style(page).getByRole("button", { name: "Spots and stripes" }).click();
  await expect(style(page).getByRole("button", { name: "Spots and stripes" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByText("This table usually has reds and yellows.")).toBeVisible();
  await expect.poll(() => kindCounts(page)).toEqual(NUMBERED);
  expect(
    await page
      .locator("svg.table-view [data-ball-id]")
      .evaluateAll((bs) => bs.map((b) => b.getAttribute("transform"))),
  ).toEqual(places);

  // One undo step back to reds and yellows, and redo again.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => kindCounts(page)).toEqual({ cue: 1, red: 7, yellow: 7, black: 1 });
  await page.getByRole("button", { name: "Redo" }).click();
  await expect.poll(() => kindCounts(page)).toEqual(NUMBERED);

  // The link keeps the choice.
  await page.getByRole("button", { name: "Share" }).click();
  await expect.poll(() => page.url()).toContain("#v3.");
  const context = await browser.newContext();
  const reopened = await context.newPage();
  reopened.on("pageerror", (e) => errors.push(e.message));
  await reopened.goto(page.url());
  await expect(reopened.locator("svg.table-view [data-ball-id]")).toHaveCount(16);
  expect(await kindCounts(reopened)).toEqual(NUMBERED);
  await reopened.getByRole("tab", { name: "Table" }).click();
  await expect(style(reopened).getByRole("button", { name: "Spots and stripes" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // A link made before ball styles existed opens as it always did.
  const v2 = {
    t: "blackball-7@1",
    s: "blackball-51@1",
    k: { c: "#1f6b3a", k: "medium" },
    b: [
      ["b1", "cue", 45720, 40000],
      ["b2", "red", 40000, 120000],
      ["b3", "yellow", 55000, 125000],
    ],
  };
  const v2Link = `v2.u.${Buffer.from(JSON.stringify(v2)).toString("base64url")}`;
  await reopened.goto(`/#${v2Link}`);
  await reopened.reload();
  await expect(reopened.locator("svg.table-view [data-ball-id]")).toHaveCount(3);
  expect(await kindCounts(reopened)).toEqual({ cue: 1, red: 1, yellow: 1 });
  await reopened.getByRole("tab", { name: "Table" }).click();
  await expect(style(reopened).getByRole("button", { name: "Reds and yellows" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await context.close();

  // A 9 ft pool table starts with spots and stripes and can take reds and yellows; the racks
  // follow, and the exported picture has the reds.
  await page.getByRole("combobox", { name: "Table", exact: true }).selectOption("pool-9@1");
  await expect(style(page).getByRole("button", { name: "Spots and stripes" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await style(page).getByRole("button", { name: "Reds and yellows" }).click();
  await page.getByRole("tab", { name: "Balls" }).click();
  await expect(page.getByRole("button", { name: "9-ball rack" })).toHaveCount(0);
  await page.getByRole("button", { name: "8-ball rack" }).click();
  await expect.poll(() => kindCounts(page)).toEqual({ cue: 1, red: 7, yellow: 7, black: 1 });
  await page.getByRole("tab", { name: "Export" }).click();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download SVG" }).click();
  const svg = await readFile(await (await downloading).path(), "utf8");
  expect(svg.match(/data-kind="red"/g)).toHaveLength(7);
  expect(svg.match(/data-kind="yellow"/g)).toHaveLength(7);

  expect(errors).toEqual([]);
});

/** Each ball's kind and centre on screen, in drawing units. */
async function ballCentres(page: Page): Promise<[string, number, number][]> {
  return page.locator("svg.table-view [data-ball-id]").evaluateAll((bs) =>
    bs.map((b) => {
      const m = /translate\(([-\d.e]+) ([-\d.e]+)\)/.exec(b.getAttribute("transform") ?? "");
      return [b.getAttribute("data-kind") ?? "", Number(m?.[1]), Number(m?.[2])] as [
        string,
        number,
        number,
      ];
    }),
  );
}

test("a rack stays the same rack when the table changes size", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  const table = page.getByRole("combobox", { name: "Table", exact: true });

  for (const [from, to, rack, count] of [
    ["pool-9@1", "pool-7@1", "8-ball rack", 16],
    ["pool-7@1", "pool-9@1", "9-ball rack", 10],
    ["blackball-7@1", "blackball-6@1", "Blackball rack", 16],
  ] as const) {
    await page.getByRole("tab", { name: "Table" }).click();
    await table.selectOption(from);
    await page.getByRole("tab", { name: "Balls" }).click();
    await page.getByRole("button", { name: rack }).click();
    await expect(page.locator("svg.table-view [data-ball-id]")).toHaveCount(count);

    // Change the table: the rack is carried over...
    await page.getByRole("tab", { name: "Table" }).click();
    await table.selectOption(to);
    await expect(page.locator("svg.table-view [data-ball-id]")).toHaveCount(count);
    const carried = await ballCentres(page);

    // ...and is exactly where the new table's own rack goes.
    await page.getByRole("tab", { name: "Balls" }).click();
    await page.getByRole("button", { name: rack }).click();
    const fresh = await ballCentres(page);
    expect(carried.map((b) => b[0])).toEqual(fresh.map((b) => b[0]));
    carried.forEach(([kind, x, y], i) => {
      expect(Math.abs(x - fresh[i]![1]), `${from} to ${to}: ${kind} x`).toBeLessThan(1e-6);
      expect(Math.abs(y - fresh[i]![2]), `${from} to ${to}: ${kind} y`).toBeLessThan(1e-6);
    });
  }
  expect(errors).toEqual([]);
});

test("other balls' paths only with 'Show every ball's path'; stop rings in ball colours", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.getByRole("tab", { name: "Balls" }).click();
  await page.getByRole("button", { name: "9-ball rack" }).click();
  // The default shot goes straight up the table into the rack.
  await page.getByRole("button", { name: "Add a shot" }).first().click();
  await expect(page.locator("[data-path]").first()).toBeAttached();

  // Unticked: only the cue ball and the ball it hits have paths; the rest show where they stop.
  const showAll = page.getByRole("checkbox", { name: "Show every ball's path" });
  await expect(showAll).not.toBeChecked();
  await expect(page.locator('[data-path][data-role="other"]')).toHaveCount(0);
  await expect(page.locator("[data-path]")).toHaveCount(2);
  const rings = page.locator("[data-final]");
  expect(await rings.count()).toBeGreaterThan(2);
  const colours = await rings.evaluateAll((cs) => cs.map((c) => c.getAttribute("stroke")));
  // Each ring in its ball's colour: several colours, white only for the cue ball.
  expect(new Set(colours).size).toBeGreaterThan(2);
  expect(colours.filter((c) => c === "#ffffff").length).toBeLessThanOrEqual(1);

  // Ticked: every moving ball has its path.
  await showAll.check();
  expect(await page.locator('[data-path][data-role="other"]').count()).toBeGreaterThan(0);
  await showAll.uncheck();
  await expect(page.locator('[data-path][data-role="other"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("the page never scrolls and the panel does", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/");
  await page.getByRole("tab", { name: "Balls" }).click();
  await page.getByRole("button", { name: "9-ball rack" }).click();
  // The longest tab: its panel scrolls on its own.
  await page.getByRole("tab", { name: "Table" }).click();
  const sizes = await page.evaluate(() => {
    const panel = document.querySelector(".side-panel-body");
    const table = document.querySelector("svg.table-view")?.getBoundingClientRect();
    return {
      page: document.documentElement.scrollHeight,
      window: window.innerHeight,
      panelScrolls: panel ? panel.scrollHeight > panel.clientHeight : false,
      tableBottom: table?.bottom ?? 0,
      tableWidth: table?.width ?? 0,
    };
  });
  expect(sizes.page).toBe(sizes.window);
  expect(sizes.panelScrolls).toBe(true);
  expect(sizes.tableBottom).toBeLessThan(sizes.window);
  expect(sizes.tableWidth).toBeGreaterThan(300);
});
