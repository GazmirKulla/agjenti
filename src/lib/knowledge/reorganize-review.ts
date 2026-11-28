import { createServiceSupabase } from "@/lib/supabase/service";
import { withAiUsage } from "@/lib/ai/usage";
import OpenAI from "@/lib/ai/openai";
import { modelFor } from "@/lib/agents/model";
import { prompt } from "@/lib/ai/prompts/files";
import { agentProfileContext, readProfile, statedSections } from "@/lib/business-profile/model";
import type { ConfigurationRequest } from "@/lib/agent-configuration/service";

/** Prompt text: prompts/burimet/rishikimi-i-njohurive.md */
export const REORGANIZE_REVIEW_PROMPT = () => prompt("burimet/rishikimi-i-njohurive");
export class ReviewUnavailable extends Error {}

type Status = "active" | "off" | "pending";
export type ReviewEntry = { id: string; title: string; body: string; status: Status; updatedAt: string };
export type ReviewedEntry = ReviewEntry & { evidence: string };
export type ReorganizeItem =
  | { kind: "merge"; key: string; entries: ReviewedEntry[]; keep: string; title: string; body: string; explanation: string }
  | { kind: "profile"; key: string; entries: ReviewedEntry[]; section: "contacts" | "location" | "hours"; stated: boolean; explanation: string }
  | { kind: "conflict"; key: string; entries: ReviewedEntry[]; instructions: string | null; lesson: string | null; explanation: string }
  | { kind: "instructions"; key: string; instructions: string; explanation: string };
export type ReorganizeReview = {
  items: ReorganizeItem[];
  checkedAt: string;
  coverage: { knowledge: number; knowledgeTotal: number; lessons: number; lessonsTotal: number; instructions: boolean; textLimited: boolean };
};

const schema = { type: "object", additionalProperties: false, required: ["items"], properties: { items: { type: "array", items: {
  type: "object", additionalProperties: false,
  required: ["kind", "entries", "evidence", "keep", "title", "body", "profileSection", "instructionsEvidence", "lessonIndex", "explanation"],
  properties: {
    kind: { type: "string", enum: ["merge", "profile", "conflict", "instructions"] },
    entries: { type: "array", items: { type: "integer" } }, evidence: { type: "array", items: { type: "string" } },
    keep: { type: "integer" }, title: { type: "string" }, body: { type: "string" },
    profileSection: { type: "string", enum: ["", "contacts", "location", "hours"] },
    instructionsEvidence: { type: "string" }, lessonIndex: { type: "integer" }, explanation: { type: "string" },
  } } } } };

type Raw = { kind?: unknown; entries?: unknown; evidence?: unknown; keep?: unknown; title?: unknown; body?: unknown; profileSection?: unknown; instructionsEvidence?: unknown; lessonIndex?: unknown; explanation?: unknown };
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
        const lesson = Number.isInteger(item.lessonIndex) && (item.lessonIndex as number) >= 0 ? context.lessons[item.lessonIndex as number] ?? null : null;
        if (picked.some(entry => entry.status === "pending") || picked.length + (instructionsQuote ? 1 : 0) + (lesson ? 1 : 0) < 2) return [];
        return [{ kind: "conflict", key, entries: picked, instructions: instructionsQuote, lesson, explanation }];
      }
      case "instructions":
        return instructionsQuote ? [{ kind: "instructions", key, instructions: instructionsQuote, explanation }] : [];
      default: return [];
    }
  });
}

