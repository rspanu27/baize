import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { newDoc } from "../doc/resolve";
import { DEFAULT_TABLE_PRESET, useEditor } from "../store/store";
import { HistoryButtonsView, historyTitles, isApplePlatform } from "./HistoryButtons";
import { SharePopoverView, ShareStatusAnnouncer } from "./ShareButton";
import { TopBar } from "./TopBar";
import { withoutIcons } from "./ui/testMarkup";

beforeEach(() => {
  useEditor.getState().openDoc(newDoc(DEFAULT_TABLE_PRESET));
});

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
    // The label is in its own span so a short screen can hide it visually (TopBar.css); it
    // stays the button's accessible name.
    expect(markup).toMatch(
      /<button type="button" class="btn-primary" title="Share" aria-expanded="false"><span class="share-label">Share<\/span><\/button>/,
    );
  });

  test("connected to the store: on a fresh document Undo and Redo are disabled", () => {
    const markup = renderToStaticMarkup(<TopBar playBar={null} />);
    expect(markup).toMatch(/<button[^>]*aria-label="Undo"[^>]*disabled=""/);
    expect(markup).toMatch(/<button[^>]*aria-label="Redo"[^>]*disabled=""/);
    // (A server render reads the store's initial state, so the enabled case after an edit is
    // covered by the history tests in store.test.ts and the smoke e2e, not here.)
  });

  test("Share's live region is in the page even while the popover is closed", () => {
    const markup = renderToStaticMarkup(<TopBar playBar={null} />);
    expect(markup).not.toContain("share-popover");
    expect(markup).toContain('<p class="sr-only" role="status"></p>');
    expect(
      renderToStaticMarkup(
        <ShareStatusAnnouncer status={{ kind: "ok", text: "Opened the diagram from the link." }} />,
      ),
    ).toBe('<p class="sr-only" role="status">Opened the diagram from the link.</p>');
  });

  test("the shortcut in Undo and Redo's tooltips follows the platform", () => {
    expect(historyTitles(false)).toEqual({ undo: "Undo (Ctrl+Z)", redo: "Redo (Ctrl+Shift+Z)" });
    expect(historyTitles(true)).toEqual({ undo: "Undo (⌘Z)", redo: "Redo (⇧⌘Z)" });
    expect(isApplePlatform({ platform: "MacIntel" })).toBe(true);
    expect(isApplePlatform({ platform: "iPhone" })).toBe(true);
    expect(isApplePlatform({ userAgentData: { platform: "macOS" }, platform: "" })).toBe(true);
    expect(isApplePlatform({ platform: "Win32" })).toBe(false);
    expect(isApplePlatform({ userAgentData: { platform: "Windows" }, platform: "Win32" })).toBe(
      false,
    );
    expect(isApplePlatform(undefined)).toBe(false);
    const mac = renderToStaticMarkup(
      <HistoryButtonsView canUndo canRedo onUndo={vi.fn()} onRedo={vi.fn()} apple />,
    );
    expect(mac).toContain('title="Undo (⌘Z)"');
    expect(mac).toContain('title="Redo (⇧⌘Z)"');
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
    // A non-modal dialog named by its heading.
    expect(markup).toContain('id="share" role="dialog" aria-labelledby="share-title"');
    expect(markup).toContain('<label for="share-url">Link</label>');
    expect(markup).toMatch(
      /<input id="share-url"[^>]*readOnly=""[^>]*value="https:\/\/example\.test\/#v2\.abc"/,
    );
    // Shown here; announced by the live region beside the button, not by the popover.
    expect(markup).toContain('class="share-status share-ok">Link copied. Anyone with it sees');
    expect(markup).not.toContain('role="status"');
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
    expect(markup).toContain('class="share-status share-problem">This link is damaged.');
    expect(markup).not.toContain("share-url");
  });
});
