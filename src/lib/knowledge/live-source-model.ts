/**
 * A knowledge entry's live source (knowledge_entries.live_source): a public page, what is read there in the owner's
 * words, and how old a read may be. The database checks the same rules (valid_live_source).
 */
export type LiveSource = { url: string; purpose: string; maxAgeMinutes: number; publisher?: string };
export const LIVE_SOURCE_AGES = [60, 360, 1440, 10080] as const;
/** Kept from a page: enough for a rates table or a schedule, small enough for one model read. */
export const LIVE_TEXT_LIMIT = 200_000;

/** The source as the owner gave it, or a reason it cannot be one. Never reads the page. */
export function parseLiveSource(value: unknown): { source: LiveSource } | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "Burimi nuk është i vlefshëm." };
  const { url, purpose, maxAgeMinutes, publisher, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length) return { error: "Burimi nuk është i vlefshëm." };
  let parsed: URL;
  try { parsed = new URL(String(url ?? "").trim()); } catch { return { error: "Shkruaj adresën e plotë të faqes, me https://." }; }
  if (!["https:", "http:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.href.length > 2000)
    return { error: "Vetëm faqe publike me http ose https, pa emër përdoruesi apo fjalëkalim." };
  const what = typeof purpose === "string" ? purpose.trim() : "";
  if (what.length < 3 || what.length > 300) return { error: "Shkruaj çfarë lexon Agjenti në atë faqe (3–300 karaktere)." };
  if (!LIVE_SOURCE_AGES.includes(maxAgeMinutes as (typeof LIVE_SOURCE_AGES)[number])) return { error: "Zgjidh sa shpesh rifreskohet." };
  const by = typeof publisher === "string" ? publisher.trim() : "";
  if (publisher !== undefined && (!by || by.length > 120)) return { error: "Burimi nuk është i vlefshëm." };
  return { source: { url: parsed.href, purpose: what, maxAgeMinutes: maxAgeMinutes as number, ...(by ? { publisher: by } : {}) } };
}

