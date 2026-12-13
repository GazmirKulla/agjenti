import path from "node:path";
import { defineConfig } from "vitest/config";

// Live evaluation only: npx vitest run -c docs/aib/evaluations/2026-12-12-barriera-orders/harness/vitest.config.ts <file>
// The same setup as the unit suite (capability events are not written; semantic fixtures for unrelated readers).
const root = path.resolve(__dirname, "../../../../..");
export default defineConfig({
  oxc: { jsx: { runtime: "automatic" } },
  test: { environment: "node", root, setupFiles: [path.join(root, "src/test/semantic-fixtures.setup.ts")],
    include: ["docs/aib/evaluations/2026-12-12-barriera-orders/harness/**/*.live.test.ts", "docs/aib/evaluations/2026-12-12-barriera-orders/harness/**/*.unit.test.ts"], testTimeout: 3600000 },
  resolve: { alias: { "@": path.join(root, "src") } },
});
