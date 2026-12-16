import path from "node:path";
import { defineConfig } from "vitest/config";

/** Context-architecture benchmark: deterministic, no model call, no database, no network (README.md). */
export default defineConfig({
  test: {
    environment: "node",
    include: ["benchmark/assistant-context/**/*.eval.ts"],
    testTimeout: 120_000,
  },
  resolve: { alias: { "@": path.resolve(__dirname, "../../src") } },
});
