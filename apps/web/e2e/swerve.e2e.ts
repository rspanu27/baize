import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

/** A raised cue with side bends the cue ball's path (task 3.10), and a link keeps it. */

const cuePath = (page: Page) =>
  page.locator("[data-path] path").first().getAttribute("d") as Promise<string>;

test("raising the cue bends the path, undo takes it back, and a link keeps the angle", async ({
  page,
  browser,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Show me an example" }).click();
  await page.getByRole("tab", { name: "Shot" }).click();
  const slider = page.getByLabel(/Cue angle/);
  await expect(slider).toHaveValue("0");
  const level = await cuePath(page);

  await slider.focus();
  for (let i = 0; i < 15; i++) await page.keyboard.press("ArrowRight");
  await expect(slider).toHaveValue("15");
  await expect(page.getByText("raised 15°")).toBeVisible();
  // The example is struck with right-hand side.
  await expect(page.getByText("The path bends to the right (swerve).")).toBeVisible();
  expect(await cuePath(page)).not.toBe(level);

  // Each press of a key is a step of its own.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(slider).toHaveValue("14");
  const bent = await cuePath(page);

  // The same diagram behind its link.
  await page.getByRole("button", { name: "Share" }).click();
  await expect.poll(() => page.url()).toContain("#v3.");
  const context = await browser.newContext();
  const reopened = await context.newPage();
  await reopened.goto(page.url());
  await reopened.getByRole("tab", { name: "Shot" }).click();
  await expect(reopened.getByLabel(/Cue angle/)).toHaveValue("14");
  expect(await cuePath(reopened)).toBe(bent);
  await context.close();
});
