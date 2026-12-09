/** Meta's referral fields as kept: identifiers and the ad title only (no media URLs, which expire). */
export type ReferralFields = { source: string | null; type: string | null; ref: string | null; adId: string | null; adTitle: string | null; postId: string | null };

const record = (v: unknown): Record<string, unknown> | null => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;
const bounded = (v: unknown, max: number) => {
  const s = typeof v === "number" && Number.isSafeInteger(v) ? String(v) : typeof v === "string" ? v.trim() : "";
  return s && s.length <= max ? s : null;
};
const numericId = (v: unknown) => { const s = bounded(v, 64); return s && /^[0-9]{1,64}$/.test(s) ? s : null; };

/** The referral's identifiers, or null when it carries none (nothing worth keeping). */
export function referralFields(raw: unknown): ReferralFields | null {
  const r = record(raw);
  if (!r) return null;
  const ads = record(r.ads_context_data);
  const fields: ReferralFields = {
    source: bounded(r.source, 40), type: bounded(r.type, 40), ref: bounded(r.ref, 500),
    adId: numericId(r.ad_id), adTitle: bounded(ads?.ad_title, 300), postId: numericId(ads?.post_id),
  };
  return fields.source || fields.ref || fields.adId || fields.adTitle || fields.postId ? fields : null;
}

/** A referral that came without a message (messaging_referral on an existing thread, or before the first message). */
export type StandaloneReferral = { accountId: string; participantId: string; receivedAt: string; fields: ReferralFields };

