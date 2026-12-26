import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

/**
 * Two things the build adds to the site (task 9.1):
 *
 * - the picture chat apps show for a link. They need its full address, which this repository
 *   does not hold; the host's build settings give it as SITE_URL (docs/DEPLOY.md). Without it
 *   the address is relative, which some apps resolve and others ignore.
 * - sw.js, the service worker (serviceWorker.js), with the list of the built files.
 */

/** Files kept only once they are used: too large to download for someone who may not need them. */
const LARGE = /\.(wasm|onnx)$/;
/**
 * The ball finder's and namer's models have no hash in their names, so their addresses carry one
 * for both (`?v=`): a page must never be given the stored model of an older version.
 */
const MODELS = ["models/ball-detector.onnx", "models/ball-namer.onnx"];
/** Files the editor never needs offline. */
const LEFT_OUT = /(^sw\.js$|\.txt$|^preview\.png$|\.map$)/;

export interface SiteFiles {
  shell: string[];
  large: string[];
}

/** Which of the built files the service worker keeps, and when. Sorted, so a build is repeatable. */
export function sortFiles(files: readonly string[]): SiteFiles {
  const kept = files.filter((f) => !LEFT_OUT.test(f)).sort();
  return {
    // The page is stored under the address it is opened at, not as index.html.
    shell: kept.filter((f) => !LARGE.test(f)).map((f) => (f === "index.html" ? "./" : f)),
    large: kept.filter((f) => LARGE.test(f)),
  };
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(resolve(dir, e.name)) : [resolve(dir, e.name)],
  );
}

/** A short name for the contents of some files, so that a cache is replaced when they change. */
function digest(dir: string, files: readonly string[]): string {
  const hash = createHash("sha256");
  for (const f of files) {
    hash.update(f);
    hash.update(readFileSync(resolve(dir, f === "./" ? "index.html" : f)));
  }
  return hash.digest("hex").slice(0, 12);
}

/** The address of the preview picture: absolute when the site's own address is known. */
export function previewAddress(siteUrl: string | undefined): string {
  if (!siteUrl) return "./preview.png";
  return new URL("preview.png", siteUrl.endsWith("/") ? siteUrl : `${siteUrl}/`).href;
}

/** A model's address with the models' version, for the page and for the service worker's list. */
export function withVersion(path: string, modelVersion: string): string {
  return MODELS.includes(path) ? `${path}?v=${modelVersion}` : path;
}

export function sitePlugin(siteUrl = process.env.SITE_URL): Plugin {
  let outDir = "dist";
  let modelVersion = "";
  return {
    name: "baize-site",
    config(config) {
      modelVersion = digest(resolve(config.root ?? ".", "public"), MODELS);
      return { define: { "import.meta.env.MODEL_VERSION": JSON.stringify(modelVersion) } };
    },
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    transformIndexHtml(html) {
      return html.replaceAll("%PREVIEW%", previewAddress(siteUrl));
    },
    // After every file is written, the ones from public/ included.
    closeBundle: {
      order: "post",
      handler() {
        const files = walk(outDir).map((f) => relative(outDir, f).split(sep).join("/"));
        if (!files.includes("index.html")) return;
        const { shell, large } = sortFiles(files);
        const source = readFileSync(
          fileURLToPath(new URL("./serviceWorker.js", import.meta.url)),
          "utf8",
        );
        const body = source
          .replace("__SHELL_CACHE__", `baize-shell-${digest(outDir, shell)}`)
          .replace("__LARGE_CACHE__", `baize-large-${digest(outDir, large)}`)
          .replace("__SHELL__", JSON.stringify(shell))
          .replace("__LARGE__", JSON.stringify(large.map((f) => withVersion(f, modelVersion))));
        writeFileSync(resolve(outDir, "sw.js"), body);
      },
    },
  };
}
