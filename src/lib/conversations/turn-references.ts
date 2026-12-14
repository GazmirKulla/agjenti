import type { SupabaseClient } from "@supabase/supabase-js";
import { findOwnInstagramPosts, readOwnMedia } from "@/lib/instagram/media";
import { recordCapabilityEvents } from "@/lib/tracking/events";
import { recordSystem } from "@/lib/tracking/system-events";
import { decryptSecret } from "@/lib/crypto/tokens";
import { collectReferences, formatReferences, loadReferenceSources, resolveReferences, storedResolvers, type ReferenceTurnContext } from "./message-references";
import { readReferenceImage, type VisionScope } from "./reference-vision";
import type { ReferenceFeatures } from "./reference-features";

/**
 * The references of a real conversation's turn, from stored messages, for the live agent and the owner's reply
 * suggestion (the same function; docs/research/instagram-coverage-plan.md §2). Reads only this business's records and,
 * with this business's own token, its own Instagram media. Each reference is recorded as codes only.
 */
export type TurnReferences = { turn: ReferenceTurnContext | null };

export async function buildTurnReferences(db: SupabaseClient, input: { businessId: string; conversationId: string; turnMessageIds: string[];
  asOf: string; token: string | null; features: ReferenceFeatures; scope: VisionScope; deadline: number; turnReferralPhoto?: string | null;
  mode: "live" | "test" }): Promise<TurnReferences> {
  const { businessId, conversationId } = input;
  const sources = await loadReferenceSources(db, businessId, conversationId, { turnMessageIds: input.turnMessageIds, asOf: input.asOf,
    turnReferralPhoto: input.turnReferralPhoto });
  const raw = collectReferences(sources.messages, sources.referrals);
  if (!raw.length) return { turn: null };
  const readVisual = input.features.vision
    ? (source: Parameters<typeof readReferenceImage>[1]["source"]) => readReferenceImage(db, { businessId, conversationId, source, scope: input.scope, deadline: input.deadline })
    : undefined;
  const token = input.token;
  const refs = await resolveReferences(raw, storedResolvers(db, businessId, conversationId, {
    ownMedia: token ? async mediaId => {
      const read = await readOwnMedia(token, mediaId);
      await recordSystem("system.instagram_media", "media" in read ? "read" : read.failed === "not_readable" ? "not_readable" : "unavailable", { businessId }).catch(() => undefined);
      return read;
    } : undefined,
    ownPosts: token ? links => findOwnInstagramPosts(token, links) : undefined,
    readVisual,
  }));
  await recordCapabilityEvents(refs.map(r => ({ businessId, capability: "customer.references", mode: input.mode, conversationId,
    point: r.available ? "available" : "unavailable",
    reason: `${r.kind}:${r.available ? r.productIds.length ? "by_id" : r.content?.from ?? "content" : r.unavailableReason ?? "unknown"}` })));
  return { turn: formatReferences(refs) };
}

/** This conversation's Instagram token (its own connection, this business only); null when none is usable. */
export async function conversationToken(db: SupabaseClient, businessId: string, conversationId: string): Promise<string | null> {
  const conversation = await db.from("conversations").select("instagram_connection_id,channel").eq("business_id", businessId).eq("id", conversationId).maybeSingle();
  const connectionId = (conversation.data as { instagram_connection_id?: string | null; channel?: string } | null)?.instagram_connection_id;
  if (conversation.error || !connectionId) return null;
  const connection = await db.from("instagram_connections").select("access_token_ciphertext").eq("business_id", businessId).eq("id", connectionId)
    .eq("status", "connected").maybeSingle();
  const cipher = (connection.data as { access_token_ciphertext?: string } | null)?.access_token_ciphertext;
  if (connection.error || !cipher) return null;
  try { return decryptSecret(cipher); } catch { return null; }
}
