import { createServiceSupabase } from "@/lib/supabase/service";
import { withAiUsage } from "@/lib/ai/usage";
import OpenAI from "@/lib/ai/openai";
import { modelFor } from "@/lib/ai/model-roles";
import { prompt } from "@/lib/ai/prompts/files";
import { processConversationMessage } from "@/lib/conversations/process-conversation-message";
import { readTestSession } from "@/lib/agents/test-chat/session";
import type { TrainingPreview } from "@/lib/conversation-training/preview";

/** Prompt text: prompts/burimet/krahasimi-i-propozimit.md */
export const PROPOSAL_COMPARE_PROMPT = () => prompt("burimet/krahasimi-i-propozimit");

export class CompareUnavailable extends Error {}
export class ProposalMissing extends Error {}
export class TestMessageInvalid extends Error {}

export type ProposalSource = { kind?: string; ref?: string; evidence?: string };
export type PendingProposal = { id: string; title: string; body: string; updatedAt: string; source: ProposalSource | null };
/** An active entry about the same topic; `differs` with the AI's one-line `difference` when the two disagree. */
export type CurrentMatch = { id: string; title: string; body: string; updatedAt: string; evidence: string; differs: boolean; difference: string };
export type ProposalComparison = { proposal: PendingProposal; current: CurrentMatch[]; question: string };

const schema = { type: "object", additionalProperties: false, required: ["matches", "question"], properties: {
  question: { type: "string" },
  matches: { type: "array", items: { type: "object", additionalProperties: false, required: ["index", "evidence", "differs", "difference"], properties: {
    index: { type: "integer" }, evidence: { type: "string" }, differs: { type: "boolean" }, difference: { type: "string" } } } } } };

/** A proposal still waiting (inactive, unchanged since it was read); scoped to the business. */
export async function readProposal(businessId: string, id: string): Promise<PendingProposal> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ProposalMissing();
  const { data, error } = await createServiceSupabase().from("knowledge_entries").select("id,title,body,updated_at,is_active,source")
    .eq("business_id", businessId).eq("id", id).maybeSingle();
  if (error) throw new Error("Propozimi nuk u lexua. Provo përsëri.");
  if (!data || data.is_active) throw new ProposalMissing();
  return { id: data.id, title: data.title, body: data.body, updatedAt: data.updated_at, source: (data.source as ProposalSource | null) ?? null };
}

/** Keeps only what the server can check: a real candidate, once, with a quote copied from that same entry. */
export function validMatches(raw: unknown, entries: { id: string; title: string; body: string; updated_at: string }[]): CurrentMatch[] {
  const matches = (raw as { matches?: unknown })?.matches;
  if (!Array.isArray(matches)) throw new CompareUnavailable();
  const seen = new Set<number>();
  return matches.flatMap(match => {
    const { index, evidence, differs, difference } = (match ?? {}) as Record<string, unknown>;
    if (!Number.isInteger(index) || (index as number) < 0 || (index as number) >= entries.length || seen.has(index as number)) return [];
    const entry = entries[index as number];
    if (typeof evidence !== "string" || !evidence.trim() || !(entry.body.includes(evidence) || entry.title.includes(evidence))) return [];
    seen.add(index as number);
    const disagrees = differs === true;
    return [{ id: entry.id, title: entry.title, body: entry.body, updatedAt: entry.updated_at, evidence,
      differs: disagrees, difference: disagrees && typeof difference === "string" ? difference.trim().slice(0, 300) : "" }];
  });
}

/**
 * Mëso Agjentin → Për shqyrtim: the active knowledge about the same topic as one proposal, found by meaning, with where
 * they disagree, and a customer question to try. Nothing changes; the owner decides what stays in use.
 */
export async function compareProposal(businessId: string, id: string, edit?: { title?: unknown; body?: unknown }): Promise<ProposalComparison> {
  const proposal = applyProposalEdit(await readProposal(businessId, id), edit);
  return { proposal, ...await compareWithActiveKnowledge(businessId, proposal, [proposal.id]) };
}