/** What the business's agent reads, gathered for one review; scoped to the business. */
async function gather(businessId: string, pendingIds: string[]) {
  const db = createServiceSupabase();
  const [knowledge, business, agent, lessons] = await Promise.all([
    db.from("knowledge_entries").select("id,title,body,intent_key,is_active,updated_at", { count: "exact" }).eq("business_id", businessId).or("intent_key.is.null,intent_key.neq.service").order("sort_order").order("id").limit(150),
    db.from("businesses").select("name,timezone,public_profile").eq("id", businessId).maybeSingle(),
    db.from("ai_agents").select("instructions").eq("business_id", businessId).eq("is_active", true).maybeSingle(),
    db.from("agent_training_memories").select("instruction,customer_message,desired_response", { count: "exact" }).eq("business_id", businessId).eq("is_active", true).order("updated_at", { ascending: false }).order("id").limit(40),
  ]);
  if (knowledge.error || business.error || agent.error || lessons.error) throw new Error("Informacioni i Agjentit nuk u lexua. Provo përsëri.");
  const entries: ReviewEntry[] = (knowledge.data ?? []).map(row => ({
    id: row.id, title: row.title, body: row.body, updatedAt: row.updated_at,
    status: row.is_active ? "active" : pendingIds.includes(row.id) ? "pending" : "off" }));
  const profile = readProfile(business.data?.public_profile);
  const instructions = agent.data?.instructions?.trim() ?? "";
  const lessonTexts = (lessons.data ?? []).map(lesson =>
    [lesson.instruction, lesson.customer_message && `Klienti: ${lesson.customer_message}`, lesson.desired_response && `Përgjigjja: ${lesson.desired_response}`].filter(Boolean).join(" · "));
  return {
    entries, profile, instructions: instructions.slice(0, 6000),
    lessons: lessonTexts.map(lesson => lesson.slice(0, 600)),
    profileText: agentProfileContext(profile, business.data?.name ?? "", business.data?.timezone ?? null) ?? "", stated: statedSections(profile) as string[],
    coverage: {
      knowledge: entries.length, knowledgeTotal: knowledge.count ?? entries.length,
      lessons: lessonTexts.length, lessonsTotal: lessons.count ?? lessonTexts.length,
      instructions: Boolean(instructions),
      textLimited: instructions.length > 6000 || lessonTexts.some(lesson => lesson.length > 600)
        || entries.some(entry => entry.title.length > 300 || entry.body.length > 2000),
    },
  };
}

/** Mëso Agjentin → Rishiko dhe riorganizo: a reviewed plan; nothing changes until the owner applies what they choose. */
export async function reviewAgentKnowledge(businessId: string, pendingIds: string[]): Promise<ReorganizeReview> {
  const data = await gather(businessId, pendingIds);
  if (!data.entries.length && !data.instructions && !data.lessons.length) return { items: [], checkedAt: new Date().toISOString(), coverage: data.coverage };
  if (!process.env.OPENAI_API_KEY?.trim()) throw new ReviewUnavailable();
  let raw: unknown;
  try {
    const response = await withAiUsage(businessId, () => new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 60000, maxRetries: 0 }).responses.create({
      model: modelFor("utility"), store: false, max_output_tokens: 8000, instructions: REORGANIZE_REVIEW_PROMPT(),
      input: JSON.stringify({
        entries: data.entries.map((entry, index) => ({ index, status: entry.status, title: entry.title.slice(0, 300), body: entry.body.slice(0, 2000) })),
        profile: data.profileText, instructions: data.instructions, lessons: data.lessons.map((lesson, index) => ({ index, text: lesson })),
      }),
      text: { format: { type: "json_schema", name: "reorganize_review", strict: true, schema } },
    }));
    if (response.status !== "completed") throw new ReviewUnavailable();
    raw = JSON.parse(response.output_text);
  } catch { throw new ReviewUnavailable(); }
  return { items: validReview(raw, data.entries, data), checkedAt: new Date().toISOString(), coverage: data.coverage };
}

/** The owner's choice for one item, sent back with the versions they reviewed. */
export type ReorganizeChoice =
  | { kind: "merge"; keep: { id: string; expected: string }; title: string; body: string; off: { id: string; expected: string }[] }
  /** A move to the profile switches entries off; a settled conflict may also switch the chosen (switched-off) side on. */
  | { kind: "off"; off: { id: string; expected: string }[]; on?: { id: string; expected: string } };

const isId = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value);
const stamp = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value));
const pair = (value: unknown) => { const { id, expected } = (value ?? {}) as { id?: unknown; expected?: unknown }; return isId(id) && stamp(expected) ? { id, expected } : null; };

/**
 * The chosen items as one configuration change, applied whole or not at all: a merge saves the merged text in the kept
 * entry and switches the others off; moving to the profile or settling a conflict switches entries off. Nothing is
 * deleted (switched-off entries stay with their status), and each write is against the version the owner reviewed.
 */
export function reorganizeRequests(raw: unknown): ConfigurationRequest[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > 20) throw new Error("Zgjidh të paktën një ndryshim.");
  const requests: ConfigurationRequest[] = [];
  const touched = new Set<string>();
  const once = (id: string) => { if (touched.has(id)) throw new Error("E njëjta njohuri është në dy ndryshime. Rishiko përsëri."); touched.add(id); };
  for (const choice of raw as Record<string, unknown>[]) {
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
