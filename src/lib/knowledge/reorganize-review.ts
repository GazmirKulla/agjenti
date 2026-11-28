import { createServiceSupabase } from "@/lib/supabase/service";
import { withAiUsage } from "@/lib/ai/usage";
import OpenAI from "@/lib/ai/openai";
import { modelFor } from "@/lib/agents/model";
import { prompt } from "@/lib/ai/prompts/files";
import { agentProfileContext, readProfile, statedSections } from "@/lib/business-profile/model";
import type { ConfigurationRequest } from "@/lib/agent-configuration/service";
import { isUuid, type TrainingMemory } from "@/lib/agents/training/model";
import { knowledgeSource } from "./context";

/** Prompt text: prompts/burimet/rishikimi-i-njohurive.md */
export const REORGANIZE_REVIEW_PROMPT = () => prompt("burimet/rishikimi-i-njohurive");
export class ReviewUnavailable extends Error {}
export class ReviewStale extends Error {}

type Status = "active" | "off" | "pending";
export type ReviewEntry = { id: string; title: string; body: string; status: Status; updatedAt: string };
export type ReviewedEntry = ReviewEntry & { evidence: string };
export type ReviewAgent = { id: string; updatedAt: string; instructions: string };
export type ReviewLesson = Pick<TrainingMemory, "id" | "revision" | "kind" | "instruction" | "customer_message" | "desired_response">;
const KNOWLEDGE_BATCH = 60;
const LESSON_BATCH = 25;
const KNOWLEDGE_EXCERPT = 3000;
const LESSON_FIELD_EXCERPT = 1000;
const LESSON_COLUMNS = "id,revision,kind,instruction,customer_message,desired_response";
export type ReorganizeItem =
  | { kind: "merge"; key: string; entries: ReviewedEntry[]; keep: string; title: string; body: string; explanation: string }
  | { kind: "profile"; key: string; entries: ReviewedEntry[]; section: "contacts" | "location" | "hours"; stated: boolean; explanation: string }
  | { kind: "conflict"; key: string; entries: ReviewedEntry[]; instructions: string | null; lesson: string | null; lessonIndex: number | null; explanation: string }
  | { kind: "instructions"; key: string; instructions: string; explanation: string };
export type ReorganizeReview = {
  items: ReorganizeItem[];
  checkedAt: string;
  page: number;
  pages: number;
  agent: ReviewAgent | null;
  lessons: ReviewLesson[];
  coverage: { knowledge: number; knowledgeTotal: number; lessons: number; lessonsTotal: number; instructions: boolean; textLimited: boolean };
};

const schema = { type: "object", additionalProperties: false, required: ["items"], properties: { items: { type: "array", items: {
  type: "object", additionalProperties: false,
  required: ["kind", "entries", "evidence", "keep", "title", "body", "profileSection", "instructionsEvidence", "lessonIndex", "lessonEvidence", "explanation"],
  properties: {
    kind: { type: "string", enum: ["merge", "profile", "conflict", "instructions"] },
    entries: { type: "array", items: { type: "integer" } }, evidence: { type: "array", items: { type: "string" } },
    keep: { type: "integer" }, title: { type: "string" }, body: { type: "string" },
    profileSection: { type: "string", enum: ["", "contacts", "location", "hours"] },
    instructionsEvidence: { type: "string" }, lessonIndex: { type: "integer" }, lessonEvidence: { type: "string" }, explanation: { type: "string" },
  } } } } };

type Raw = { kind?: unknown; entries?: unknown; evidence?: unknown; keep?: unknown; title?: unknown; body?: unknown; profileSection?: unknown; instructionsEvidence?: unknown; lessonIndex?: unknown; lessonEvidence?: unknown; explanation?: unknown };
const text = (value: unknown, max: number) => typeof value === "string" ? value.trim().slice(0, max) : "";

/**
 * Keeps only what the server can verify: real entries, each once, each with a quote copied from that same entry; the
 * instructions' quote copied from the instructions; merges only of entries in use, never of proposals; an item that
 * moves a fact to the profile only when the profile states that section (otherwise it asks the owner to fill it in).
 */
