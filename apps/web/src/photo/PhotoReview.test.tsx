import { getBallSet, getTablePreset } from "@baize/tables";
import { cameraFromHomography, homographyFromCorners } from "@baize/vision";
import type { TableCorners } from "@baize/vision";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { PHOTO_GUIDANCE, PhotoImportView } from "./PhotoImport";
import { PhotoReviewView } from "./PhotoReview";
import type { PhotoReviewViewProps } from "./PhotoReview";
import {
  MESSAGE_BAULK_END,
  MESSAGE_INVALID,
  MESSAGE_NOT_FOUND,
  PAD_FRACTION,
  ballMarkers,
  kindChoices,
  reviewBalls,
  reviewMessages,
  roomFor,
  summaryText,
} from "./reviewModel";

const table = getTablePreset("pool-9@1");
const maybeSet = table ? getBallSet(table.defaultBallSetId) : undefined;
if (!table || !maybeSet) throw new Error("missing preset");
const set = maybeSet;

const W = 1000;
const H = 700;
const corners: TableCorners = [
  { u: 250, v: 600 },
  { u: 750, v: 600 },
  { u: 650, v: 200 },
  { u: 350, v: 200 },
];
const homography = homographyFromCorners(
  corners,
  table.playingArea.widthM,
  table.playingArea.lengthM,
);
const camera = homography ? cameraFromHomography(homography, W, H) : undefined;
if (!camera) throw new Error("no camera");

const balls = reviewBalls({
  balls: [
    { kind: "cue", x: 0.6, y: 0.7, confidence: 0.9 },
    { kind: "9", x: 0.5, y: 1.6, confidence: 0.3 },
  ],
});

function props(over: Partial<PhotoReviewViewProps> = {}): PhotoReviewViewProps {
  return {
    photoUrl: "blob:test",
    widthPx: W,
    heightPx: H,
    corners,
    markers: ballMarkers(camera, balls, set),
    summary: summaryText(balls),
    messages: [],
    hasCamera: true,
    busy: false,
    runs: 0,
    canConfirm: true,
    kinds: kindChoices(set),
    selectedId: undefined,
    addKind: "cue",
    adding: false,
    onCornerStart: vi.fn(),
    onCornerMove: vi.fn(),
    onCornerEnd: vi.fn(),
    onCornerKey: vi.fn(),
    onTurn: vi.fn(),
    onFindAgain: vi.fn(),
    onMoreRoom: vi.fn(),
    onConfirm: vi.fn(),
    onCancel: vi.fn(),
    onSelect: vi.fn(),
    onChangeKind: vi.fn(),
    onRemove: vi.fn(),
    onPickAddKind: vi.fn(),
    onToggleAdding: vi.fn(),
    onPlace: vi.fn(),
    ...over,
  };
}

const render = (p: PhotoReviewViewProps) =>
  renderToStaticMarkup(<PhotoReviewView {...p} />).replaceAll("<!-- -->", "");

