import { prompt } from "@/lib/ai/prompts/files";
import { knowledgeSource } from "@/lib/knowledge/context";
import OpenAI from "@/lib/ai/openai";
import { modelFor } from "@/lib/agents/generate";
import { createServiceSupabase } from "@/lib/supabase/service";
import { isPlatformAdmin } from "@/lib/tenant/access";
import { ConfigurationError, saveConfiguration, type ConfigurationRequest } from "@/lib/agent-configuration/service";
import { defaultCommunicationPolicy, parseCommunicationPolicy } from "@/lib/agents/communication-policy";
import { reviewedSettings, withoutQuote, type ReviewedSetting } from "./instruction-text";
export { reviewedSettings, type ReviewedSetting };
import { loadAgentBehavior } from "@/lib/agents/behavior";

/** Prompt text: prompts/udhezimet/faktet-te-njohurite.md (facts and repeats) */
export const INSTRUCTION_FACTS_PROMPT = () => prompt("udhezimet/faktet-te-njohurite");
/** Prompt text: prompts/udhezimet/kundershtimet-me-cilesimet.md (statements against a setting) */
export const INSTRUCTION_CONFLICTS_PROMPT = () => prompt("udhezimet/kundershtimet-me-cilesimet");

/** Instructions say how the agent behaves; facts about the business (prices,
 * offer, delivery, payment, contact, hours) belong in Knowledge, where the
 * owner keeps them current and the agent reads only what a question needs.
 * The check also finds what only repeats a setting or a platform rule, and what goes against a setting's current
 * value. The model reads the meaning; the server checks every quote against the text and every setting against the
 * stored one. Nothing changes until the owner confirms. */

export type InstructionFact = { title: string; body: string };
const settingKeys = Object.keys(reviewedSettings) as ReviewedSetting[];
export type CurrentSettings = Record<ReviewedSetting, string>;
/** A statement that only says what a setting or a platform rule already decides: removed from the instructions. */
export type InstructionRepeat = { quote: string; reason: string };
/** A statement that asks for another value of a setting than the current one: the owner chooses which stays. */
export type InstructionConflict = { quote: string; setting: ReviewedSetting; current: string; wants: string; reason: string };
export type InstructionSplit = { instructions: string; facts: InstructionFact[];
  /** Fixed messages sent to customers word for word that contain facts: kept, but worth knowing. */
  notes: string[]; repeats: InstructionRepeat[]; conflicts: InstructionConflict[] };

const MAX_FACTS = 15;
const text = (value: unknown, max: number) => typeof value === "string" ? value.trim().slice(0, max) : "";
/** A quote counts only as one continuous span of the text it claims to come from. */
const quoted = (quote: string, source: string) => quote.length >= 3 && source.includes(quote);

function cleanFacts(raw: unknown): InstructionFact[] {
  return (Array.isArray(raw) ? raw : []).flatMap((item) => {
    const fact = item && typeof item === "object" ? item as { title?: unknown; body?: unknown } : {};
    const title = text(fact.title, 120), body = text(fact.body, 4000);
    return title.length >= 2 && body.length >= 2 ? [{ title, body }] : [];
  }).slice(0, MAX_FACTS);
}

/** Where a quote sits in the text, to keep a statement the owner must decide on out of every removal. */
const span = (source: string, quote: string) => { const at = source.indexOf(quote); return [at, at + quote.length] as const; };
const overlaps = (a: readonly [number, number], b: readonly [number, number]) => a[0] < b[1] && b[0] < a[1];

/**
 * The model's reading, kept only where the server can check it: facts with a title, a body and the span that states
 * them; repeats quoted from the text; conflicts quoted from the text, about a known setting, asking for one of its
 * values other than the current one. The new text is built here, never taken from the model: only the quoted facts
 * and repeats leave it (the pointer sentence takes the first fact's place), and a span that a conflict touches stays
 * for the owner to decide. Without findings, or without usable remaining instructions, nothing is proposed.
 */
