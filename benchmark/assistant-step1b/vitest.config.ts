import path from "node:path";
import { defineConfig } from "vitest/config";

/** Step 1b evaluation: the Step 1a host (real data read-only, writes refused, non-admin owner fixture) plus switch-on.ts. */
export default defineConfig({
  css: { postcss: { plugins: [] } },
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    environment: "node",
    setupFiles: [path.resolve(__dirname, "../assistant-step1a/setup.ts"), path.resolve(__dirname, "switch-on.ts")],
    include: ["benchmark/assistant-step1b/**/*.eval.ts"],
    testTimeout: 3_600_000,
    hookTimeout: 120_000,
  },
  resolve: { alias: { "@": path.resolve(__dirname, "../../src") } },
});
