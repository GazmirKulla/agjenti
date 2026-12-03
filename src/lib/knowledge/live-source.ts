import { prompt } from "@/lib/ai/prompts/files";
import OpenAI from "@/lib/ai/openai";
import { withAiUsage } from "@/lib/ai/usage";
import { modelFor } from "@/lib/ai/model-roles";
import { createServiceSupabase } from "@/lib/supabase/service";
import { readPublicMaterial } from "@/lib/business-assistant/public-page";
import { readablePageText } from "@/lib/products/page-extract";
import { recordSystem, stepFailure } from "@/lib/tracking/system-events";
import { LIVE_TEXT_LIMIT } from "./live-source-model";
import { parseLiveSource, type LiveSource } from "./live-source-model";
export { parseLiveSource, LIVE_SOURCE_AGES, type LiveSource } from "./live-source-model";

/** Prompt text: prompts/burimet/gjetja-e-burimit.md */
export const SOURCE_SEARCH_PROMPT = () => prompt("burimet/gjetja-e-burimit");
/** Pages tried per search before telling the owner none was found. */
export const SEARCH_ATTEMPTS = 3;

/** Prompt text: prompts/burimet/leximi-i-burimit-te-gjalle.md */
export const LIVE_SOURCE_PROMPT = () => prompt("burimet/leximi-i-burimit-te-gjalle");
const EXTRACT_TEXT_LIMIT = 60_000;

/** The page as readable text through the platform's public-page reader (public addresses only, pinned DNS, size and time limits). */
export async function readLiveSourcePage(url: string): Promise<{ text: string } | { error: string }> {
  const page = await readPublicMaterial(url);
  if ("error" in page) return { error: "unreadable" };
  if (!/text\/(html|plain)|application\/(xhtml\+xml|json)/i.test(page.contentType)) return { error: "not_text" };
  const text = (/html/i.test(page.contentType) ? readablePageText(page.body) : page.body.trim()).slice(0, LIVE_TEXT_LIMIT);
  return text ? { text } : { error: "empty" };
}

/** Spacing and the cell separators of readablePageText do not count: a passage matches with or without them. */
const fold = (text: string) => text.replace(/[\s|]+/g, " ").trim();

/**
 * The value the purpose names, read from the page text by the model and kept only when the server finds its passage
 * in the page and the value inside that passage. A date counts only when it is in the page too.
 */
export type LiveValue = { status: "found"; value: string; evidence: string; date: string | null } | { status: "not_found" } | { status: "unverified" };
export function verifyLiveValue(text: string, reading: { found: boolean; value: string; evidence: string; date: string }): LiveValue {
  if (!reading.found) return { status: "not_found" };
  const page = fold(text), evidence = fold(reading.evidence), value = fold(reading.value);
  if (!value || !evidence || evidence.length > 300 || !page.includes(evidence) || !evidence.includes(value)) return { status: "unverified" };
  const date = fold(reading.date);
  return { status: "found", value: reading.value.trim(), evidence: reading.evidence.trim(), date: date && page.includes(date) ? reading.date.trim() : null };
}

export async function extractLiveValue(businessId: string, purpose: string, text: string): Promise<LiveValue> {
  if (!process.env.OPENAI_API_KEY?.trim()) throw new Error("extraction_unavailable");
  const response = await withAiUsage(businessId, () => new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 30000, maxRetries: 0 }).responses.create({
    model: modelFor("utility"), store: false, max_output_tokens: 800, instructions: LIVE_SOURCE_PROMPT(),
    input: JSON.stringify({ purpose, page: text.slice(0, EXTRACT_TEXT_LIMIT) }),
    text: { format: { type: "json_schema", name: "live_value", strict: true, schema: { type: "object", additionalProperties: false,
      required: ["found", "value", "evidence", "date"], properties: { found: { type: "boolean" }, value: { type: "string" }, evidence: { type: "string" }, date: { type: "string" } } } } },
  }));
  if (response.status !== "completed") throw new Error("extraction_incomplete");
  const parsed = JSON.parse(response.output_text) as Record<string, unknown>;
  if (typeof parsed.found !== "boolean" || typeof parsed.value !== "string" || typeof parsed.evidence !== "string" || typeof parsed.date !== "string") throw new Error("extraction_invalid");
  return verifyLiveValue(text, { found: parsed.found, value: parsed.value, evidence: parsed.evidence, date: parsed.date });
}

/**
 * Reads the live sources that are due (missing, for another address, or older than their age), one lease each, and
 * stores the page text. A failed read keeps the last good text and is tried again later. Each read is recorded with
 * its code. entryId: only that entry, e.g. right after the owner saved it.
 */