describe("PhotoReviewView", () => {
  test("is a labelled modal dialog with the four named corner handles", () => {
    const markup = render(props());
    expect(markup).toMatch(/role="dialog" aria-modal="true" aria-labelledby="([^"]+)"/);
    const id = /aria-labelledby="([^"]+)"/.exec(markup)?.[1] ?? "";
    expect(markup).toContain(`<h2 id="${id}">Check the photo</h2>`);
    for (const label of ["Baulk left", "Baulk right", "Top right", "Top left"]) {
      expect(markup).toContain(`aria-label="${label}"`);
    }
    expect(markup.match(/class="photo-handle"/g)).toHaveLength(4);
    expect(markup).toContain('src="blob:test"');
  });

  test("with more room around the photo, the photo shrinks and corners far outside it are drawn", () => {
    // A corner 25 % of the height below the photo.
    const far: TableCorners = [{ u: 150, v: 1.25 * H }, corners[1], corners[2], corners[3]];
    const room = roomFor(far, W, H);
    const markup = render(props({ corners: far, room }));
    const [x, y, w, h] = (/class="photo-overlay" viewBox="([^"]+)"/.exec(markup)?.[1] ?? "")
      .split(" ")
      .map(Number) as [number, number, number, number];
    expect(x).toBeLessThan(0);
    expect(y + h).toBeGreaterThan(1.25 * H);
    // The photo keeps its place in that area.
    const css = (name: string) => Number(new RegExp(`[;"]${name}:([\\d.]+)%`).exec(markup)?.[1]);
    expect(css("width")).toBeCloseTo((100 * W) / w, 5);
    expect(css("height")).toBeCloseTo((100 * H) / h, 5);
    expect(css("left")).toBeCloseTo((-100 * x) / w, 5);
    expect(css("top")).toBeCloseTo((-100 * y) / h, 5);
    // Only below, where the corner is: the photo keeps its width.
    expect(w).toBeCloseTo(W * (1 + 2 * PAD_FRACTION), 6);
    expect(h).toBeCloseTo(H * (1 + PAD_FRACTION + 0.3), 6);
  });

  test("has the five buttons and the summary", () => {
    const markup = render(props());
    for (const name of [
      "Turn the table round",
      "Find the table again",
      "A corner is outside the picture",
      "Use these balls",
      "Cancel",
    ]) {
      expect(markup).toContain(`>${name}</button>`);
    }
    expect(markup).toContain("2 balls found, 1 uncertain");
  });

  test("confirming is not possible while there is a problem, and a busy screen says so", () => {
    expect(render(props({ canConfirm: false }))).toMatch(/disabled=""[^>]*>Use these balls/);
    expect(render(props({ busy: true }))).toContain("Finding the balls…");
  });

  test("each message is shown", () => {
    for (const [problem, detected, text] of [
      ["table-not-found", false, MESSAGE_NOT_FOUND],
      ["corners-invalid", false, MESSAGE_INVALID],
      [undefined, true, MESSAGE_BAULK_END],
    ] as const) {
      const markup = render(props({ messages: reviewMessages(problem, detected) }));
      expect(markup).toContain(text);
    }
    expect(render(props())).not.toContain(MESSAGE_BAULK_END);
    expect(render(props())).toContain("changes you made to balls by hand are lost");
  });

  test("uncertain balls are marked and dashed; certain ones are not", () => {
    const markup = render(props());
    expect(markup.match(/data-uncertain="true"/g)).toHaveLength(1);
    expect(markup).toContain('aria-label="9 ball, uncertain"');
    expect(markup).toContain('aria-label="cue ball"');
    expect(markup).toContain("stroke-dasharray");
    expect(markup).toContain(">?</text>");
    expect(markup.match(/>\?<\/text>/g)).toHaveLength(1);
  });

  test("the selected ball's panel lists the set's kinds and offers Remove", () => {
    const none = render(props());
    expect(none).not.toContain('aria-label="Selected ball"');
    const markup = render(props({ selectedId: 2 }));
    expect(markup).toContain('aria-label="Selected ball"');
    expect(markup).toContain("Ball kind</label>");
    const panel =
      /<div role="group" aria-label="Selected ball"[\s\S]*?<\/select>/.exec(markup)?.[0] ?? "";
    for (const k of set.kinds) expect(panel).toContain(`<option value="${k.kind}"`);
    expect(panel).toContain(">cue ball</option>");
    expect(panel).toContain(">9 ball</option>");
    expect(markup).toContain(">Remove</button>");
    expect(markup).toContain(">Add a ball</button>");
  });

  test("without a camera the balls cannot be edited", () => {
    const markup = render(props({ hasCamera: false, markers: [] }));
    expect(markup).not.toContain("Ball to add");
  });
});

describe("PhotoImportView", () => {
  test("a button, a hidden input for a new or saved photo, and the guidance", () => {
    const markup = renderToStaticMarkup(
      <PhotoImportView
        disabled={false}
        busy={false}
        error={undefined}
        focusToken={0}
        onChoose={vi.fn()}
      />,
    );
    expect(markup).toContain(">Import from photo</button>");
    expect(markup).toMatch(/<input[^>]*type="file"[^>]*accept="image\/\*"/);
    // No `capture`: on a phone it allows the camera only, never a photo from the gallery.
    expect(markup).not.toContain("capture");
    expect(markup).toContain(PHOTO_GUIDANCE);
    expect(PHOTO_GUIDANCE).toContain("The photo stays on this device.");
  });

  test("shows the busy message and errors", () => {
    const markup = renderToStaticMarkup(
      <PhotoImportView
        disabled={false}
        busy={true}
        error="This file could not be read as a picture."
        focusToken={0}
        onChoose={vi.fn()}
      />,
    );
    expect(markup).toContain("Reading the photo…");
    expect(markup).toContain('role="alert"');
  });
});
