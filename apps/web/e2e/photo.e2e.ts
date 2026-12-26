import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { MODEL_PATHNAME, isDetectorFile } from "./detectorFiles";
import { loadFonts } from "./fonts";

/**
 * A synthetic photo made inside the page: grey floor, brown rail, a green cloth with pockets seen in
 * perspective with all four corners well inside the picture, and four coloured discs on it.
 */
async function syntheticPhoto(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(async () => {
    const w = 1200;
    const h = 800;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    ctx.fillStyle = "#77736d";
    ctx.fillRect(0, 0, w, h);
    const quad = (pts: number[][], colour: string) => {
      ctx.fillStyle = colour;
      ctx.beginPath();
      pts.forEach(([x, y], i) => {
        if (i === 0) ctx.moveTo(x as number, y as number);
        else ctx.lineTo(x as number, y as number);
      });
      ctx.closePath();
      ctx.fill();
    };
    // Rail, then cloth: the baulk end is the wide, lower edge.
    quad(
      [
        [120, 735],
        [1080, 735],
        [830, 75],
        [370, 75],
      ],
      "#4a2f1c",
    );
    quad(
      [
        [190, 700],
        [1010, 700],
        [790, 110],
        [410, 110],
      ],
      "#1c7c4a",
    );
    const disc = (x: number, y: number, r: number, colour: string) => {
      ctx.fillStyle = colour;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    };
    // The six pockets, without which the table finder takes this for a plain green rectangle.
    for (const [x, y, r] of [
      [196, 696, 30],
      [1004, 696, 30],
      [340, 296, 18],
      [860, 296, 18],
      [412, 112, 14],
      [788, 112, 14],
    ] as const) {
      disc(x, y, r, "#0b0b0b");
    }
    disc(600, 600, 16, "#fbfaf2");
    disc(560, 360, 12, "#f2c200");
    disc(650, 300, 11, "#c0261d");
    disc(610, 200, 10, "#141414");
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, "image/png");
    });
    if (!blob) throw new Error("no png");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    for (const b of bytes) binary += String.fromCharCode(b);
    return btoa(binary);
  });
  return Buffer.from(base64, "base64");
}

async function openReview(page: Page) {
  await page.goto("/");
  // The photo entry is in the Open tab.
  await page.getByRole("tab", { name: "Open" }).click();
  const png = await syntheticPhoto(page);
  await page.getByLabel("Photo of the table").setInputFiles({
    name: "table.png",
    mimeType: "image/png",
    buffer: png,
  });
  const dialog = page.getByRole("dialog", { name: "Check the photo" });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  return dialog;
}

