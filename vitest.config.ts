import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // Node unit tests do not compile the Next/Tailwind stylesheet pipeline.
  // Layout and CSS are verified in the browser and the production build.
  css: { postcss: { plugins: [] } },
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    environment: "node",
    setupFiles: ["src/test/semantic-fixtures.setup.ts"],
    include: ["src/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/lib/{orchestration,conversations,tenant,runtime}/**/*.ts"],
      exclude: ["**/*.test.ts", "**/*-test-support.ts", "**/*.d.ts"],
      reporter: ["text-summary", "html"],
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
