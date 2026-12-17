import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every place that opens a metering scope (where a paid model call is counted) is either labelled with withAiWorkload
 * or listed here with the reason it is still unknown. A new entry point fails this test until it is classified, so the
 * unknown share in ai_usage_attributed can only shrink. Entries nested inside a labelled scope inherit its label
 * (the outermost label wins) and are listed as such.
 */
const UNLABELLED: Record<string, string> = {
  // Reached inside a labelled scope: counted under the caller's label.
  "src/lib/conversations/voice-media.ts": "nested: customer.reply (voice transcription during a reply)",
  "src/lib/conversations/reference-vision.ts": "nested: customer.reply (image reference during a reply)",
  "src/lib/conversations/semantic-title.ts": "nested: assistant.turn (title after the reply) and customer conversations",
  "src/lib/ai/model.ts": "Model Port: labelled by its caller's scope, never by itself",
  // Assistant background and owner actions: a label each, next step.
  "src/lib/business-assistant/learning-service.ts": "assistant reflection (budgeted); next: assistant.reflection",
  "src/lib/business-assistant/action-continuations-service.ts": "assistant action drafts; next: assistant.actions",
  "src/lib/business-assistant/proactive-actions-service.ts": "assistant proactive drafts; next: assistant.actions",
  "src/lib/business-assistant/attention-findings-service.ts": "attention findings; next: assistant.attention",
  "src/lib/business-assistant/attention-understanding-service.ts": "attention reading; next: assistant.attention",
  "src/app/api/business-assistant/attention/understand/route.ts": "attention route; next: assistant.attention",
  "src/app/api/business-assistant/upload/route.ts": "assistant upload reading; next: assistant.upload",
  "src/app/api/business-assistant/conversations/route.ts": "conversation list/create (title only); next: assistant.turn",
  "src/app/api/business-assistant/capability-activation/route.ts": "capability activation; next: assistant.setup",
  // Owner setup and knowledge tools (system work the owner starts).
  "src/app/api/business-onboarding/route.ts": "onboarding; next: system.onboarding",
  "src/app/api/onboarding/product-structure/route.ts": "onboarding products; next: system.onboarding",
  "src/app/api/business-discovery/route.ts": "discovery started by the owner; next: system.discovery",
  "src/lib/discovery/process-actions.ts": "discovery process save; next: system.discovery",
  "src/lib/products/ai-actions.ts": "product text help; next: system.products",
  "src/lib/products/csv-import-actions.ts": "product import; next: system.products",
  "src/app/api/catalogs/[id]/index/route.ts": "catalog indexing; next: system.products",
  "src/app/api/mobile/import/route.ts": "mobile import; next: system.products",
  "src/lib/knowledge/live-source.ts": "live source reading; next: system.knowledge",
  "src/lib/knowledge/proposal-compare.ts": "knowledge proposal compare; next: system.knowledge",
  "src/lib/knowledge/reorganize-review.ts": "knowledge reorganisation; next: system.knowledge",
  "src/lib/agents/instruction-facts-actions.ts": "instruction split; next: system.knowledge",
  "src/lib/conversation-training/suggestions.ts": "training suggestion apply; next: system.training",
  "src/app/api/workflows/visual/route.ts": "workflow editor help; next: system.workflows",
  "src/lib/conversations/workflow-queue.ts": "workflow runtime model steps; next: customer.workflow",
  "src/app/api/businesses/[id]/conversations/[conversationId]/prefill/route.ts": "owner reply prefill; next: customer.reply_suggestion",
  // Admin test tools: no business budget, deliberately apart.
  "src/lib/agents/test-chat/execute-turn.ts": "agent test chat (admin); next: system.agent_test",
  "src/app/api/agent-test/turns/route.ts": "agent test turns (admin); next: system.agent_test",
  "src/app/api/agent-test/upload/route.ts": "agent test upload (admin); next: system.agent_test",
};

const SCOPE = /\b(withAiUsage|meteredRoute|guardAiRequests|withModelBudget)\(/;
const OWN = new Set(["src/lib/ai/usage.ts", "src/lib/ai/budget.ts"]);
function files(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}

describe("usage attribution coverage", () => {
  const entries = files("src").filter(path => !OWN.has(path) && SCOPE.test(readFileSync(path, "utf8")));
  const labelled = entries.filter(path => readFileSync(path, "utf8").includes("withAiWorkload("));

  it("every metering entry point is labelled or listed with its reason", () => {
    expect(entries.filter(path => !labelled.includes(path) && !(path in UNLABELLED))).toEqual([]);
  });

  it("the list holds no stale entries (labelled or removed)", () => {
    expect(Object.keys(UNLABELLED).filter(path => !entries.includes(path) || labelled.includes(path))).toEqual([]);
  });

  it("coverage is reported: labelled entry points", () => {
    expect(labelled.length).toBeGreaterThanOrEqual(5);
  });
});
