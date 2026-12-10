// Writes the synthetic scenes (scenes.ts) as JSON for render.py.
// Usage: node scripts/synth/export.mjs <out.json> [--random <count> --seed <seed>]
// Without --random it writes the hand-picked examples.
// scenes.ts imports the workspace packages and the editor's drawing helpers, so it is loaded
// through the editor's Vite setup, which resolves them.
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const web = resolve(here, "../../apps/web");
const require = createRequire(resolve(web, "package.json"));
const { createServer } = await import(pathToFileURL(require.resolve("vite")).href);

const out = process.argv[2];
if (!out) {
  console.error("usage: node scripts/synth/export.mjs <out.json>");
  process.exit(1);
}

const server = await createServer({
  root: web,
  logLevel: "error",
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
  // This file is outside every package, so name the workspace packages' sources directly.
  resolve: {
    alias: {
      "@baize/physics": resolve(here, "../../packages/physics/src/index.ts"),
      "@baize/tables": resolve(here, "../../packages/tables/src/index.ts"),
    },
  },
});
try {
  const { buildScenes, randomPlans } = await server.ssrLoadModule(resolve(here, "scenes.ts"));
  const arg = (name) => {
    const i = process.argv.indexOf(name);
    return i > 0 ? Number(process.argv[i + 1]) : undefined;
  };
  const count = arg("--random");
  const scenes = count ? buildScenes(randomPlans(count, arg("--seed") ?? 1)) : buildScenes();
  writeFileSync(out, JSON.stringify(scenes, null, 1));
  console.log(`${scenes.length} scenes -> ${out}`);
} finally {
  await server.close();
}
