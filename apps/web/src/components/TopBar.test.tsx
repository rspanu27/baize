import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { SharePopoverView } from "./ShareButton";
import { TopBar } from "./TopBar";
import { withoutIcons } from "./ui/testMarkup";

describe("top bar", () => {
  test("the name, undo and redo, the playback controls given, and Share as the primary button", () => {
    const markup = withoutIcons(
      renderToStaticMarkup(<TopBar playBar={<div data-testid="play">play</div>} />),
    );
    expect(markup).toMatch(/^<header class="top-bar">/);
    expect(markup).toContain('<h1 class="top-wordmark">Baize</h1>');
    expect(markup).toContain('aria-label="Undo"');
    expect(markup).toContain('aria-label="Redo"');
    expect(markup).toContain('<div class="top-play"><div data-testid="play">play</div></div>');
    // Share is the one primary button; it opens a popover, closed at first.
    expect(markup.match(/btn-primary/g)).toHaveLength(1);
    expect(markup).toMatch(
      /<button type="button" class="btn-primary" aria-expanded="false">Share</,
    );
  });

  test("the share popover: the link to copy, how it went, and Copy link", () => {
    const markup = withoutIcons(
      renderToStaticMarkup(
        <SharePopoverView
          id="share"
          status={{ kind: "ok", text: "Link copied. Anyone with it sees this diagram." }}
          url="https://example.test/#v2.abc"
          onCopy={vi.fn()}
        />,
      ),
    );
    expect(markup).toContain('id="share" aria-labelledby="share-title"');
    expect(markup).toContain('<label for="share-url">Link</label>');
    expect(markup).toMatch(
      /<input id="share-url"[^>]*readOnly=""[^>]*value="https:\/\/example\.test\/#v2\.abc"/,
    );
    expect(markup).toContain('role="status">Link copied. Anyone with it sees this diagram.</p>');
    expect(markup).toContain(">Copy link</button>");
  });

  test("a link that could not be opened is said as a problem; no link box before one is made", () => {
    const markup = renderToStaticMarkup(
      <SharePopoverView
        id="share"
        status={{ kind: "problem", text: "This link is damaged." }}
        url={undefined}
        onCopy={vi.fn()}
      />,
    );
    expect(markup).toContain(
      'class="share-status share-problem" role="status">This link is damaged.',
    );
    expect(markup).not.toContain("share-url");
  });
});