export function validReview(raw: unknown, entries: ReviewEntry[], context: { instructions: string; lessons: string[]; stated: string[] }): ReorganizeItem[] {
  const items = (raw as { items?: unknown })?.items;
  if (!Array.isArray(items)) throw new ReviewUnavailable();
  const used = new Set<string>();
  return items.slice(0, 20).flatMap((item: Raw, position): ReorganizeItem[] => {
    const indexes = Array.isArray(item.entries) ? item.entries : [];
    const quotes = Array.isArray(item.evidence) ? item.evidence : [];
    if (indexes.length > 8 || new Set(indexes).size !== indexes.length) return [];
    const picked: ReviewedEntry[] = [];
    for (const [i, index] of indexes.entries()) {
      const entry = Number.isInteger(index) ? entries[index as number] : undefined;
      const quote = typeof quotes[i] === "string" ? (quotes[i] as string) : "";
      if (!entry || !quote.trim() || !(entry.body.includes(quote) || entry.title.includes(quote))) return [];
      picked.push({ ...entry, evidence: quote });
    }
    const explanation = text(item.explanation, 400);
    const key = `${item.kind}:${picked.map(entry => entry.id).join(",")}:${position}`;
    // One entry takes part in one change at a time, so a selection never writes the same entry twice.
    const claim = () => { if (picked.some(entry => used.has(entry.id))) return false; picked.forEach(entry => used.add(entry.id)); return true; };
    const instructionsQuote = typeof item.instructionsEvidence === "string" && item.instructionsEvidence.trim() && context.instructions.includes(item.instructionsEvidence) ? item.instructionsEvidence : null;
    switch (item.kind) {
      case "merge": {
        const keep = Number.isInteger(item.keep) ? entries[item.keep as number] : undefined;
        const title = text(item.title, 500), body = text(item.body, 8000);
        if (picked.length < 2 || picked.some(entry => entry.status !== "active") || !keep || !picked.some(entry => entry.id === keep.id) || title.length < 2 || body.length < 2 || !claim()) return [];
        return [{ kind: "merge", key, entries: picked, keep: keep.id, title, body, explanation }];
      }
      case "profile": {
        const section = item.profileSection;
        if (section !== "contacts" && section !== "location" && section !== "hours") return [];
        if (!picked.length || picked.some(entry => entry.status !== "active") || !claim()) return [];
        return [{ kind: "profile", key, entries: picked, section, stated: context.stated.includes(section), explanation }];
      }
      case "conflict": {
        const lessonIndex = Number.isInteger(item.lessonIndex) && (item.lessonIndex as number) >= 0 ? item.lessonIndex as number : null;
        const quote = typeof item.lessonEvidence === "string" ? item.lessonEvidence : "";
        const lesson = lessonIndex !== null && quote.trim() && context.lessons[lessonIndex]?.includes(quote) ? quote : null;
        if (picked.some(entry => entry.status === "pending") || picked.length + (instructionsQuote ? 1 : 0) + (lesson ? 1 : 0) < 2) return [];
        return [{ kind: "conflict", key, entries: picked, instructions: instructionsQuote, lesson, lessonIndex: lesson ? lessonIndex : null, explanation }];
      }
      case "instructions":
        return instructionsQuote ? [{ kind: "instructions", key, instructions: instructionsQuote, explanation }] : [];
      default: return [];
    }
  });
}