export function cleanSplit(raw: unknown, original: string, current?: CurrentSettings): InstructionSplit {
  const value = raw && typeof raw === "object" ? raw as { facts?: unknown; notes?: unknown; repeats?: unknown; conflicts?: unknown; pointer?: unknown } : {};
  const notes = (Array.isArray(value.notes) ? value.notes : []).filter((note): note is string => typeof note === "string" && !!note.trim())
    .map((note) => note.trim().slice(0, 300)).slice(0, 3);
  const source = original.replace(/\r\n?/g, "\n");
  const nothing = { instructions: original, facts: [], notes, repeats: [], conflicts: [] };
  const conflicts = !current ? [] : (Array.isArray(value.conflicts) ? value.conflicts : []).flatMap((item) => {
    const conflict = item && typeof item === "object" ? item as { quote?: unknown; setting?: unknown; wants?: unknown; reason?: unknown } : {};
    const quote = text(conflict.quote, 1000), reason = text(conflict.reason, 300), setting = conflict.setting as ReviewedSetting, wants = text(conflict.wants, 40);
    if (!settingKeys.includes(setting) || !Object.hasOwn(reviewedSettings[setting].values, wants) || wants === current[setting]) return [];
    return quoted(quote, source) && reason ? [{ quote, setting, current: current[setting], wants, reason }] : [];
  }).filter((conflict, index, all) => all.findIndex((other) => other.quote === conflict.quote) === index).slice(0, 6);
  const kept = conflicts.map((conflict) => span(source, conflict.quote));
  const removable = (quote: string) => quoted(quote, source) && !kept.some((range) => overlaps(range, span(source, quote)));
  const facts = (Array.isArray(value.facts) ? value.facts : []).flatMap((item) => {
    const quote = text(item && typeof item === "object" ? (item as { quote?: unknown }).quote : "", 2000);
    const [fact] = cleanFacts([item]);
    return fact && removable(quote) ? [{ ...fact, quote }] : [];
  }).slice(0, MAX_FACTS);
  const repeats = (Array.isArray(value.repeats) ? value.repeats : []).flatMap((item) => {
    const repeat = item && typeof item === "object" ? item as { quote?: unknown; reason?: unknown } : {};
    const quote = text(repeat.quote, 1000), reason = text(repeat.reason, 300);
    return removable(quote) && reason ? [{ quote, reason }] : [];
  }).slice(0, 10);
  if (!facts.length && !repeats.length && !conflicts.length) return nothing;
  // The pointer to Njohuritë takes the place of the first fact; every other quoted span leaves with its blank space.
  const pointer = facts.length ? text(value.pointer, 300) : "";
  let instructions = pointer ? source.replace(facts[0].quote, pointer) : source;
  for (const quote of [...facts.slice(pointer ? 1 : 0).map((fact) => fact.quote), ...repeats.map((repeat) => repeat.quote)])
    if (instructions.includes(quote)) instructions = withoutQuote(instructions, quote);
  instructions = instructions.trim();
  if (instructions.length < 20) return nothing;
  return { instructions: facts.length || repeats.length ? instructions : original, facts: facts.map(({ title, body }) => ({ title, body })), notes, repeats, conflicts };
}

/** The agent's communication settings, or the defaults it answers with when none were saved. */
const communicationOf = (value: unknown) => { try { return parseCommunicationPolicy(value); } catch { return defaultCommunicationPolicy; } };

/** The settings as the check reads them: the agent's communication and the business's behaviour. */
export async function currentSettings(businessId: string, communication: unknown): Promise<CurrentSettings> {
  const policy = communicationOf(communication);
  const behavior = await loadAgentBehavior(businessId);
  return { missingKnowledge: behavior.missingKnowledge, escalation: behavior.escalation, language: policy.language, tone: policy.tone, length: policy.length, emoji: policy.emoji };
}

const conflictSchema = { type: "object", additionalProperties: false, required: ["quote", "setting", "wants", "reason"],
  properties: { quote: { type: "string" }, setting: { type: "string", enum: settingKeys }, wants: { type: "string" }, reason: { type: "string" } } };

