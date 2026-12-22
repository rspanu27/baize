import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { VideoExportView, videoProblem } from "./VideoExport";
import type { VideoState } from "./VideoExport";

const view = (state: VideoState, hasShot = true, problem?: string): string =>
  renderToStaticMarkup(
    <VideoExportView
      hasShot={hasShot}
      problem={problem}
      shape="wide"
      rate={1}
      trails
      state={state}
      onShape={vi.fn()}
      onRate={vi.fn()}
      onTrails={vi.fn()}
      onMake={vi.fn()}
      onCancel={vi.fn()}
      onDownload={vi.fn()}
      onShare={vi.fn()}
    />,
  );

describe("VideoExportView", () => {
  test("without a shot the button is off and says what to do", () => {
    const html = view({ kind: "idle" }, false);
    expect(html).toMatch(/<button[^>]*disabled[^>]*>(?:(?!<\/button>).)*Make video/);
    expect(html).toContain("Add a shot to make a video of it.");
  });

  test("while it works: progress, Cancel, and settings that cannot be changed", () => {
    const html = view({ kind: "working", done: 30, total: 120 });
    expect(html).toMatch(
      /<progress[^>]*value="30"[^>]*max="120"|<progress[^>]*max="120"[^>]*value="30"/,
    );
    expect(html).toContain("Cancel");
    expect(html).not.toContain("Make video");
    expect(html).toMatch(/type="checkbox"[^>]*disabled/);
  });

  test("when ready: the video, a download, and sending it only where the device can", () => {
    const ready = {
      kind: "ready",
      url: "blob:x",
      widthPx: 1920,
      heightPx: 1080,
      summary: "8.3 s",
      canShare: false,
    } as const;
    expect(view(ready)).toContain('<video src="blob:x"');
    expect(view(ready)).toContain("Download video");
    expect(view(ready)).not.toContain("Send to an app");
    expect(view({ ...ready, canShare: true })).toContain("Send to an app");
  });

  test("a browser that cannot write video says so", () => {
    const html = view({ kind: "problem", text: "This browser cannot write video." });
    expect(html).toContain('role="alert"');
    expect(html).toContain("This browser cannot write video.");
  });
});

test("a shot that cannot be played says why, not that there is none", () => {
  const html = view({ kind: "idle" }, false, "Two balls overlap.");
  expect(html).toContain("Two balls overlap.");
  expect(html).not.toContain("Add a shot");
});

test("the encoder's own errors are put in plain words", () => {
  expect(videoProblem(new Error("Encoder creation error."))).toMatch(/could not be made/);
  const ours = Object.assign(new Error("This browser cannot write video."), { name: "ClipError" });
  expect(videoProblem(ours)).toBe("This browser cannot write video.");
});
