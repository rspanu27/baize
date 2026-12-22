import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { loadFonts } from "./fonts";

/**
 * Task 9.4: the example shot saved as a video, wide and tall. The file is read back in the page:
 * its size and length are right, the 3 is on the table at the start and gone at the end, and
 * the cue ball ends where the editor's physics puts it.
 */
async function openSaveTab(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByRole("button", { name: "Show me an example" }).click();
  await page.getByRole("button", { name: "Got it" }).click();
  await page.getByRole("tab", { name: "Save" }).click();
}

/** Frames of a video as pictures, with the colour at some points (shares of the frame). */
async function look(page: Page, base64: string, times: number[], points: [number, number][]) {
  return page.evaluate(
    async ({ base64, times, points }) => {
      const mediaPath = "/src/video/media.ts";
      const m = (await import(mediaPath)) as typeof import("../src/video/media");
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const clip = await m.openClip(new Blob([bytes], { type: "video/mp4" }));
      const frames = [];
      for (const t of times) {
        const frame = await clip.frameAt(t);
        if (!frame) throw new Error(`no frame at ${String(t)}`);
        const canvas = document.createElement("canvas");
        canvas.width = clip.info.widthPx;
        canvas.height = clip.info.heightPx;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("no context");
        ctx.drawImage(frame.canvas, 0, 0);
        frames.push({
          png: canvas.toDataURL("image/png").slice(22),
          colours: points.map(([x, y]) => [
            ...ctx.getImageData(Math.round(x * canvas.width), Math.round(y * canvas.height), 1, 1)
              .data,
          ]),
        });
      }
      const info = { ...clip.info };
      clip.close();
      return { info, frames };
    },
    { base64, times, points },
  );
}

