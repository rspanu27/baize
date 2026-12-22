import { defineConfig, devices } from "@playwright/test";

/**
 * The end-to-end tests: `pnpm --filter web test:e2e`. They start their own dev server, and a
 * server for a real build (in a folder of its own), which only the offline test uses: the
 * service worker exists only in a built site.
 */
const PORT = 5199;
const BUILT_PORT = 5198;
const BUILT_DIR = "node_modules/.e2e-site";

export default defineConfig({
  testDir: "e2e",
  // Named so that Vitest, which owns *.test.ts, never picks these up.
  testMatch: "**/*.e2e.ts",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  reporter: "list",
  use: {
    baseURL: `http://localhost:${String(PORT)}`,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: `pnpm exec vite --port ${String(PORT)} --strictPort`,
      url: `http://localhost:${String(PORT)}`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: `pnpm exec vite build --outDir ${BUILT_DIR} --emptyOutDir && pnpm exec vite preview --outDir ${BUILT_DIR} --port ${String(BUILT_PORT)} --strictPort`,
      url: `http://localhost:${String(BUILT_PORT)}`,
      // Never reused: it would serve an older build.
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