/** What the business's agent reads, gathered for one review; scoped to the business. */
async function gather(businessId: string, pendingIds: string[], page: number) {
  const knowledgeOffset = page * KNOWLEDGE_BATCH;
  const lessonOffset = page * LESSON_BATCH;
  const db = createServiceSupabase();
  const [knowledge, business, agent, lessons] = await Promise.all([
    db.from("knowledge_entries").select("id,title,body,intent_key,is_active,updated_at", { count: "exact" }).eq("business_id", businessId).or("intent_key.is.null,intent_key.neq.service").order("sort_order").order("id").range(knowledgeOffset, knowledgeOffset + KNOWLEDGE_BATCH - 1),
    db.from("businesses").select("name,timezone,public_profile").eq("id", businessId).maybeSingle(),
    db.from("ai_agents").select("id,instructions,updated_at").eq("business_id", businessId).eq("is_active", true).maybeSingle(),
    db.from("agent_training_memories").select(LESSON_COLUMNS, { count: "exact" }).eq("business_id", businessId).eq("is_active", true).order("updated_at", { ascending: false }).order("id").range(lessonOffset, lessonOffset + LESSON_BATCH - 1),
  ]);
  if (knowledge.error || business.error || agent.error || lessons.error) throw new Error("Informacioni i Agjentit nuk u lexua. Provo përsëri.");
  const entries: ReviewEntry[] = (knowledge.data ?? []).map(row => ({
    id: row.id, title: row.title, body: row.body, updatedAt: row.updated_at,
    status: row.is_active ? "active" : pendingIds.includes(row.id) ? "pending" : "off" }));
  const profile = readProfile(business.data?.public_profile);
  const instructions = agent.data?.instructions ?? "";
  const reviewedLessons = (lessons.data ?? []) as ReviewLesson[];
  const lessonTexts = reviewedLessons.map(lesson =>
    [lesson.instruction.slice(0, LESSON_FIELD_EXCERPT), lesson.customer_message && `Klienti: ${lesson.customer_message.slice(0, LESSON_FIELD_EXCERPT)}`,
      lesson.desired_response && `Përgjigjja: ${lesson.desired_response.slice(0, LESSON_FIELD_EXCERPT)}`].filter(Boolean).join(" · "));
  return {
    entries, instructions, reviewedLessons, lessons: lessonTexts,
    agent: agent.data ? { id: agent.data.id, updatedAt: agent.data.updated_at, instructions: agent.data.instructions ?? "" } : null,
    pages: Math.max(1, Math.ceil((knowledge.count ?? entries.length) / KNOWLEDGE_BATCH), Math.ceil((lessons.count ?? reviewedLessons.length) / LESSON_BATCH)),
    profileText: agentProfileContext(profile, business.data?.name ?? "", business.data?.timezone ?? null) ?? "", stated: statedSections(profile) as string[],
    coverage: {
      knowledge: entries.length, knowledgeTotal: knowledge.count ?? entries.length,
      lessons: lessonTexts.length, lessonsTotal: lessons.count ?? lessonTexts.length,
      instructions: Boolean(instructions),
      textLimited: entries.some(entry => entry.body.length > KNOWLEDGE_EXCERPT)
        || reviewedLessons.some(lesson => [lesson.instruction, lesson.customer_message, lesson.desired_response].some(field => field.length > LESSON_FIELD_EXCERPT)),
    },
  };
}

/** Mëso Agjentin → Rishiko dhe riorganizo: a reviewed plan; nothing changes until the owner applies what they choose. */
export async function reviewAgentKnowledge(businessId: string, pendingIds: string[], page = 0): Promise<ReorganizeReview> {
  if (!Number.isSafeInteger(page) || page < 0 || page > 10000) throw new Error("Grupi i shqyrtimit nuk është i vlefshëm.");
  const data = await gather(businessId, pendingIds, page);
  if (page >= data.pages) throw new Error("Ky grup nuk ekziston më. Nis nga grupi i parë.");
  const result = { checkedAt: new Date().toISOString(), coverage: data.coverage, page, pages: data.pages, agent: data.agent, lessons: data.reviewedLessons };
  if (!data.entries.length && !data.instructions && !data.lessons.length) return { ...result, items: [] };
  if (!process.env.OPENAI_API_KEY?.trim()) throw new ReviewUnavailable();
  let raw: unknown;
  try {
    const response = await withAiUsage(businessId, () => new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 60000, maxRetries: 0 }).responses.create({
      model: modelFor("utility"), store: false, max_output_tokens: 8000, instructions: REORGANIZE_REVIEW_PROMPT(),
      input: JSON.stringify({
        entries: data.entries.map((entry, index) => ({ index, status: entry.status, title: entry.title, body: entry.body.slice(0, KNOWLEDGE_EXCERPT) })),
        profile: data.profileText, instructions: data.instructions, lessons: data.lessons.map((lesson, index) => ({ index, text: lesson })),
      }),
      text: { format: { type: "json_schema", name: "reorganize_review", strict: true, schema } },
    }));
    if (response.status !== "completed") throw new ReviewUnavailable();
    raw = JSON.parse(response.output_text);
  } catch { throw new ReviewUnavailable(); }
  return { ...result, items: validReview(raw, data.entries, data) };
}

/** The owner's choice for one item, sent back with the versions they reviewed. */
export type ReorganizeChoice =
  | { kind: "merge"; keep: { id: string; expected: string }; title: string; body: string; off: { id: string; expected: string }[] }
  /** A move to the profile switches entries off; a settled conflict may also switch the chosen (switched-off) side on. */
  | { kind: "off"; off: { id: string; expected: string }[]; on?: { id: string; expected: string } }
  | { kind: "knowledge"; id: string; expected: string; title: string; body: string }
  | { kind: "instructions"; id: string; expected: string; instructions: string; fact?: { id: string; title: string; body: string } }
  | { kind: "lesson"; id: string; revision: number; instruction: string; customerMessage: string; desiredResponse: string };

const isId = isUuid;
const stamp = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value));
const pair = (value: unknown) => { const { id, expected } = (value ?? {}) as { id?: unknown; expected?: unknown }; return isId(id) && stamp(expected) ? { id, expected } : null; };

