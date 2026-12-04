import { z } from "zod";
import { ADAPTER_DIMENSIONS } from "@/lib/benchmark/adapters-dimensions";
import { classifyBusiness } from "@/lib/discovery/proposal";
import type { Draft } from "@/lib/business-intelligence/model";
import { singleCallAdapter } from "./single";

/**
 * Business Discovery through its production classifier: what kind of business the collected facts describe and
 * what it offers. The output is the server's checked signals (unknown types fall to "other", offerings are limited
 * to the type's), so the benchmark sees exactly what onboarding would use.
 */
const fact = z.object({ field: z.string().min(1), value: z.string().nullable(), evidence: z.string().nullable().default(null),
  source: z.string().default("website"), sourceRef: z.string().default("benchmark"), confidence: z.number().min(0).max(1).default(0.8) }).strict();
export const discoveryInput = z.object({ entities: z.array(z.object({ target: z.string().min(1), facts: z.array(fact).min(1) }).strict()).min(1) }).strict();

export const discoveryAdapter = singleCallAdapter({
  subsystem: "discovery",
  entry: ["src/lib/discovery/proposal.ts#classifyBusiness"],
  dimensions: ADAPTER_DIMENSIONS.discovery,
  setup: z.object({}).strict(), input: discoveryInput,
  call: async (_setup, input) => {
    const at = "2026-12-01T09:00:00.000Z";
    const draft = { entities: input.entities.map((e, i) => ({ id: `e${i + 1}`, target: e.target,
      facts: e.facts.map(f => ({ ...f, createdAt: at, updatedAt: at, confirmedByUser: false })) })), conflicts: [], missingInformation: [], suggestedClarifications: [] } as unknown as Draft;
    const signals = await classifyBusiness(draft);
    return { output: { ...signals }, text: JSON.stringify(signals) };
  },
});