/**
 * The active knowledge about the same topic as one text, found by meaning, with where they disagree. Shared by the
 * review of a proposal and the check before a knowledge write is confirmed; reads only, changes nothing.
 */
export async function compareWithActiveKnowledge(businessId: string, candidate: { title: string; body: string }, excludeIds: string[] = []) {
  const { data, error } = await createServiceSupabase().from("knowledge_entries").select("id,title,body,intent_key,updated_at")
    .eq("business_id", businessId).eq("is_active", true).limit(200);
  if (error) throw new Error("Njohuritë nuk u lexuan. Provo përsëri.");
  const entries = (data ?? []).filter(entry => entry.intent_key !== "service" && !excludeIds.includes(entry.id));
  if (!process.env.OPENAI_API_KEY?.trim()) throw new CompareUnavailable();
  let raw: unknown;
  try {
    const response = await withAiUsage(businessId, () => new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 30000, maxRetries: 0 }).responses.create({
      model: modelFor("utility"), store: false, max_output_tokens: 3000, instructions: PROPOSAL_COMPARE_PROMPT(),
      input: JSON.stringify({ proposal: { title: candidate.title.slice(0, 500), body: candidate.body.slice(0, 4000) },
        candidates: entries.map((entry, index) => ({ index, title: entry.title.slice(0, 500), body: entry.body.slice(0, 3000) })) }),
      text: { format: { type: "json_schema", name: "proposal_compare", strict: true, schema } },
    }));
    if (response.status !== "completed") throw new CompareUnavailable();
    raw = JSON.parse(response.output_text);
  } catch { throw new CompareUnavailable(); }
  const question = typeof (raw as { question?: unknown })?.question === "string" ? ((raw as { question: string }).question).trim().slice(0, 300) : "";
  return { current: validMatches(raw, entries), question };
}

/** The knowledge the agent would read with the proposal in use: the proposal on, the entries it replaces off. */
export function proposalPreview(businessId: string, proposal: Pick<PendingProposal, "id" | "title" | "body">, replaces: string[]): TrainingPreview {
  return { businessId, memories: [], services: [], prices: {}, hiddenKnowledge: replaces,
    knowledge: [{ id: proposal.id, title: proposal.title, body: proposal.body, intent_key: null, updated_at: new Date().toISOString() }] };
}

async function isolatedReply(businessId: string, userId: string, message: string, trainingPreview?: TrainingPreview) {
  const fresh = readTestSession(null, userId, businessId);
  const turn = await processConversationMessage({ mode: "test", businessId, message, hasPhoto: false, state: fresh.state, previousResponseId: null, ...(trainingPreview ? { trainingPreview } : {}) });
  return { reply: turn.reply, knowledge: turn.debug.knowledgeTitles ?? [] };
}

/**
 * One customer message answered twice by the real runtime in test mode: as the agent is now, and with the proposal in
 * use (replacing the chosen entries). Nothing is saved and no customer is messaged.
 */
export async function testProposal(businessId: string, userId: string, id: string, replaces: string[], rawMessage: unknown, edit?: { title?: unknown; body?: unknown }) {
  const message = typeof rawMessage === "string" ? rawMessage.trim() : "";
  if (!message || message.length > 1000) throw new TestMessageInvalid("Shkruaj një mesazh klienti deri në 1,000 shkronja.");
  const proposal = applyProposalEdit(await readProposal(businessId, id), edit);
  const [current, proposed] = await Promise.all([
    isolatedReply(businessId, userId, message),
    isolatedReply(businessId, userId, message, proposalPreview(businessId, proposal, replaces)),
  ]);
  return { message, current, proposed };
}


function applyProposalEdit(proposal: PendingProposal, edit?: { title?: unknown; body?: unknown }): PendingProposal {
  if (!edit) return proposal;
  const title = typeof edit.title === "string" ? edit.title.trim() : "";
  const body = typeof edit.body === "string" ? edit.body.trim() : "";
  if (title.length < 2 || title.length > 500 || body.length < 2 || body.length > 8000)
    throw new TestMessageInvalid("Shkruaj një titull dhe tekst të vlefshëm për propozimin.");
  return { ...proposal, title, body };
}
