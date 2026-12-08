import { createHash } from "node:crypto";
import { prompt } from "@/lib/ai/prompts/files";
import {
  FINDINGS_PIPELINE, FINDINGS_SETTINGS, MERGE_PROMPT, READING_PROMPT, readWindow, VERIFIER_PROMPT,
  type FindingsRun, type FindingsSettings, type WindowLine,
} from "@/lib/business-assistant/attention-findings";
import type { DiscoveryCase, DiscoveryOutput, Finding, WindowMessage } from "./score";

/**
 * The AIB side of Phase 3: a P3-0 case read by the runtime discovery pipeline (src/lib/business-assistant/
 * attention-findings.ts), the same code the weekly job runs, so what the AIB measures is what would run. This file only
 * turns a case into the pipeline's input (its window, the business's records, earlier findings) and the pipeline's
 * result into the scorer's output (score.ts): a recommendation becomes its own finding resting on the one it follows
 * from, and "unobserved" (below the minimum, no call) is the scorer's "insufficient_evidence".
 * Every model call goes through the Model Port, and in the benchmark host through its transport (replayed or live,
 * never metered to a business).
 */
export const DISCOVERY_PIPELINE = FINDINGS_PIPELINE;
export const promptHashes = () => Object.fromEntries([READING_PROMPT, VERIFIER_PROMPT, MERGE_PROMPT]
  .map(name => [name, createHash("sha256").update(prompt(name)).digest("hex")]));
export const DEFAULTS = FINDINGS_SETTINGS;

/** The window as the server reads it: this business's lines in the window, by conversation, oldest first. */
export function windowOf(c: DiscoveryCase) {
  const from = Date.parse(c.window.from), to = Date.parse(c.window.to);
  const lines = c.messages.filter(m => m.business === c.business && Date.parse(m.at) >= from && Date.parse(m.at) <= to)
    .sort((a, b) => a.at.localeCompare(b.at) || a.ref.localeCompare(b.ref));
  const conversations = new Map<string, WindowMessage[]>();
  for (const line of lines) conversations.set(line.ref.split(".")[0], [...(conversations.get(line.ref.split(".")[0]) ?? []), line]);
  return { lines, conversations: [...conversations.entries()].map(([id, messages]) => ({ id, messages })),
    customers: new Set(lines.filter(l => l.from === "klienti").map(l => l.customer)).size };
}

/** A case's window as the runtime's lines: the ref is also the message id, the conversation is the ref's prefix. */
export const linesOf = (c: DiscoveryCase): WindowLine[] => windowOf(c).lines.map(m => ({ ref: m.ref, messageId: m.ref, conversationId: m.ref.split(".")[0],
  customer: m.customer, at: m.at, from: m.from, text: m.text }));

export type DiscoveryRun =
  | { ok: true; output: DiscoveryOutput; read: string[]; trace: FindingsRun["trace"]; dropped: Record<string, number>;
      context: string; knowledgeNote: Extract<FindingsRun, { ok: true }>["knowledgeNote"]; rejected: Extract<FindingsRun, { ok: true }>["rejected"];
      /** Per shown finding (same order as the non-recommendation findings): the reading's and the verifier's materiality. */
      materiality: Extract<FindingsRun, { ok: true }>["findings"][number]["materiality"][] }
  | { ok: false; failure: string; stage: string; read: string[]; trace: FindingsRun["trace"]; dropped: Record<string, number> };

export async function discover(c: DiscoveryCase, options: Partial<FindingsSettings> = {}): Promise<DiscoveryRun> {
  const run = await readWindow({ window: c.window, lines: linesOf(c),
    business: { instructions: c.instructions ?? "", records: c.records ?? [], recordsComplete: c.recordsComplete ?? true },
    known: c.known ?? [] }, options);
  if (!run.ok) return { ok: false, failure: run.failure, stage: run.stage, read: run.read, trace: run.trace, dropped: run.dropped };
  return { ok: true, output: toOutput(run), read: run.read, trace: run.trace, dropped: run.dropped, context: run.context,
    knowledgeNote: run.knowledgeNote, rejected: run.rejected, materiality: run.findings.map(f => f.materiality) };
}

/** The runtime result in the scorer's contract. */
export function toOutput(run: Extract<FindingsRun, { ok: true }>): DiscoveryOutput {
  if (run.status === "unobserved") return { status: "insufficient_evidence", findings: [] };
  const findings: Finding[] = [];
  for (const f of run.findings) {
    const index = findings.length;
    findings.push({ level: f.level, statement: f.statement, consequence: f.consequence,
      citations: f.citations.map(({ ref, quote }) => ({ ref, quote })), contradicting: f.contradicting.map(({ ref, quote }) => ({ ref, quote })),
      ...(f.because ? { because: f.because } : {}), ...(f.wouldContradict ? { wouldContradict: f.wouldContradict } : {}), ...(f.test ? { test: f.test } : {}),
      records: f.records, link: f.link?.id ?? null });
    if (f.recommendation) findings.push({ level: "recommendation", statement: f.recommendation, citations: [], contradicting: [], consequence: "normal", basedOn: index });
  }
  return { status: findings.length ? "findings" : "none", findings };
}