test("import from a photo: review, confirm, undo, and nothing leaves the page", async ({
  page,
}) => {
  const requests: { url: string; method: string; body: boolean; type: string }[] = [];
  const framesSent: number[] = [];
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.getByRole("tab", { name: "Open" }).click();
  const png = await syntheticPhoto(page);
  await loadFonts(page);
  // Everything from here on is watched: choosing the photo, reviewing it, confirming.
  // On the context, so that requests made by the analysis worker are seen too.
  page.context().on("request", (r) =>
    requests.push({
      url: r.url(),
      method: r.method(),
      body: r.postDataBuffer() !== null,
      type: r.resourceType(),
    }),
  );
  page.on("websocket", (ws) => {
    ws.on("framesent", (f) => framesSent.push(f.payload.length));
  });

  await expect(page.getByText("The photo stays on this device.")).toBeVisible();
  await page.getByLabel("Photo of the table").setInputFiles({
    name: "table.png",
    mimeType: "image/png",
    buffer: png,
  });
  const dialog = page.getByRole("dialog", { name: "Check the photo" });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  await expect(dialog.getByRole("button", { name: "Baulk left" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Top right" })).toBeVisible();
  await expect(dialog.getByRole("status").first()).toContainText(/\d+ balls? found/);
  // The trained detector found them (on the CPU here: the test browser has no GPU), and the
  // trained namer named them.
  await expect(dialog).toHaveAttribute("data-ball-finder", "detector/wasm+namer");
  const summary = (await dialog.locator(".photo-summary").textContent()) ?? "";
  expect(Number(/^(\d+) ball/.exec(summary)?.[1])).toBeGreaterThan(0);

  await dialog.getByRole("button", { name: "Use these balls" }).click();
  await expect(dialog).toBeHidden();
  const balls = page.locator("[data-ball-id]");
  expect(await balls.count()).toBeGreaterThan(0);
  await expect(page.getByRole("button", { name: "Import from photo" })).toBeFocused();

  // One Undo removes them all.
  await page.getByRole("button", { name: /Undo/ }).click();
  await expect(balls).toHaveCount(0);

  // Nothing was sent. The only requests allowed are the page fetching its own code for the
  // analysis worker, and the worker fetching the ball detector's model and ONNX Runtime's
  // WebAssembly: GET, no body, this site, a script (or those two files by name), a short path
  // and at most a short plain query (the dev server adds ones such as
  // "?worker_file&type=module"). Anything that could carry the photo, in a body or in a URL,
  // fails, and so does any sizeable message on a WebSocket (the dev server keeps one open for
  // reloading). No image data was stored, and the link carries none.
  const origin = new URL(page.url()).origin;
  const sent = requests.filter((r) => {
    if (r.url.startsWith("blob:") || r.url.startsWith("data:")) return false;
    const url = new URL(r.url);
    const ownCode =
      r.method === "GET" &&
      !r.body &&
      url.origin === origin &&
      (r.type === "script" || isDetectorFile(url.pathname)) &&
      r.url.length <= 300 &&
      /^(\?[\w=&.-]{0,40})?$/.test(url.search);
    return !ownCode;
  });
  expect(sent).toEqual([]);
  // The watch does see the worker's requests: the model was fetched by it.
  expect(requests.some((r) => new URL(r.url).pathname === MODEL_PATHNAME)).toBe(true);
  expect(framesSent.filter((n) => n > 256)).toEqual([]);
  const stored = await page.evaluate(() => {
    const out: string[] = [];
    for (const store of [localStorage, sessionStorage]) {
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i) ?? "";
        out.push(k, store.getItem(k) ?? "");
      }
    }
    return out.join("\n");
  });
  expect(stored).not.toMatch(/data:image|blob:|iVBOR|widthPx/);
  expect(stored.length).toBeLessThan(20_000);
  const hash = new URL(page.url()).hash;
  expect(hash).not.toMatch(/data:image|blob:|iVBOR/);
  expect(hash.length).toBeLessThan(5_000);
  expect(errors).toEqual([]);
});

test("without the model, the hand-written ball finder is used", async ({ page }) => {
  // The model file is missing from the site: the import must still find the balls.
  await page
    .context()
    .route("**/models/ball-detector.onnx?v=*", (route) => route.fulfill({ status: 404, body: "" }));
  const dialog = await openReview(page);
  await expect(dialog).toHaveAttribute("data-ball-finder", "hand-written");
  await expect(dialog.getByRole("status").first()).toContainText(/\d+ balls? found/);
  const summary = (await dialog.locator(".photo-summary").textContent()) ?? "";
  expect(Number(/^(\d+) ball/.exec(summary)?.[1])).toBeGreaterThan(0);
});

test("without the model that names the balls, they are named by colour", async ({ page }) => {
  await page
    .context()
    .route("**/models/ball-namer.onnx?v=*", (route) => route.fulfill({ status: 404, body: "" }));
  const dialog = await openReview(page);
  await expect(dialog).toHaveAttribute("data-ball-finder", "detector/wasm");
  await expect(dialog.getByRole("status").first()).toContainText(/\d+ balls? found/);
});

test("a waiting run does not disturb a corner that is being dragged", async ({ page }) => {
  const dialog = await openReview(page);
  const handle = dialog.getByRole("button", { name: "Baulk left" });
  await expect(dialog.getByRole("status").first()).toContainText(/\d+ balls? found/);
  const runs = async () => Number(await dialog.getAttribute("data-runs"));
  const before = await runs();
  // An arrow key asks for a new run a moment later; the drag starts before that.
  await handle.focus();
  await page.keyboard.press("ArrowLeft");
  // The handle itself: its box as a whole takes in the label beside it.
  const box = await handle.locator("circle").last().boundingBox();
  if (!box) throw new Error("no handle");
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 12, y + 6, { steps: 3 });
  // Longer than the wait after a key and a run together.
  await page.waitForTimeout(2_500);
  expect(await runs()).toBe(before);
  // Letting go starts the run.
  await page.mouse.up();
  await expect.poll(runs, { timeout: 20_000 }).toBe(before + 1);
  await expect(dialog.getByRole("status").first()).toContainText(/\d+ balls? found/);
});