/**
 * The chosen items as one configuration change, applied whole or not at all: a merge saves the merged text in the kept
 * entry and switches the others off; moving to the profile or settling a conflict switches entries off. Nothing is
 * deleted (switched-off entries stay with their status), and each write is against the version the owner reviewed.
 */
export type LessonTarget = Pick<TrainingMemory, "id" | "kind" | "is_active" | "revision" | "workflow_id" | "step_key" | "visual_flow_id" | "visual_node_id">;

export function reorganizeRequests(raw: unknown, lessons: LessonTarget[] = []): ConfigurationRequest[] {
  const requiredText = (value: unknown, max: number, min = 1) => {
    if (typeof value !== "string" || value.length > max || value.trim().length < min) throw new Error("Plotëso tekstin brenda kufirit të lejuar.");
    return value.trim();
  };
  if (!Array.isArray(raw) || !raw.length || raw.length > 20) throw new Error("Zgjidh të paktën një ndryshim.");
  const requests: ConfigurationRequest[] = [];
  const touched = new Set<string>();
  const once = (id: string) => { if (touched.has(id)) throw new Error("I njëjti material është në dy ndryshime. Bashkoji korrigjimet në një zgjedhje."); touched.add(id); };
  for (const choice of raw as Record<string, unknown>[]) {
    if (choice?.kind === "knowledge" || choice?.kind === "instructions") {
      const target = pair(choice);
      if (!target) throw new Error("Versioni i ndryshimit nuk është i vlefshëm.");
      once(target.id);
      if (choice.kind === "knowledge") {
        requests.push({ type: "knowledge.save", ...target, title: requiredText(choice.title, 500, 2), body: requiredText(choice.body, 8000, 2) });
      } else {
        requests.push({ type: "agent.update", ...target, instructions: requiredText(choice.instructions, 8000) });
        if (choice.fact !== undefined) {
          const fact = (choice.fact ?? {}) as Record<string, unknown>;
          if (!isId(fact.id)) throw new Error("Njohuria e re nuk ka identitet të vlefshëm.");
          once(fact.id);
          requests.push({ type: "knowledge.save", newId: fact.id, title: requiredText(fact.title, 500, 2), body: requiredText(fact.body, 8000, 2), source: knowledgeSource("instructions") });
        }
      }
      continue;
    }
    if (choice?.kind === "lesson") {
      if (!isId(choice.id) || !Number.isSafeInteger(choice.revision)) throw new Error("Versioni i mësimit nuk është i vlefshëm.");
      const lesson = lessons.find(row => row.id === choice.id && row.is_active && row.revision === choice.revision);
      if (!lesson) throw new ReviewStale("Mësimi ndryshoi ndërkohë. Rishiko përsëri.");
      once(lesson.id);
      requests.push({
        type: "training.save", id: lesson.id, revision: lesson.revision, kind: lesson.kind,
        instruction: requiredText(choice.instruction, 1500),
        ...(lesson.kind === "example" ? { customerMessage: requiredText(choice.customerMessage, 2000), desiredResponse: requiredText(choice.desiredResponse, 3000) } : {}),
        workflowId: lesson.workflow_id, stepKey: lesson.step_key, visualFlowId: lesson.visual_flow_id, visualNodeId: lesson.visual_node_id,
      });
      continue;
    }
    const off = (Array.isArray(choice?.off) ? choice.off : []).map(pair);
    if (off.some(item => !item) || off.length > 8) throw new Error("Zgjedhja nuk është e vlefshme.");
    if (choice?.kind === "merge") {
      const keep = pair(choice.keep);
      const title = text(choice.title, 500), body = text(choice.body, 8000);
      if (!keep || title.length < 2 || body.length < 2 || !off.length) throw new Error("Zgjedhja nuk është e vlefshme.");
      once(keep.id);
      requests.push({ type: "knowledge.save", id: keep.id, title, body, expected: keep.expected });
    } else {
      const on = choice?.on === undefined ? null : pair(choice.on);
      if (choice?.kind !== "off" || (choice.on !== undefined && !on) || (!off.length && !on)) throw new Error("Zgjedhja nuk është e vlefshme.");
      // The owner chose the switched-off side of a conflict: it is put back in use in the same change.
      if (on) { once(on.id); requests.push({ type: "knowledge.active", id: on.id, is_active: true, expected: on.expected }); }
    }
    for (const item of off as { id: string; expected: string }[]) { once(item.id); requests.push({ type: "knowledge.active", id: item.id, is_active: false, expected: item.expected }); }
  }
  return requests;
}
