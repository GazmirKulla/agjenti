import { z } from "zod";
import { ADAPTER_DIMENSIONS } from "@/lib/benchmark/adapters-dimensions";
import { proposeInstructionSplit, type CurrentSettings } from "@/lib/agents/instruction-facts";
import { compareWithActiveKnowledge } from "@/lib/knowledge/proposal-compare";
import { BENCHMARK_BUSINESS } from "./customer";
import { singleCallAdapter } from "./single";

/**
 * Knowledge intelligence through its two production readers: the review of the agent's instructions (facts that
 * belong in Knowledge, repeats of a setting, statements against a setting) and the comparison of a proposed entry
 * with the active knowledge on the same topic (which entries it replaces, what to ask the owner).
 */
const settings = z.object({ missingKnowledge: z.string(), escalation: z.string(), language: z.string(), tone: z.string(), length: z.string(), emoji: z.string() }).strict();
export const knowledgeSetup = z.object({
  knowledge: z.array(z.object({ id: z.string().uuid(), title: z.string().min(1), body: z.string().min(1) }).strict()).default([]),
}).strict();
export const knowledgeInput = z.discriminatedUnion("op", [
  z.object({ op: z.literal("review_instructions"), instructions: z.string().min(1), settings: settings.optional() }).strict(),
  z.object({ op: z.literal("compare"), title: z.string().min(1), body: z.string().min(1) }).strict(),
]);

export const knowledgeAdapter = singleCallAdapter({
  subsystem: "knowledge",
  entry: ["src/lib/agents/instruction-facts.ts#proposeInstructionSplit", "src/lib/knowledge/proposal-compare.ts#compareWithActiveKnowledge"],
  dimensions: ADAPTER_DIMENSIONS.knowledge,
  setup: knowledgeSetup, input: knowledgeInput,
  world: (setup, world) => {
    world.tables.knowledge_entries = setup.knowledge.map(k => ({ ...k, business_id: BENCHMARK_BUSINESS, is_active: true, intent_key: null, updated_at: "2026-12-01T09:00:00.000Z" }));
  },
  call: async (_setup, input) => {
    if (input.op === "review_instructions") {
      const split = await proposeInstructionSplit(input.instructions, input.settings as CurrentSettings | undefined);
      return { output: { ...split, factCount: split.facts.length }, text: JSON.stringify(split) };
    }
    const compared = await compareWithActiveKnowledge(BENCHMARK_BUSINESS, { title: input.title, body: input.body });
    return { output: { ...compared, replaces: compared.current.map(c => c.id) }, text: JSON.stringify(compared) };
  },
});