/** Asks the model, in two readings at once, to separate the facts and find the repeats, and to find the statements
 * that go against a setting; neither invents, and the server checks both. */
export async function proposeInstructionSplit(instructions: string, current?: CurrentSettings): Promise<InstructionSplit> {
  if (!process.env.OPENAI_API_KEY) throw Error("Asistenti AI nuk është konfiguruar.");
  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 60000, maxRetries: 0 });
  const settings = current ? settingKeys.map((key) => ({ key, decides: reviewedSettings[key].label, current: current[key],
    values: Object.entries(reviewedSettings[key].values).map(([value, meaning]) => ({ value, meaning })) })) : [];
  const input = JSON.stringify({ instructions, settings });
  const read = async (prompt: string, name: string, schema: Record<string, unknown>) => {
    const result = await client.responses.create({ model: modelFor("assistant"), store: false, max_output_tokens: 12000, instructions: prompt, input,
      text: { format: { type: "json_schema", name, strict: true, schema } } });
    if (result.status !== "completed") throw Error("Kontrolli nuk u përfundua. Provo përsëri.");
    try { return JSON.parse(result.output_text) as Record<string, unknown>; } catch { throw Error("Kontrolli nuk u krye. Provo përsëri."); }
  };
  const [split, against] = await Promise.all([
    read(INSTRUCTION_FACTS_PROMPT(), "instruction_review", {
      type: "object", additionalProperties: false, required: ["facts", "pointer", "notes", "repeats"],
      properties: {
        pointer: { type: "string" },
        notes: { type: "array", items: { type: "string" } },
        facts: { type: "array", items: { type: "object", additionalProperties: false, required: ["title", "body", "quote"],
          properties: { title: { type: "string" }, body: { type: "string" }, quote: { type: "string" } } } },
        repeats: { type: "array", items: { type: "object", additionalProperties: false, required: ["quote", "reason"],
          properties: { quote: { type: "string" }, reason: { type: "string" } } } },
      },
    }),
    current ? read(INSTRUCTION_CONFLICTS_PROMPT(), "instruction_conflicts", { type: "object", additionalProperties: false, required: ["conflicts"],
      properties: { conflicts: { type: "array", items: conflictSchema } } }) : Promise.resolve({ conflicts: [] }),
  ]);
  return cleanSplit({ ...split, conflicts: against.conflicts }, instructions, current);
}

/** The agent whose instructions are checked: the active one, else the only one. */
export async function loadReviewedAgent(businessId: string) {
  const { data, error } = await createServiceSupabase().from("ai_agents")
    .select("id,instructions,communication,is_active,updated_at,configuration_draft").eq("business_id", businessId).order("is_active", { ascending: false }).limit(2);
  if (error) throw Error("Udhëzimet nuk u lexuan.");
  const agent = data?.find((row) => row.is_active) ?? (data?.length === 1 ? data[0] : null);
  return agent ?? null;
}

/** The owner's choice for one conflict: keep the setting (the statement leaves the instructions) or follow the
 * instructions (the setting takes the value they ask for). A conflict left unanswered changes nothing. */
export type ConflictChoice = { quote: string; setting: ReviewedSetting; current: string; wants: string; choice: "setting" | "instructions" };

/** Owner confirmed: the chosen facts become Knowledge, repeats leave the instructions, and each conflict is settled
 * as chosen; all of it is saved as one new version (the old one can be brought back). */
