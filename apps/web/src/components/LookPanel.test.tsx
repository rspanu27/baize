import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { CAPTION_MAX_LENGTH } from "../doc/types";
import type { DiagramStyle } from "../doc/types";
import { LookPanelView } from "./LookPanel";
import { pressed, segmentedFor } from "./ui/testMarkup";

function render(style?: DiagramStyle): string {
  return renderToStaticMarkup(
    <LookPanelView style={style} onChange={vi.fn()} onCaptionDone={vi.fn()} />,
  ).replaceAll("<!-- -->", "");
}

describe("LookPanelView", () => {
  test("every control has a visible label tied to it", () => {
    const markup = render();
    // Theme and path line and weight: segmented controls named by their visible label.
    for (const label of ["Theme", "Path line", "Path weight"]) {
      expect(segmentedFor(markup, label).match(/aria-pressed=/g)).toHaveLength(3);
    }
    const caption = /<label for="([^"]+)">Caption<\/label><input id="([^"]+)"/.exec(markup);
    expect(caption?.[1]).toBeDefined();
    expect(caption?.[1]).toBe(caption?.[2]);
    const check =
      /<input id="([^"]+)" type="checkbox"[^>]*\/><label for="([^"]+)">Numbers on balls/.exec(
        markup,
      );
    expect(check?.[1]).toBe(check?.[2]);
    expect(markup).toContain("<h2>Look</h2>");
  });

  test("offers the three themes by name", () => {
    const theme = segmentedFor(render(), "Theme");
    expect(theme).toContain(">Table colours<");
    expect(theme).toContain(">Print (white)<");
    expect(theme).toContain(">Dark<");
  });

  test("shows the defaults when there is no style", () => {
    const markup = render();
    expect(pressed(segmentedFor(markup, "Theme"))).toBe("Table colours");
    expect(pressed(segmentedFor(markup, "Path line"))).toBe("Solid");
    expect(pressed(segmentedFor(markup, "Path weight"))).toBe("Normal");
    expect(markup).toMatch(/type="checkbox"[^>]*checked=""/);
    expect(markup).toContain(`0 / ${String(CAPTION_MAX_LENGTH)}`);
  });

  test("shows the current values", () => {
    const markup = render({
      theme: "print",
      pathLine: "dashed",
      pathWeight: "thick",
      ballLabels: false,
      caption: "Cut the 9",
    });
    expect(pressed(segmentedFor(markup, "Theme"))).toBe("Print (white)");
    expect(pressed(segmentedFor(markup, "Path line"))).toBe("Dashed");
    expect(pressed(segmentedFor(markup, "Path weight"))).toBe("Thick");
    expect(markup).not.toMatch(/type="checkbox"[^>]*checked=""/);
    expect(markup).toContain('value="Cut the 9"');
    expect(markup).toContain(`9 / ${String(CAPTION_MAX_LENGTH)}`);
  });

  test("the caption box is limited to the caption length and counts characters", () => {
    const markup = render({ caption: "x".repeat(CAPTION_MAX_LENGTH) });
    expect(markup).toContain(`maxLength="${String(CAPTION_MAX_LENGTH)}"`);
    expect(markup).toContain("140 / 140");
  });
});
