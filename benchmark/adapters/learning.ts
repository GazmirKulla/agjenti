import { z } from "zod";
import { ADAPTER_DIMENSIONS } from "@/lib/benchmark/adapters-dimensions";
import { consolidate } from "@/lib/conversation-training/analysis";
import type { Candidate } from "@/lib/conversation-training/analysis-model";
import { singleCallAdapter } from "./single";

/**
 * Learning through the production consolidation of findings from past conversations: the model only groups ids
 * of the same finding; the server merges them and keeps each finding's evidence. The output lists the merged
 * findings with the ids each one came from, so a scenario can check what was joined and what was kept apart.
 */
const candidate = z.object({
  id: z.string().min(1), kind: z.enum(["product", "service", "knowledge", "profile", "workflow", "gap"]), name: z.string().min(1), body: z.string(),
  field: z.string().nullable().default(null), category: z.string().nullable().default(null),
  saidBy: z.enum(["owner", "agent"]).default("owner"), quote: z.string().default(""),
}).strict();
export const learningInput = z.object({ candidates: z.array(candidate).min(1) }).strict();

export const learningAdapter = singleCallAdapter({
  subsystem: "learning",
  entry: ["src/lib/conversation-training/analysis.ts#consolidate"],
  dimensions: ADAPTER_DIMENSIONS.learning,
  setup: z.object({}).strict(), input: learningInput,
  call: async (_setup, input) => {
    const candidates = input.candidates.map(c => ({ id: c.id, kind: c.kind, name: c.name, body: c.body, field: c.field, category: c.category,
      prices: [], explicit: true, confidence: "high", saidBy: c.saidBy, count: 1,
      evidence: [{ thread: `t-${c.id}`, at: "2026-12-01T09:00:00.000Z", speaker: c.saidBy === "owner" ? "business" : "agent", quote: c.quote || c.body }] })) as unknown as Candidate[];
    const merged = await consolidate(candidates);
    const groups = merged.map(m => ({ kind: m.kind, name: m.name, from: m.evidence.map(e => e.thread.slice(2)).sort() }));
    // sources: which findings ended up together, whatever name the reading gave the group.
    return { output: { groups, count: groups.length, sources: groups.map(g => g.from) }, text: JSON.stringify(groups) };
  },
});