for (const [shape, button, line] of [
  ["wide", "Wide", "Solid"],
  ["tall", "Tall (phone)", "Dashed"],
] as const) {
  test(`the shot is saved as a ${shape} video, ${line.toLowerCase()} paths, and nothing is sent`, async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openSaveTab(page);
    await loadFonts(page);
    const sent: string[] = [];
    page.on("request", (r) => {
      const own = r.url().startsWith(new URL(page.url()).origin) || r.url().startsWith("blob:");
      if (!own || r.method() !== "GET") sent.push(r.url());
    });

    await page.getByRole("button", { name: line }).click();
    await page.getByRole("button", { name: button }).click();
    await page.getByRole("button", { name: "Make video" }).click();
    await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
    await expect(page.getByLabel("The video made")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByRole("button", { name: "Download video" })).toBeFocused();
    await expect(page.getByRole("button", { name: "Download video" })).toBeInViewport();
    const downloading = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download video" }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toMatch(/^baize-pool-9-ft.*\.mp4$/);
    const file = await readFile(await download.path());

    // Where the 3 starts, and where the cue ball stops, as shares of the frame.
    const where = await page.evaluate(async (shape) => {
      const load = (path: string): Promise<Record<string, unknown>> => import(path);
      const { exampleDoc } = (await load("/src/welcome/example.ts")) as never as {
        exampleDoc: typeof import("../src/welcome/example").exampleDoc;
      };
      const { simulationFor } = (await load("/src/sim/useSimulation.ts")) as never as {
        simulationFor: typeof import("../src/sim/useSimulation").simulationFor;
      };
      const { videoLayout } = (await load("/src/shotVideo/timeline.ts")) as never as {
        videoLayout: typeof import("../src/shotVideo/timeline").videoLayout;
      };
      const { makeViewTransform } = (await load("/src/view/transform.ts")) as never as {
        makeViewTransform: typeof import("../src/view/transform").makeViewTransform;
      };
      const { withCaptionBand } = (await load("/src/view/caption.ts")) as never as {
        withCaptionBand: typeof import("../src/view/caption").withCaptionBand;
      };
      const { RAIL_WIDTH_M } = (await load("/src/view/constants.ts")) as never as {
        RAIL_WIDTH_M: number;
      };
      const doc = exampleDoc();
      const { scene, outcome, paths } = simulationFor(doc);
      if (!scene || !outcome.result || !paths) throw new Error("no shot");
      const view = makeViewTransform(
        scene.table.playingArea,
        shape === "tall" ? "portrait" : "landscape",
      );
      const box = withCaptionBand(view.viewBox(RAIL_WIDTH_M), doc.style?.caption);
      const l = videoLayout(shape, box);
      const share = (p: { x: number; y: number } | undefined): [number, number] => {
        if (!p) throw new Error("no ball");
        const s = view.toScreen(p);
        return [
          (l.x + (s.x - box.x) * l.scale) / l.widthPx,
          (l.y + (s.y - box.y) * l.scale) / l.heightPx,
        ];
      };
      // Above and left of the 3's number, on its red.
      const three = doc.balls.find((b) => b.id === "b2");
      return {
        three: share(three && { x: three.x - 0.018, y: three.y }),
        // On the cue ball's path to the 3, well after it stopped sliding.
        leg: Array.from({ length: 80 }, (_, i) => {
          const hit = paths.marks.find((m) => m.firstContact)?.t ?? 0;
          const t = hit * (0.6 + (0.3 * i) / 80);
          const piece = paths.paths
            .find((p) => p.role === "cue")
            ?.pieces.find((p) => p.t0 <= t && t <= p.t1);
          if (!piece) throw new Error("no path");
          const u = (t - piece.t0) / (piece.t1 - piece.t0);
          const at = (k: "x" | "y") =>
            (1 - u) ** 2 * piece.from[k] +
            2 * u * (1 - u) * piece.control[k] +
            u ** 2 * piece.to[k];
          return share({ x: at("x"), y: at("y") });
        }),
        cueStop: share(paths.finals.find((f) => f.ballId === "b1")?.position),
        durationS: outcome.result.durationS,
        size: [l.widthPx, l.heightPx],
      };
    }, shape);

    const end = where.durationS + 0.6 + 1;
    const { info, frames } = await look(
      page,
      file.toString("base64"),
      [0.2, 2, end],
      [where.three, where.cueStop, ...where.leg],
    );
    mkdirSync("test-results/shot-video", { recursive: true });
    const { writeFile } = await import("node:fs/promises");
    for (const [i, f] of frames.entries()) {
      await writeFile(`test-results/shot-video/${shape}-${String(i)}.png`, f.png, "base64");
    }
    expect([info.widthPx, info.heightPx]).toEqual(where.size);
    expect(info.durationS).toBeCloseTo(where.durationS + 1.8, 1);

    const [start, , last] = frames;
    const red = (c: number[] | undefined) => (c?.[0] ?? 0) - (c?.[1] ?? 0) > 80;
    const white = (c: number[] | undefined) => c !== undefined && Math.min(...c.slice(0, 3)) > 180;
    expect(red(start?.colours[0]), "the 3 at the start").toBe(true);
    expect(white(start?.colours[1]), "no cue ball yet where it will stop").toBe(false);
    expect(white(last?.colours[1]), "the cue ball where it stops").toBe(true);
    const drawn = (last?.colours.slice(2) ?? []).filter(white).length;
    if (line === "Solid") expect(drawn, "an unbroken path").toBe(80);
    else {
      expect(drawn, "the dashes").toBeGreaterThan(20);
      expect(drawn, "the gaps between them").toBeLessThan(70);
    }
    expect(sent).toEqual([]);
    expect(errors).toEqual([]);

    // Any change to the diagram puts the video away, and the keyboard keeps its place.
    await page.getByRole("button", { name: "Download video" }).focus();
    await page.keyboard.press("Control+z");
    await expect(page.getByLabel("The video made")).toHaveCount(0);
    await expect(
      line === "Dashed"
        ? page.getByRole("button", { name: "Make video" })
        : page.getByRole("tabpanel", { name: "Save" }),
    ).toBeFocused();
    // Choosing the dashes was an undo step of its own; one more takes the example away.
    if (line === "Dashed") {
      await page.getByRole("button", { name: "Undo", exact: true }).click();
    }
    await expect(page.getByRole("button", { name: "Make video" })).toBeDisabled();
  });
}
