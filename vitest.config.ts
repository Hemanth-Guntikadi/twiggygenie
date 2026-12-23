import path from "node:path";
import { defineConfig } from "vitest/config";

const alias = { "@": path.resolve(import.meta.dirname, "src") };
export default defineConfig({
  resolve: { alias },
  test: {
    maxWorkers: 4,
    projects: [
      { resolve: { alias }, test: { name: "unit", include: ["tests/unit/**/*.test.ts"] } },
      { resolve: { alias }, test: {
        name: "db", include: ["tests/db/**/*.test.ts"], globalSetup: ["tests/global-setup.ts"], setupFiles: ["tests/setup-db.ts"],
        testTimeout: 20_000, hookTimeout: 30_000,
      } },
    ],
  },
});
