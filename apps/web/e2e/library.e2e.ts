import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

/** My diagrams (task 9.2) and the first visit (task 9.3). */

const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });

/** Where every ball and path is, as drawn. */
const drawing = (page: Page) =>
  page.evaluate(() => ({
    balls: [...document.querySelectorAll("[data-ball-id]")].map((b) => b.getAttribute("transform")),
    paths: [...document.querySelectorAll("[data-path] path")].map((p) => p.getAttribute("d")),
  }));

test("a first visit offers an example, once", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("[data-ball-id]")).toHaveCount(0);
  await page.getByRole("button", { name: "Show me an example" }).click();
  await expect(page.locator("[data-ball-id]")).toHaveCount(3);
  await expect(page.getByRole("button", { name: /Play shot/ })).toBeVisible();
  // One undo step.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator("[data-ball-id]")).toHaveCount(0);
  await page.getByRole("button", { name: "Got it" }).click();
  await page.reload();
  await expect(page.locator("svg.table-view")).toBeVisible();
  await expect(page.getByText("New to Baize?")).toHaveCount(0);
  // It can be asked for again.
  // It can be asked for from the foot of any tab, and is brought into view.
  await tab(page, "Save").click();
  await page.getByRole("button", { name: "Show the tips" }).click();
  await expect(page.getByRole("heading", { name: "Try these" })).toBeInViewport();
  await expect(page.locator(".welcome-focus")).toBeFocused();
  await expect(page.getByText("The 3 drops")).toHaveCount(0);
  await page.getByRole("button", { name: "Got it" }).click();
  await expect(page.getByRole("tabpanel", { name: "Save" })).toBeFocused();
});

test("a link is opened without the card, and tips about the example go with it", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await page.getByRole("button", { name: "Show me an example" }).click();
  await expect(page.getByText("The 3 drops")).toBeVisible();
  await page.getByRole("banner").getByRole("button", { name: "Share" }).click();
  await expect(page.getByLabel("Link")).toHaveValue(/#v\d/);
  const link = await page.getByLabel("Link").inputValue();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByText("The 3 drops")).toHaveCount(0);

  const other = await (await context.browser()?.newContext())?.newPage();
  if (!other) throw new Error("no second browser");
  await other.goto(link);
  await expect(other.locator("[data-ball-id]")).toHaveCount(3);
  await expect(other.getByText("New to Baize?")).toHaveCount(0);
  await other.context().close();
});

test("after the tips the space bar plays the shot, as they say", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Show me an example" }).click();
  await page.getByRole("button", { name: "Got it" }).click();
  await expect(page.getByRole("button", { name: "Play shot" })).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
});

test("save, change, reopen after a reload, rename, delete and undo", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Show me an example" }).click();
  await page.getByRole("button", { name: "Got it" }).click();
  await tab(page, "Save").click();
  await page.getByLabel("Name", { exact: true }).fill("Two cushions");
  await page.getByRole("button", { name: "Save diagram" }).click();
  await expect(page.getByText("Saved as “Two cushions”.")).toBeVisible();
  // Saving again under the same name says that it replaces.
  await expect(page.getByRole("button", { name: "Replace “Two cushions”" })).toBeVisible();
  const saved = await drawing(page);
  expect(saved.paths.length).toBeGreaterThan(1);

  await page.reload();
  await expect(page.locator("[data-ball-id]")).toHaveCount(0);
  await tab(page, "Open").click();
  await page.getByRole("button", { name: "Open Two cushions" }).click();
  await expect(page.locator("[data-ball-id]")).toHaveCount(3);
  expect(await drawing(page)).toEqual(saved);

  await page.getByRole("button", { name: "Rename Two cushions" }).click();
  const box = page.getByLabel("New name for Two cushions");
  await expect(box).toBeFocused();
  await box.fill("Position for the 9");
  await box.press("Enter");
  await expect(page.getByRole("button", { name: "Rename Position for the 9" })).toBeFocused();

  await page.getByRole("button", { name: "Delete Position for the 9" }).click();
  await expect(page.getByText("Nothing saved yet.")).toBeVisible();
  await page.getByRole("tabpanel").getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("button", { name: "Open Position for the 9" })).toBeFocused();
});

test("saving never offers to replace a diagram that is not on the table, and can be undone", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Show me an example" }).click();
  await page.getByRole("button", { name: "Got it" }).click();
  await tab(page, "Save").click();
  const name = page.getByLabel("Name", { exact: true });
  await name.fill("A");
  await page.getByRole("button", { name: "Save diagram" }).click();
  await expect(page.getByRole("button", { name: "Replace “A”" })).toBeVisible();

  // Renamed in the list: saving follows it.
  await tab(page, "Open").click();
  await page.getByRole("button", { name: "Rename A" }).click();
  await page.getByLabel("New name for A").fill("Z");
  await page.keyboard.press("Enter");
  await tab(page, "Save").click();
  await expect(page.getByRole("button", { name: "Replace “Z”" })).toBeVisible();

  // Another diagram on the table: nothing is offered for replacing.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("button", { name: "Save diagram" })).toBeVisible();
  await expect(name).toHaveValue("");

  // Typed on purpose, it replaces, and Undo brings back what was there.
  await name.fill("z");
  await page.getByRole("button", { name: "Replace “Z”" }).click();
  await page.getByRole("button", { name: "Undo replacing" }).click();
  await expect(page.getByText("“Z” is as it was.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save diagram" })).toBeFocused();
  await tab(page, "Open").click();
  await page.getByRole("button", { name: "Open Z" }).click();
  await expect(page.locator("[data-ball-id]")).toHaveCount(3);
});

test("two diagrams deleted one after the other: Undo has the focus each time", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Skip" }).click();
  await tab(page, "Save").click();
  for (const name of ["One", "Two"]) {
    await page.getByLabel("Name", { exact: true }).fill(name);
    await page.getByRole("button", { name: "Save diagram" }).click();
    await expect(page.getByText(`Saved as “${name}”.`)).toBeVisible();
  }
  await tab(page, "Open").click();
  const undo = page.getByRole("tabpanel").getByRole("button", { name: "Undo" });
  for (const name of ["One", "Two"]) {
    await page.getByRole("button", { name: `Delete ${name}` }).click();
    await expect(undo).toBeFocused();
  }
  await undo.click();
  await expect(page.getByRole("button", { name: "Open Two" })).toBeFocused();
});