export async function applyInstructionSplit(businessId: string, userId: string,
  input: { agentId: unknown; updatedAt: unknown; instructions: unknown; facts: unknown; conflicts?: unknown }) {
  const agent = await loadReviewedAgent(businessId);
  if (!agent || agent.id !== input.agentId) throw Error("Agjenti nuk u gjet. Rifresko faqen.");
  if (agent.updated_at !== input.updatedAt) throw Error("Udhëzimet ndryshuan ndërkohë. Kontrolloji përsëri.");
  let instructions = typeof input.instructions === "string" ? input.instructions.trim() : "";
  if (instructions.length < 20 || instructions.length > 8000) throw Error("Udhëzimet e reja nuk janë të vlefshme. Kontrolloji përsëri.");
  const facts = cleanFacts(input.facts);
  const current = await currentSettings(businessId, agent.communication);
  const choices = (Array.isArray(input.conflicts) ? input.conflicts : []).slice(0, 6) as Partial<ConflictChoice>[];
  const behavior: { missingKnowledge?: "wait" | "acknowledge" | "handoff"; escalation?: "handoff" | "notify" | "off" } = {};
  const communication: Record<string, string> = {};
  for (const choice of choices) {
    const setting = choice?.setting as ReviewedSetting;
    if (!settingKeys.includes(setting) || typeof choice.quote !== "string" || !Object.hasOwn(reviewedSettings[setting].values, String(choice.wants))) throw Error("Zgjedhja nuk është e vlefshme. Kontrolloji përsëri.");
    if (choice.current !== current[setting]) throw Error("Cilësimet ndryshuan ndërkohë. Kontrolloji përsëri.");
    if (!quoted(choice.quote, agent.instructions) || !quoted(choice.quote, instructions)) throw Error("Udhëzimet ndryshuan ndërkohë. Kontrolloji përsëri.");
    if (choice.choice === "setting") instructions = withoutQuote(instructions, choice.quote);
    else if (choice.choice === "instructions") {
      if (setting === "missingKnowledge") behavior.missingKnowledge = choice.wants as typeof behavior.missingKnowledge;
      else if (setting === "escalation") behavior.escalation = choice.wants as typeof behavior.escalation;
      else communication[setting] = String(choice.wants);
    } else throw Error("Zgjedhja nuk është e vlefshme. Kontrolloji përsëri.");
  }
  // The business's behaviour settings belong to its owner, as on Sjellja.
  if (Object.keys(behavior).length) {
    const { data: member } = await createServiceSupabase().from("business_users").select("role").eq("business_id", businessId).eq("user_id", userId).maybeSingle();
    if (member?.role !== "owner" && !(await isPlatformAdmin(userId))) throw Error("Vetëm pronari mund ta ndryshojë këtë cilësim.");
  }
  const textChanged = instructions !== agent.instructions.trim();
  if (!facts.length && !textChanged && !Object.keys(behavior).length && !Object.keys(communication).length) throw Error("Zgjidh të paktën një ndryshim.");
  const db = createServiceSupabase();
  const { data: existing } = facts.length ? await db.from("knowledge_entries").select("title,body").eq("business_id", businessId) : { data: [] };
  const same = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
  const fresh = facts.filter((fact) => !(existing ?? []).some((row) => same(row.title, fact.title) && same(row.body, fact.body)));
  const policy = Object.keys(communication).length ? { ...communicationOf(agent.communication), ...communication } : undefined;
  // The knowledge, the instructions and the settings change together, as one version, or not at all.
  const changes: ConfigurationRequest[] = [
    ...fresh.map((fact) => ({ type: "knowledge.save" as const, title: fact.title, body: fact.body, is_active: true, source: knowledgeSource("instructions") })),
    ...(textChanged || policy ? [{ type: "agent.update" as const, id: agent.id, ...(textChanged ? { instructions } : {}), ...(policy ? { communication: policy } : {}), expected: agent.updated_at }] : []),
    ...(Object.keys(behavior).length ? [{ type: "behavior.set" as const, ...behavior }] : []),
  ];
  let result;
  try {
    const receipt = await saveConfiguration(businessId, userId, changes, "owner");
    result = { message: receipt.message };
  } catch (error) { throw Error(error instanceof ConfigurationError ? error.message : "Ndryshimi nuk u zbatua. Asgjë nuk u ruajt."); }
  return { knowledge: fresh.length, message: result.message };
}