export async function refreshLiveSources(limit = 10, entryId?: string) {
  const db = createServiceSupabase();
  const { data, error } = await db.rpc("claim_live_source_reads", { p_limit: limit, ...(entryId ? { p_entry: entryId } : {}) });
  if (error) throw new Error("live_source_claim_failed");
  let read = 0, failed = 0;
  for (const claim of (data ?? []) as { knowledge_entry_id: string; business_id: string; url: string; purpose: string; lease_token: string }[]) {
    let page: { text: string } | { error: string };
    try { page = await readLiveSourcePage(claim.url); }
    catch (failure) { page = { error: stepFailure("system.live_source", "read", failure, `knowledge:${claim.knowledge_entry_id}`) }; }
    // The value the owner described, kept only when its passage is in the page: customer replies read nothing else.
    let value: LiveValue | null = null, failure = "error" in page ? page.error : null;
    if ("text" in page) {
      try { value = await extractLiveValue(claim.business_id, claim.purpose, page.text); }
      catch (error) { failure = stepFailure("system.live_source", "extract", error, `knowledge:${claim.knowledge_entry_id}`); }
      if (value && value.status !== "found") failure = value.status === "not_found" ? "value_not_found" : "value_unverified";
    }
    const found = value?.status === "found" ? value : null, ok = found !== null && "text" in page;
    const { error: storeError } = await db.rpc("record_live_source_read", { p_entry: claim.knowledge_entry_id, p_token: claim.lease_token, p_url: claim.url,
      p_ok: ok, p_content: ok && "text" in page ? page.text : null, p_value: found ? fold(found.value) : null, p_evidence: found ? fold(found.evidence) : null,
      p_date: found?.date ?? null, p_error: ok ? null : failure ?? "unknown" });
    if (storeError) {
      failed++;
      await recordSystem("system.live_source", "failed", { businessId: claim.business_id, reason: "store:failed", ref: `knowledge:${claim.knowledge_entry_id}` });
      continue;
    }
    if (ok) read++; else failed++;
    await recordSystem("system.live_source", ok ? "read" : "failed", { businessId: claim.business_id, ...(ok ? {} : { reason: `read:${failure}` }), ref: `knowledge:${claim.knowledge_entry_id}` });
  }
  return { read, failed };
}

/** A page the platform's web search proposes for what the owner described. Unverified until read. */
async function searchSource(businessId: string, described: string, avoid: string[]) {
  if (!process.env.OPENAI_API_KEY?.trim()) throw new Error("search_unavailable");
  const response = await withAiUsage(businessId, () => new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 40000, maxRetries: 0 }).responses.create({
    model: modelFor("utility"), store: false, max_output_tokens: 1500, tools: [{ type: "web_search" }], instructions: SOURCE_SEARCH_PROMPT(),
    input: JSON.stringify({ described, avoid }),
    text: { format: { type: "json_schema", name: "live_source_search", strict: true, schema: { type: "object", additionalProperties: false,
      required: ["url", "publisher", "why"], properties: { url: { type: "string" }, publisher: { type: "string" }, why: { type: "string" } } } } },
  }));
  if (response.status !== "completed") throw new Error("search_incomplete");
  const parsed = JSON.parse(response.output_text) as Record<string, unknown>;
  if (typeof parsed.url !== "string" || typeof parsed.publisher !== "string" || typeof parsed.why !== "string") throw new Error("search_invalid");
  return { url: parsed.url.trim(), publisher: parsed.publisher.trim().slice(0, 120), why: parsed.why.trim().slice(0, 300) };
}

export type FoundSource = { source: LiveSource; why: string; value: string; evidence: string; date: string | null };
/**
 * The owner describes what is read ("kursi i euros te Iliria Exchange"); the web search chooses the page and the server
 * keeps it only when it reads it and finds the value with its passage there. Another page is tried when one fails.
 */
export async function findLiveSource(businessId: string, described: string, maxAgeMinutes: number): Promise<{ found: FoundSource } | { error: "not_found" | "unavailable" }> {
  const avoid: string[] = [];
  for (let attempt = 0; attempt < SEARCH_ATTEMPTS; attempt++) {
    let proposal;
    try { proposal = await searchSource(businessId, described, avoid); }
    catch (failure) {
      await recordSystem("system.live_source", "failed", { businessId, reason: stepFailure("system.live_source", "search", failure) });
      return { error: "unavailable" };
    }
    if (!proposal.url) break;
    const parsed = parseLiveSource({ url: proposal.url, purpose: described, maxAgeMinutes, ...(proposal.publisher ? { publisher: proposal.publisher } : {}) });
    if ("error" in parsed || avoid.includes(parsed.source.url)) { avoid.push(proposal.url); continue; }
    const page = await readLiveSourcePage(parsed.source.url).catch(() => ({ error: "unreadable" }));
    const value = "text" in page ? await extractLiveValue(businessId, described, page.text).catch(() => ({ status: "unverified" as const })) : null;
    if (value?.status === "found") {
      await recordSystem("system.live_source", "found", { businessId, reason: `attempt:${attempt + 1}` });
      return { found: { source: parsed.source, why: proposal.why, value: value.value, evidence: value.evidence, date: value.date } };
    }
    avoid.push(parsed.source.url);
  }
  await recordSystem("system.live_source", "not_found", { businessId, reason: `tried:${avoid.length}` });
  return { error: "not_found" };
}
