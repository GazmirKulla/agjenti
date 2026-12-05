import { z } from "zod";
import { createServiceSupabase } from "@/lib/supabase/service";
import { ADAPTER_DIMENSIONS } from "@/lib/benchmark/adapters-dimensions";
import { attentionFingerprint, noticeCandidates, readAttentionEvidence } from "@/lib/business-assistant/attention";
import { applyOwnerFeedback, type AttentionItem, type FeedbackRow } from "@/lib/business-assistant/attention-model";
import { currentWorld, emptyWorld } from "../host/world";
import type { Adapter } from "./types";

const rows = z.record(z.string(), z.array(z.record(z.string(), z.unknown())));
const setup = z.object({ business: z.string().uuid(), user: z.string().uuid(), at: z.string().datetime(), tables: rows,
  modules: z.array(z.string()).default(["leads", "inbox", "orders"]) }).strict();
const input = z.object({ hours: z.number().default(0), checkpoint: z.boolean().default(true), add: rows.optional(),
  choice: z.object({ id: z.string(), state: z.enum(["dismissed","snoozed","resolved"]) }).optional() }).strict();

export const attentionAdapter: Adapter<z.output<typeof setup>,z.output<typeof input>> = {
  subsystem: "attention", dimensions: ADAPTER_DIMENSIONS.attention, setup, input,
  entry: ["src/lib/business-assistant/attention.ts#readAttentionEvidence", "src/lib/business-assistant/attention.ts#noticeCandidates",
    "src/lib/business-assistant/attention-model.ts#applyOwnerFeedback"],
  world(seed) {
    const world = emptyWorld();
    world.tables = structuredClone(seed.tables);
    world.rpcs.business_module_allowed = world.rpcs.current_user_module_allowed = args => seed.modules.includes(String(args?.p_module)) && args?.p_business === seed.business;
    return world;
  },
  start(seed) {
    let previous: AttentionItem[] = [];
    let lastShown: AttentionItem[] = [];
    const feedback: FeedbackRow[] = [];
    return { async turn(turn) {
      const world = currentWorld();
      const now = Date.parse(seed.at) + turn.hours * 3_600_000;
      for (const [table, added] of Object.entries(turn.add ?? {})) (world.tables[table] ??= []).push(...structuredClone(added));
      if (turn.choice) {
        const prior = lastShown.find(item => item.id === turn.choice!.id);
        if (!prior) throw Error("attention_fixture_choice_requires_observed_item");
        feedback.push({ source_id: prior.id, fingerprint: attentionFingerprint(prior), state: turn.choice.state,
          created_at: new Date(now).toISOString(), snoozed_until: turn.choice.state === "snoozed" ? new Date(now + 24 * 3_600_000).toISOString() : null });
      }
      const evidence = await readAttentionEvidence(createServiceSupabase(), { businessId: seed.business, userId: seed.user, slug: "pilot", now });
      if (evidence.unavailable.length) throw Error("attention_evidence_unavailable");
      const items = applyOwnerFeedback(evidence.items, feedback, attentionFingerprint, now);
      const monitored = await readAttentionEvidence(createServiceSupabase(), { businessId: seed.business, userId: seed.user, slug: "pilot", now, previous });
      if (monitored.unavailable.length) throw Error("attention_monitor_evidence_unavailable");
      const candidates = noticeCandidates(monitored.items, previous, feedback, now);
      const unchanged = evidence.items.filter(item => previous.some(prior => prior.id === item.id && attentionFingerprint(prior) === attentionFingerprint(item))).map(item => item.id);
      lastShown = evidence.items;
      if (turn.checkpoint) previous = [...monitored.items, ...previous.filter(p => monitored.retain.includes(p.id) && !monitored.items.some(i => i.id === p.id))];
      return { output: { items, ids: items.map(item => item.id), candidates, unchanged, counts: evidence.counts,
        retained: monitored.retain, resolved: monitored.resolved, reads: world.reads.filter(read => read.kind === "table").map(read => read.name) } };
    } };
  },
};
