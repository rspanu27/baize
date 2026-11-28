import type { Page } from "@playwright/test";

/**
 * Loads the interface's fonts (Geist and Geist Mono, served with the site) before a test starts
 * watching the page's requests. A browser fetches a font file only when text first needs it, so
 * otherwise the first mono text on a screen fetches the page's own font in the middle of a
 * "nothing is sent" check.
 */
export async function loadFonts(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await Promise.all([
      document.fonts.load("16px 'Geist Variable'"),
      document.fonts.load("600 16px 'Geist Variable'"),
      document.fonts.load("16px 'Geist Mono Variable'"),
    ]);
  });
}