test("cancel leaves the table unchanged", async ({ page }) => {
  const dialog = await openReview(page);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator("[data-ball-id]")).toHaveCount(0);

  // Escape cancels too, and the table is kept as it was.
  await page.getByRole("tab", { name: "Balls" }).click();
  await page.getByRole("button", { name: "9-ball rack" }).click();
  await expect(page.locator("[data-ball-id]")).toHaveCount(10);
  await page.getByRole("tab", { name: "Open" }).click();
  await page.getByLabel("Photo of the table").setInputFiles({
    name: "again.png",
    mimeType: "image/png",
    buffer: await syntheticPhoto(page),
  });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.locator("[data-ball-id]")).toHaveCount(10);
});

test("a corner can be moved, a ball changed and one added, and a bad file is explained", async ({
  page,
}) => {
  const dialog = await openReview(page);
  const handle = dialog.getByRole("button", { name: "Baulk left" });
  const before = await handle.getAttribute("transform");
  await handle.focus();
  await page.keyboard.press("Shift+ArrowLeft");
  await expect(handle).not.toHaveAttribute("transform", before ?? "");
  // The balls are found again for the new corner; edits are made after that.
  await expect(dialog).toHaveAttribute("data-runs", "1", { timeout: 30_000 });

  const ball = dialog.locator(".photo-ball").first();
  await ball.dispatchEvent("pointerdown", { bubbles: true });
  const select = dialog.getByLabel("Ball kind");
  await expect(select).toBeVisible();
  // A kind none of the drawn balls can be taken for.
  await select.selectOption("6");
  await expect(dialog.getByRole("button", { name: "6 ball" })).toBeVisible();
  await dialog.getByRole("button", { name: "Remove" }).click();
  await expect(dialog.getByRole("button", { name: "6 ball" })).toHaveCount(0);

  const placed = dialog.locator(".photo-ball");
  const countBefore = await placed.count();
  await dialog.getByLabel("Ball to add").selectOption("3");
  await dialog.getByRole("button", { name: "Add a ball" }).click();
  await dialog.locator("svg.photo-overlay").click({ position: { x: 300, y: 300 } });
  await expect(placed).toHaveCount(countBefore + 1);
  await expect(dialog.locator('.photo-ball[aria-pressed="true"]')).toHaveAccessibleName("3 ball");

  await dialog.getByRole("button", { name: "Use these balls" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator("[data-ball-id]").first()).toBeVisible();

  await page.getByLabel("Photo of the table").setInputFiles({
    name: "notes.png",
    mimeType: "image/png",
    buffer: Buffer.from("this is not a picture"),
  });
  await expect(page.getByRole("alert").filter({ hasText: "could not be read" })).toBeVisible();
});

test("on a small phone the two closing buttons stay in view while the controls scroll", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 560 });
  const dialog = await openReview(page);
  // Selecting a ball and starting to add one makes the controls taller than their share.
  await dialog.locator(".photo-ball").first().dispatchEvent("pointerdown", { bubbles: true });
  await dialog.getByRole("button", { name: "Add a ball" }).click();
  for (const name of ["Use these balls", "Cancel"]) {
    await expect(dialog.getByRole("button", { name })).toBeInViewport({ ratio: 1 });
  }
  const controls = dialog.locator(".photo-controls");
  await controls.evaluate((el) => el.scrollTo(0, 0));
  for (const name of ["Use these balls", "Cancel"]) {
    await expect(dialog.getByRole("button", { name })).toBeInViewport({ ratio: 1 });
  }
});

test("on a laptop at 200% zoom the photo stays beside the controls", async ({ page }) => {
  await page.setViewportSize({ width: 683, height: 330 });
  const dialog = await openReview(page);
  const frame = await dialog.locator(".photo-frame").boundingBox();
  const controls = await dialog.locator(".photo-controls").boundingBox();
  if (!frame || !controls) throw new Error("missing part of the review");
  expect(frame.x + frame.width).toBeLessThanOrEqual(controls.x + 0.5);
  expect(frame.height).toBeGreaterThan(200);
  for (const name of ["Use these balls", "Cancel"]) {
    await dialog.getByRole("button", { name }).scrollIntoViewIfNeeded();
    await expect(dialog.getByRole("button", { name })).toBeInViewport({ ratio: 1 });
  }
});
