import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { configurationOperations } from "@/lib/actions/operations/configuration-policy";

/**
 * Streaming lifecycle guard (M1). A streamed Assistant answer returns its Response at `begun`. Next.js never runs an
 * `after(callback)` first registered after the client has gone (e2e/streaming-runtime.mjs), so a plan turn must not
 * register one after `begin`: if the owner closes the panel, the callback would be lost without a trace. `after(promise)`
 * is safe. route.stream.test.ts (T-ALS-3) checks this for the route, request.ts and persistence.ts; the planner path is
 * mocked there, so this file guards it statically: every module that imports `after` is reviewed below. A new one fails
 * here until someone has checked whether a plan turn can reach it after `begin`.
 */
const reviewed: Record<string, string> = {
  "src/app/api/business-assistant/route.ts": "mobile notification callback, registered before the turn starts",
  "src/lib/ai/usage.ts": "after(promise) only: usage recording, safe after a disconnect",
  "src/lib/business-assistant/persistence.ts": "after(promise) only: the conversation title, already running; a refused registration is caught and the promise completes on its own",
  "src/lib/actions/operations/service.ts": "callbacks for knowledge.answer_request and conversations.learn; a plan turn executes operations only through configuration plans, which exclude both (checked below); the rest run on confirm, as JSON",
  "src/lib/actions/operations/conversation-reply.ts": "conversation.reply sends only on confirm, as JSON; it is not a configuration operation, so a plan turn never runs it (checked below)",
  "src/lib/knowledge/commands.ts": "readSavedSource: only for a form carrying live_source_ticket (Knowledge UI); not used by the Assistant route",
  "src/lib/knowledge/request-actions.ts": "server action of the Knowledge UI (answer-question)",
  "src/lib/knowledge/source-refresh.ts": "sources.refresh operation (excluded from configuration plans) and its own routes",
  "src/lib/discovery/onboarding-sources.ts": "onboarding only",
};

function files(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return files(full);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}
const importsAfter = (source: string) =>
  [...source.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']next\/server["']/g)].some(([, names]) => names.split(",").some(n => n.trim().split(/\s+as\s+/)[0] === "after"));

describe("streaming lifecycle: after() callbacks a plan turn could register after begin", () => {
  it("every module in src/lib (and the Assistant route) that imports after() has been reviewed", () => {
    const root = process.cwd();
    const found = [...files(path.join(root, "src/lib")), path.join(root, "src/app/api/business-assistant/route.ts")]
      .filter(file => importsAfter(readFileSync(file, "utf8")))
      .map(file => path.relative(root, file).split(path.sep).join("/"))
      .sort();
    expect(found).toEqual(Object.keys(reviewed).sort());
  });

  it("configuration plans, the only writes a plan turn executes after begin, exclude the operations that schedule after() callbacks", () => {
    for (const key of ["knowledge.answer_request", "conversations.learn", "sources.refresh", "conversation.reply"])
      expect(configurationOperations as readonly string[]).not.toContain(key);
  });
});
