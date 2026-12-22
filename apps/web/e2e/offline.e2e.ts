import { expect, test } from "@playwright/test";

/** The built site (playwright.config.ts starts it): the service worker is only in a build. */
const SITE = "http://localhost:5198/";

test("once visited, the editor opens and works with the network off", async ({ page, context }) => {
  await page.goto(SITE);
  // Installed and in charge of the page, which is when every file is stored.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve) => {
        navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true });
      });
    }
  });

  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("svg.table-view")).toBeVisible();
  await page.getByRole("tab", { name: "Balls" }).click();
  await page.getByRole("button", { name: "9-ball rack" }).click();
  await page.getByRole("button", { name: "Add a shot" }).first().click();
  await expect(page.locator("[data-path]").first()).toBeAttached();

  // Only the site's own files are stored, and the large ones only once they are used.
  const stored = await page.evaluate(async () => {
    const urls: string[] = [];
    for (const name of await caches.keys()) {
      for (const r of await (await caches.open(name)).keys()) urls.push(r.url);
    }
    return urls;
  });
  expect(stored.length).toBeGreaterThan(5);
  expect(stored.filter((u) => !u.startsWith(SITE))).toEqual([]);
  expect(stored.filter((u) => /\.(onnx|wasm|txt)$/.test(u))).toEqual([]);
});

test("the built page can be installed and has a preview for links", async ({ page, request }) => {
  await page.goto(SITE);
  const manifest = await page.locator('link[rel="manifest"]').getAttribute("href");
  const response = await request.get(new URL(manifest ?? "", SITE).href);
  expect(response.headers()["content-type"]).toContain("application/manifest+json");
  const picture = await page.locator('meta[property="og:image"]').getAttribute("content");
  const image = await request.get(new URL(picture ?? "", SITE).href);
  expect(image.headers()["content-type"]).toBe("image/png");
});
