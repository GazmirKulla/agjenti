import path from "node:path";
import { defineConfig } from "vitest/config";

/** Step 1a evaluation (setup.ts): real data read-only, a controlled authorization fixture, the model only in paid mode. */
export default defineConfig({
  css: { postcss: { plugins: [] } },
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    environment: "node",
    setupFiles: [path.resolve(__dirname, "setup.ts")],
    include: ["benchmark/assistant-step1a/**/*.eval.ts"],
    testTimeout: 3_600_000,
    hookTimeout: 120_000,
  },
  resolve: { alias: { "@": path.resolve(__dirname, "../../src") } },
});
