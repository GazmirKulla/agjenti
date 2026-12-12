/**
 * Phase 5A architecture boundaries (docs/research/progressive-streaming-m0-contract.md §2), checked on the source tree.
 * They pass today and must keep passing through M1 and M2.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";

const root = join(__dirname, "../../..");
const files = (dir: string): string[] => readdirSync(join(root, dir)).flatMap(name => {
  const path = join(dir, name);
  return statSync(join(root, path)).isDirectory() ? files(path) : /\.(ts|tsx)$/.test(name) ? [path] : [];
});
const production = files("src").filter(path => !/\.(test|spec)\.tsx?$|\.(fixture|testing)\.ts$/.test(path));
const source = (path: string) => readFileSync(join(root, path), "utf8");
const STREAM_MODULES = /business-assistant\/(stream-protocol|stream-policy|stop-registry)["']/;

it("R1: no new AsyncLocalStorage: streaming state and cancellation travel as explicit values only", () => {
  // Every store here is copied into after() work (customer replies included). Adding one needs review against R1.
  const stores = production.filter(path => /new AsyncLocalStorage\b/.test(source(path))).map(path => relative("src", path)).sort();
  expect(stores).toEqual([
    "lib/ai/usage.ts",
    "lib/capabilities/workflow-semantics.ts",
    "lib/conversation-training/apply.ts",
    "lib/conversations/understanding/context.ts",
    "lib/conversations/understanding/selection.ts",
    "lib/runtime/execution-context.ts",
    "lib/tracking/assistant-request.ts",
  ]);
});

it("the shared protocol imports nothing, so the browser and the server share only it", () => {
  expect(source("src/lib/business-assistant/stream-protocol.ts")).not.toMatch(/^\s*import\s/m);
});

it("streaming modules never reach the shared AI layer or a model", () => {
  for (const path of production.filter(p => /business-assistant\/(stream-|stop-registry)/.test(p)))
    expect(source(path), path).not.toMatch(/from ["'](openai|@\/lib\/ai\/|\.\.\/ai\/)/);
});

it("customer agent, transport, background work, the AI layer and operations never import the Assistant's streaming", () => {
  const protectedPaths = /^src\/(lib\/(ai|orchestration|conversations|instagram|whatsapp|channels|knowledge|agents|agent-testing|chat-lab|conversation-training|workflows|actions|campaigns|discovery)\/|app\/api\/(webhooks|cron|agent-test|agent-real|agent-testing|conversation-training|workflows)\/)/;
  const offenders = production.filter(path => protectedPaths.test(path) && STREAM_MODULES.test(source(path)));
  expect(offenders).toEqual([]);
});

it("the customer engine and the AI layer read no Assistant turn state", () => {
  // assistantRequestId/markPossibleEffect are Assistant-only; read from customer code they would see an owner's turn
  // through after() (see streaming-baseline.test.ts).
  const readers = production.filter(path => /^src\/lib\/(ai|orchestration|conversations|instagram|whatsapp)\//.test(path)
    && /tracking\/assistant-request["']/.test(source(path)));
  expect(readers).toEqual([]);
});
