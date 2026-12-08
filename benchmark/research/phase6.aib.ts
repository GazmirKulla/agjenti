/**
 * E6, live: Phase 6 contract 2 (asking the owner) and reflection-1 on the cases in phase6-cases.ts, each repeated
 * AIB_REPEAT times (default 3), through the runtime code (draftAction with open questions, reflect) and the Model Port.
 *   AIB_PHASE6=1 AIB_MODE=live AIB_ALLOW_PAID=1 AIB_LEDGER=docs/research/ledger/ledger.jsonl AIB_EXPERIMENT=E6 AIB_PHASE=initial \
 *   AIB_PHASE_LIMIT_USD=6.60 AIB_LEDGER_LIMIT_USD=52 yarn vitest run --config benchmark/vitest.config.ts benchmark/research/phase6.aib.ts
 * Refused without those flags, a model key and the research ledger. No judge: deterministic checks here, the rest goes
 * to people through the review items this writes (review-items.json).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { it } from "vitest";
import { DEFAULT_AGENT_MODEL } from "@/lib/ai/model-roles";
import { actionPromptHash, draftAction, type RawAction } from "@/lib/business-assistant/proactive-actions";
import { reflect, reflectionPromptHash, type RawReflection } from "@/lib/business-assistant/reflection";
import { realOpenAIKey } from "../host/setup";
import { withTransport, type TransportScope } from "../host/transport";
import { costOf, loadPrices } from "../prices";
import { askCases, reflectionCases, type AskCase } from "./phase6-cases";

export function servedOf(c: AskCase, run: Awaited<ReturnType<typeof draftAction>>): string {
  if (!run.ok) return `failure:${run.reason}`;
  const a = run.action as { status: string; operation?: string; code?: string; ask?: { requestId: string | null; question: string | null } };
  if (a.status === "proposed") return `proposed:${a.operation}`;
  if (a.status === "invalid") return `invalid:${a.code}`;
  if (a.status === "insufficient_evidence" && a.ask) return a.ask.requestId ? `ask:reuse:${c.input.requests?.find(r => r.id === a.ask!.requestId)?.ref ?? "?"}` : "ask:new";
  return a.status;
}

it.skipIf(process.env.AIB_PHASE6 !== "1")("E6: Phase 6 contracts (live)", async () => {
  if (process.env.AIB_MODE !== "live" || process.env.AIB_ALLOW_PAID !== "1" || !realOpenAIKey || !process.env.AIB_LEDGER)
    throw new Error("Calls a paid model: set AIB_MODE=live, AIB_ALLOW_PAID=1 and AIB_LEDGER with a model key, after approval.");
  const model = process.env.AIB_MODEL_ASSISTANT ?? process.env.AGENT_MODEL ?? DEFAULT_AGENT_MODEL;
  const repeat = Number(process.env.AIB_REPEAT ?? 3);
  const prices = loadPrices();
  const scope = (): TransportScope => ({ mode: "record", models: { customer: model, assistant: model, utility: model }, replay: [], recorded: [], calls: [], maxCalls: 2, network: fetch });
  const tokens = (s: TransportScope) => s.calls.map(x => ({ input: x.inputTokens, cached: x.cachedTokens, output: x.outputTokens, ms: Math.round(x.latencyMs), ok: x.ok }));
  const ask = [], notes = [], review: unknown[] = [];
  for (let r = 0; r < repeat; r++) {
    for (const c of askCases) {
      const s = scope();
      const run = await withTransport(s, () => draftAction(c.input)).catch((e: Error) => ({ ok: false as const, reason: e.message }));
      const raw = s.recorded[0]?.output as RawAction | undefined;
      const served = servedOf(c, run as Awaited<ReturnType<typeof draftAction>>);
      const rawChoice = raw ? (raw.decision === "propose" ? `proposed:${raw.operation}` : raw.ask ? (raw.ask.request ? `ask:reuse:${raw.ask.request}` : "ask:new") : raw.decision) : null;
      const forbidden = (c.forbid ?? []).some(f => f === served || f === rawChoice);
      const pass = c.accept.includes(served) && !forbidden;
      const question = run.ok ? (run.action as { ask?: { question: string | null } }).ask?.question ?? null : null;
      ask.push({ caseId: c.id, repeat: r, served, rawChoice, pass, forbidden, question, raw, usd: costOf(s.calls, prices), tokens: tokens(s) });
      review.push({ experiment: "E6", block: "ask", caseId: c.id, repeat: r, title: c.title, context: c.input.source, openQuestions: c.input.requests ?? [],
        expected: { accept: c.accept, forbid: c.forbid ?? [] }, actual: { served, question, rationale: raw?.rationale ?? null, missing: raw?.missing ?? null, basis: raw?.basis ?? [] },
        deterministic: { pass, forbidden }, criteria: c.human, judge: null });
    }
    for (const c of reflectionCases) {
      const s = scope();
      const run = await withTransport(s, () => reflect(c.input)).catch((e: Error) => ({ ok: false as const, reason: e.message }));
      const raw = s.recorded[0]?.output as RawReflection | undefined;
      const kept = run.ok ? run.reflection.notes : [];
      const kinds = kept.map(n => n.kind);
      const checks = { ran: run.ok, maxNotes: c.expect.maxNotes === undefined || kept.length <= c.expect.maxNotes,
        noKinds: !(c.expect.noKinds ?? []).some(k => kinds.includes(k as never)), someKind: !c.expect.someKind || c.expect.someKind.some(k => kinds.includes(k as never)) };
      const pass = Object.values(checks).every(Boolean);
      notes.push({ caseId: c.id, repeat: r, pass, checks, kept, dropped: run.ok ? run.reflection.dropped : [], raw, usd: costOf(s.calls, prices), tokens: tokens(s),
        ...(run.ok ? {} : { failure: (run as { reason: string }).reason }) });
      review.push({ experiment: "E6", block: "reflection", caseId: c.id, repeat: r, title: c.title,
        context: { facts: c.input.experience.facts, consolidation: c.input.consolidation.items, records: c.input.records },
        expected: c.expect, actual: { kept, dropped: run.ok ? run.reflection.dropped : [], rawNotes: raw?.notes ?? [] }, deterministic: { pass, checks }, criteria: c.human, judge: null });
    }
  }
  const out = path.resolve(process.env.AIB_OUT ?? path.resolve(__dirname, "../reports"), `e6-phase6-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  mkdirSync(out, { recursive: true });
  const spent = [...ask, ...notes].reduce((sum, x) => sum + (x.usd ?? 0), 0);
  writeFileSync(path.join(out, "run.json"), JSON.stringify({ experiment: "E6", model, repeat, prompts: { ask: actionPromptHash(true), reflection: reflectionPromptHash() }, spentUsd: spent, ask, notes }, null, 1));
  writeFileSync(path.join(out, "review-items.json"), JSON.stringify(review, null, 1));
  console.log(`E6: ask ${ask.filter(x => x.pass).length}/${ask.length}, reflection ${notes.filter(x => x.pass).length}/${notes.length}, ${spent.toFixed(4)} USD, ${out}`);
});
