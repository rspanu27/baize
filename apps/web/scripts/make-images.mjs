// Makes the pictures in public/: the app icons, and preview.png, which chat apps show for a link.
// The preview is the editor's own drawing of the first-visit example, so run this again when the
// table's look, the mark or the example changes:
//
//   pnpm --filter web exec node scripts/make-images.mjs
//
// It starts its own dev server and headless Chromium (Playwright). Nothing is sent anywhere.

import { mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { createServer } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const out = `${root}public/`;
mkdirSync(`${out}icons`, { recursive: true });

// The interface's near-black, white and muted text (tokens.css).
const BG = "#0b0e0d";
const TEXT = "#eceeed";
const MUTED = "#a6b0ab";
/** The mark (BrandMark.tsx) on a 32-unit square; `scale` shrinks it inside its margins. */
const mark = (scale, corner) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="100%" height="100%">
    <rect width="32" height="32" rx="${corner}" fill="${BG}"/>
    <g transform="translate(16 16) scale(${scale})">
      <circle r="11" fill="${TEXT}"/><circle cx="-3.2" cy="-3.4" r="2.6" fill="${BG}"/>
    </g></svg>`;

const server = await createServer({ root, logLevel: "error", server: { port: 5197 } });
await server.listen();
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const icon = async (file, size, scale, corner) => {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>body{margin:0}svg{display:block}</style>${mark(scale, corner)}`);
    await page.screenshot({ path: `${out}icons/${file}`, omitBackground: true });
  };
  await icon("icon-192.png", 192, 1, 7);
  await icon("icon-512.png", 512, 1, 7);
  // Android cuts a maskable icon to its own shape: full bleed, the mark in the middle 80 %.
  await icon("icon-maskable-512.png", 512, 0.85, 0);
  // iPhones round the corners themselves.
  await icon("apple-touch-icon.png", 180, 0.95, 0);

  const { exampleDoc } = await server.ssrLoadModule("/src/welcome/example.ts");
  const { docToHash } = await server.ssrLoadModule("/src/doc/codec.ts");
  await page.setViewportSize({ width: 1440, height: 900 });
  // Without the example's caption: the headline above the table takes its place.
  const hash = await docToHash({ ...exampleDoc(), style: {} });
  await page.goto(`http://localhost:5197/${hash}`);
  await page.locator("[data-path]").first().waitFor();
  const svg = await page.evaluate(async () => {
    const { svgText } = await import("/src/export/exportDiagram.ts");
    return svgText(document.querySelector("svg.table-view"));
  });
  const font = readFileSync(
    new URL(
      "../node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2",
      import.meta.url,
    ),
  ).toString("base64");
  const table = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
  await page.setViewportSize({ width: 1200, height: 630 });
  await page.setContent(`<style>
    @font-face { font-family: G; src: url(data:font/woff2;base64,${font}); font-weight: 100 900; }
    body { margin: 0; width: 1200px; height: 630px; background: ${BG}; color: ${TEXT};
      font-family: G; display: grid; grid-template-rows: 104px 1fr; justify-items: center; }
    header { width: 996px; display: flex; align-items: center; gap: 14px; }
    header div { width: 52px; height: 52px; margin-left: -10px; }
    b { font-size: 40px; font-weight: 650; letter-spacing: -0.02em; }
    span { margin-left: auto; font-size: 27px; color: ${MUTED}; }
    img { height: 502px; }
  </style><header><div>${mark(1, 7)}</div><b>Baize</b>
  <span>Set up any shot. See where every ball goes.</span></header><img src="${table}">`);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await document.querySelector("img").decode();
  });
  await page.screenshot({ path: `${out}preview.png` });
} finally {
  await browser.close();
  await server.close();
}
console.log("public/preview.png and public/icons/ written");
