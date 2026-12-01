import { decryptSecret, encryptSecret } from "@/lib/crypto/tokens";
import { parseLiveSource, type LiveSource } from "./live-source-model";

/** How long a found source may wait for the owner's Ruaj. */
export const TICKET_MS = 30 * 60_000;
type Ticket = { kind: "live-source-v1"; businessId: string; userId: string; source: LiveSource; expires: number };

/** Sealed by the server after its own search found and verified the source; the browser only carries it back. */
export function sealFoundSource(businessId: string, userId: string, source: LiveSource, now = Date.now()) {
  return encryptSecret(JSON.stringify({ kind: "live-source-v1", businessId, userId, source, expires: now + TICKET_MS } satisfies Ticket));
}

/** The source only when the ticket is this server's, for this business and person, and not expired. */
export function openFoundSource(ticket: unknown, businessId: string, userId: string, now = Date.now()): LiveSource | null {
  if (typeof ticket !== "string" || ticket.length > 8000) return null;
  try {
    const value = JSON.parse(decryptSecret(ticket)) as Ticket;
    if (value.kind !== "live-source-v1" || value.businessId !== businessId || value.userId !== userId || !(value.expires > now)) return null;
    const parsed = parseLiveSource(value.source);
    return "source" in parsed ? parsed.source : null;
  } catch { return null; }
}
