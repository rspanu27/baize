// Checks the production build for Mediabunny's MPL-2.0 conditions (Phase 7 review finding 11).
// Run after `pnpm --filter web build`: node apps/web/scripts/check-build.mjs
//
// - Mediabunny is in a chunk of its own (dist/assets/mediabunny-*.js) that keeps its licence
//   header (the Mozilla Public License and its copyright holder, Vanilagy);
// - the notices file is served with the site (dist/third-party-notices.txt);
// - the editor's main chunk (index-*.js) carries none of Mediabunny's code.
// And for ONNX Runtime Web and the ball detector (task 5.13):
// - the chunk that carries ONNX Runtime keeps its MIT header (Microsoft Corporation);
// - the notices name ONNX Runtime and the model's Apache-2.0 licence and training data;
// - the model is served (dist/models/ball-detector.onnx), and so are ONNX Runtime's own notices
//   for the libraries in its WebAssembly (dist/onnxruntime-third-party-notices.txt);
// - no file is larger than the host allows (25 MiB a file on Cloudflare Pages).
// And for installing the site as an app and link previews (task 9.1):
// - the manifest, its icons and the preview picture are served, and index.html names them;
// - the service worker's lists name files that exist, with nothing left to fill in.
// Exits non-zero, saying what is wrong, otherwise.

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const assets = `${dist}assets/`;
const problems = [];

if (!existsSync(assets)) {
  console.error(`No build at ${dist}. Run "pnpm --filter web build" first.`);
  process.exit(1);
}

const files = readdirSync(assets).filter((f) => f.endsWith(".js"));
const read = (f) => readFileSync(`${assets}${f}`, "utf8");

const chunks = files.filter((f) => /^mediabunny-[\w-]+\.js$/.test(f));
if (chunks.length === 0) {
  problems.push("no dist/assets/mediabunny-*.js chunk: Mediabunny is not in a chunk of its own");
}
// The header is a block comment, so its words may be split by a line break and a "*".
const HEADER = [
  ["Mozilla Public License", /Mozilla\s+(?:\*\s*)?Public\s+(?:\*\s*)?License/],
  ["Vanilagy", /Vanilagy/],
];
for (const chunk of chunks) {
  const code = read(chunk);
  for (const [name, pattern] of HEADER) {
    if (!pattern.test(code)) problems.push(`${chunk} lacks "${name}" (licence header lost)`);
  }
}

if (!existsSync(`${dist}third-party-notices.txt`)) {
  problems.push("dist/third-party-notices.txt is missing");
}

const mains = files.filter((f) => /^index-[\w-]+\.js$/.test(f));
if (mains.length === 0) problems.push("no dist/assets/index-*.js main chunk");
for (const main of mains) {
  if (read(main).includes("Vanilagy")) {
    problems.push(`${main} contains Mediabunny code: it must stay in its own chunk`);
  }
}

// ONNX Runtime Web (MIT): its header stays with its code.
const ortChunks = files.filter((f) => read(f).includes("onnxruntime"));
if (ortChunks.length === 0) problems.push("no chunk carries ONNX Runtime Web");
for (const chunk of ortChunks) {
  const code = read(chunk);
  if (/ONNX Runtime/.test(code) && !/Copyright \(c\) Microsoft Corporation/.test(code)) {
    problems.push(`${chunk} carries ONNX Runtime without its copyright header`);
  }
}
if (existsSync(`${dist}third-party-notices.txt`)) {
  const notices = readFileSync(`${dist}third-party-notices.txt`, "utf8");
  for (const [name, pattern] of [
    ["ONNX Runtime Web", /ONNX Runtime Web/],
    ["the Apache License (YOLOX)", /Apache License\s+Version 2\.0/],
    ["pix2pockets' CC BY 4.0 attribution", /pix2pockets[\s\S]*CC BY 4\.0/],
    ["a link to ONNX Runtime's notices", /onnxruntime-third-party-notices\.txt/],
  ]) {
    if (!pattern.test(notices)) problems.push(`the notices lack ${name}`);
  }
}
if (!existsSync(`${dist}onnxruntime-third-party-notices.txt`)) {
  problems.push("dist/onnxruntime-third-party-notices.txt (ONNX Runtime's notices) is missing");
} else if (
  !/THIRD PARTY SOFTWARE NOTICES/.test(
    readFileSync(`${dist}onnxruntime-third-party-notices.txt`, "utf8"),
  )
) {
  problems.push("dist/onnxruntime-third-party-notices.txt is not ONNX Runtime's notices");
}
for (const model of ["ball-detector", "ball-namer"]) {
  if (!existsSync(`${dist}models/${model}.onnx`)) {
    problems.push(`dist/models/${model}.onnx is missing: photo import would fall back`);
  }
}
const served = (path) => existsSync(`${dist}${path}`);
if (!served("manifest.webmanifest")) {
  problems.push("dist/manifest.webmanifest is missing");
} else {
  const manifest = JSON.parse(readFileSync(`${dist}manifest.webmanifest`, "utf8"));
  for (const icon of manifest.icons) {
    if (!served(icon.src)) problems.push(`the manifest names ${icon.src}, which is missing`);
  }
}
if (!served("preview.png")) problems.push("dist/preview.png (the link preview) is missing");
const html = readFileSync(`${dist}index.html`, "utf8");
if (html.includes("%PREVIEW%")) problems.push("index.html: the preview's address is not filled in");
if (!/og:image" content="[^"]*preview\.png"/.test(html)) {
  problems.push("index.html does not name the preview picture");
}
if (!served("sw.js")) {
  problems.push("dist/sw.js (the service worker) is missing: the editor would not open offline");
} else {
  const sw = readFileSync(`${dist}sw.js`, "utf8");
  if (/__[A-Z_]+__/.test(sw)) problems.push("sw.js has a value that was not filled in");
  const list = (name) =>
    JSON.parse(new RegExp(`const ${name} = (\\[.*?\\]);`).exec(sw)?.[1] ?? "[]");
  const kept = [...list("SHELL"), ...list("LARGE")];
  if (
    !kept.includes("./") ||
    !["detector", "namer"].every((m) =>
      kept.some((f) => new RegExp(`^models/ball-${m}\\.onnx\\?v=[0-9a-f]{12}$`).test(f)),
    )
  ) {
    problems.push("sw.js does not keep the page and the ball finder's and namer's models");
  }
  for (const path of kept) {
    if (!served(path === "./" ? "index.html" : path.split("?")[0]))
      problems.push(`sw.js names ${path}, missing`);
  }
}
const LIMIT = 25 * 1024 * 1024;
const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(`${dir}${e.name}/`) : [`${dir}${e.name}`],
  );
for (const file of walk(dist)) {
  const size = statSync(file).size;
  if (size > LIMIT) {
    problems.push(`${file.slice(dist.length)} is ${(size / 2 ** 20).toFixed(1)} MiB, over 25 MiB`);
  }
}

if (problems.length > 0) {
  console.error(`Build check failed:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log(
  `Build check passed: ${chunks.join(", ")} keeps the MPL-2.0 header, the notices are served, ${mains.join(", ")} has no Mediabunny code, ${ortChunks.join(", ")} keeps ONNX Runtime's header, the model, the manifest, the preview and the service worker are served, and every file is within 25 MiB.`,
);
