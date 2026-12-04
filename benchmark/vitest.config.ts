import path from "node:path";
import { defineConfig } from "vitest/config";

/** The AIB host: runs scenarios through production code with only the I/O edges swapped (see host/setup.ts).
 * It does not load the unit-test semantic fixtures: the benchmark measures the real interpretation. */
export default defineConfig({
  css: { postcss: { plugins: [] } },
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    environment: "node",
    setupFiles: [path.resolve(__dirname, "host/setup.ts")],
    include: ["benchmark/**/*.aib.ts", "benchmark/**/*.test.ts"],
    testTimeout: 3_600_000,
    hookTimeout: 120_000,
  },
  resolve: { alias: { "@": path.resolve(__dirname, "../src") } },
});
