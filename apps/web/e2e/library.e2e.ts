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
  await page.getByRole("button", { name: "Show the tips" }).click();
  await expect(page.getByText("New to Baize?")).toBeVisible();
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
  await expect(page.getByRole("button", { name: "Open Position for the 9" })).toBeVisible();
});
