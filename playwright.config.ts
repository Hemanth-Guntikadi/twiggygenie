import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e", timeout: 40_000, fullyParallel: true, workers: 3, reporter: "list",
  use: { baseURL: "http://127.0.0.1:3100", channel: process.env.CI ? undefined : "chrome", trace: "retain-on-failure" },
  webServer: { command: "npx tsx scripts/serve-local.ts", url: "http://127.0.0.1:3100/api/health", timeout: 90_000, reuseExistingServer: false, gracefulShutdown: { signal: "SIGTERM", timeout: 5000 } },
});
