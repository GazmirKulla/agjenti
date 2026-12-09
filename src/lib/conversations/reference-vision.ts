import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { prompt } from "@/lib/ai/prompts/files";
import { structured } from "@/lib/ai/model";
import { withModelBudget } from "@/lib/ai/budget";
import { recordCapabilityEvents } from "@/lib/tracking/events";
import { notMigrated } from "./referrals";

/**
 * The one image reading the customer agent uses, on demand only (docs/research/instagram-coverage-plan.md §4):
 * a reference the customer points at whose content is an image without text. Never every image.
 *
 * - The business's own media (its story, its ad in stories, a photo the business sent): read when the reference has no
 *   text. The reading (text, never the media) is kept per media id for 30 days so the same image is not paid twice.
 * - A customer's photo or a customer's story: read only when the agent asks for that reference in a live turn; the
 *   reading is used in that turn and never stored (Meta forbids keeping story-mention media; the photos may show
 *   people, e.g. children for a personalised puzzle).
 * Each reading runs inside its own daily budget scope (live turns and owner reply suggestions are counted apart), with
 * a timeout; any failure leaves the reference "not available" and the agent asks. Isolated runs never call this.
 */
export type VisualSource = { url: string; owner: "business" | "customer"; mediaKey: string | null; storable: boolean };
export type VisionScope = "live" | "suggestion";
export type VisionResult = { reading: string; cached: boolean } | { failed: "budget" | "timeout" | "unavailable" | "not_allowed" };

export const VISION_BUDGET: Record<VisionScope, { scope: string; dailyMicroUsd: number }> = {
  live: { scope: "customer.vision", dailyMicroUsd: 200_000 },
  suggestion: { scope: "customer.reply_suggestion.vision", dailyMicroUsd: 100_000 },
};
const RETENTION_MS = 30 * 86_400_000;
const MAX_READING = 600;
// Instagram's own media hosts: the URL comes from the channel's stored record or the business's own Graph read,
// never from what a customer typed. Anything else is not sent to the model.
const HOSTS = [".cdninstagram.com", ".fbcdn.net", "lookaside.fbsbx.com", "lookaside.instagram.com"];

export function allowedImageUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && HOSTS.some(host => host.startsWith(".") ? url.hostname.endsWith(host) : url.hostname === host);
  } catch { return false; }
}

const readingShape = z.object({ description: z.string(), visibleText: z.string() });

/** The model call itself (prompt, contract, limits), shared with the AIB vision probe so it measures exactly this. */
export function requestImageReading(url: string, owner: VisualSource["owner"], timeoutMs: number, businessId?: string) {
  return structured({
    role: "customer", name: "reference_image_reading", schema: readingShape, timeoutMs, maxOutputTokens: 300, ...(businessId ? { businessId } : {}),
    instructions: prompt("agjenti-i-klienteve/leximi-i-figures"),
    input: [{ role: "user", content: [
      { type: "input_text", text: JSON.stringify({ owner: owner === "business" ? "the business's own media" : "sent by the customer" }) },
      { type: "input_image", image_url: url, detail: "low" },
    ] }],
  });
}

/** The reading as the agent gets it: what the image shows, then its visible text. */
export const readingText = (value: { description: string; visibleText: string }) =>
  [value.description.trim(), value.visibleText.trim() ? `Visible text: ${value.visibleText.trim()}` : ""].filter(Boolean).join("\n").slice(0, MAX_READING);
export async function readReferenceImage(db: SupabaseClient, input: { businessId: string; conversationId: string | null; source: VisualSource;
  scope: VisionScope; deadline: number }): Promise<VisionResult> {
  const { businessId, source } = input;
  const done = (point: string, reason: string) => recordCapabilityEvents([{ businessId, capability: "customer.visual_reference", point, reason,
    mode: "live", ...(input.conversationId ? { conversationId: input.conversationId } : {}) }]).catch(() => undefined);
  if (!allowedImageUrl(source.url)) { await done("not_read", `${source.owner}_host`); return { failed: "not_allowed" }; }
  const keep = source.owner === "business" && source.storable && source.mediaKey;
  if (keep) {
    const cached = await db.from("reference_readings").select("reading").eq("business_id", businessId).eq("media_key", source.mediaKey!)
      .gt("expires_at", new Date().toISOString()).maybeSingle();
    if (!cached.error && cached.data?.reading) { await done("read", "business_cached"); return { reading: cached.data.reading, cached: true }; }
  }
  const remaining = input.deadline - Date.now();
  if (remaining < 3000) { await done("not_read", `${source.owner}_timeout`); return { failed: "timeout" }; }
  const budget = VISION_BUDGET[input.scope];
  const answer = await withModelBudget({ businessId, scope: budget.scope, defaultDailyMicroUsd: budget.dailyMicroUsd, ttlSeconds: 60 },
    () => requestImageReading(source.url, source.owner, Math.min(8000, remaining), businessId));
  if (!answer.ok) {
    const failed = answer.reason.startsWith("budget") ? "budget" : answer.reason === "timeout" ? "timeout" : "unavailable";
    await done("not_read", `${source.owner}_${answer.reason}`);
    return { failed };
  }
  const reading = readingText(answer.value);
  if (!reading) { await done("not_read", `${source.owner}_empty`); return { failed: "unavailable" }; }
  if (keep) {
    const now = Date.now();
    await db.from("reference_readings").delete().eq("business_id", businessId).lt("expires_at", new Date(now).toISOString()).then(() => undefined, () => undefined);
    const stored = await db.from("reference_readings").upsert({ business_id: businessId, media_key: source.mediaKey, reading, model: "customer",
      created_at: new Date(now).toISOString(), expires_at: new Date(now + RETENTION_MS).toISOString() }, { onConflict: "business_id,media_key" });
    if (stored.error && !notMigrated(stored.error)) console.warn("[references] reading not kept", stored.error.code);
  }
  await done("read", source.owner);
  return { reading, cached: false };
}
