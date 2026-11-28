import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

/** The Look panel: theme, labels and caption change the drawing, and a caption is one undo step. */
test("look panel changes the diagram", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto("/");
  await page.getByRole("tab", { name: "Balls" }).click();
  await page.getByRole("button", { name: "9-ball rack" }).click();
  await expect(page.locator("[data-ball-id]")).toHaveCount(10);
  const svg = page.locator("svg.table-view");
  const before = await svg.getAttribute("viewBox");

  // The Look panel is in the Export tab; the theme is a segmented control.
  await page.getByRole("tab", { name: "Export" }).click();
  await page
    .getByRole("group", { name: "Theme" })
    .getByRole("button", { name: "Print (white)" })
    .click();
  await expect(
    page.getByRole("group", { name: "Theme" }).getByRole("button", { name: "Print (white)" }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(svg).toHaveAttribute("data-theme", "print");
  await expect(svg.locator("[data-sheet]")).toBeAttached();

  await page.getByLabel("Numbers on balls").uncheck();
  await expect(svg.locator("[data-ball-id] text")).toHaveCount(0);

  const caption = page.getByLabel("Caption");
  await caption.fill("Break shot");
  await expect(svg.locator("[data-caption] text")).toHaveText("Break shot");
  expect(await svg.getAttribute("viewBox")).not.toBe(before);
  await caption.blur();

  // The saved picture carries the theme's white sheet, the caption and the note.
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download SVG" }).click();
  const saved = await readFile(await (await downloading).path(), "utf8");
  expect(saved).toMatch(/<rect[^>]*data-sheet[^>]*fill[:=]\s*"?(#ffffff|rgb\(255, 255, 255\))/);
  expect(saved).toContain(">Break shot</text>");
  expect(saved).toContain("physics v2");
  expect(saved).not.toMatch(/class=|tabindex=/);

  // One undo removes the whole caption.
  await page.getByRole("button", { name: /Undo/ }).click();
  await expect(svg.locator("[data-caption]")).toHaveCount(0);
  expect(await svg.getAttribute("viewBox")).toBe(before);

  expect(errors).toEqual([]);
});
