/**
 * A conversation as a model reads it: one line per message, oldest first, each starting with who wrote it, the same
 * convention as the inbox reply suggestion ("klienti", "biznesi", "agjenti"). Only text: deleted messages and media
 * without text are left out. The customer's own lines are kept apart, so a quote can be checked against them.
 */
export const SPEAKERS = { customer: "klienti", staff: "biznesi", agent: "agjenti" } as const;
export type TranscriptRow = { id: string; source: string; body: string | null; customer_deleted_at: string | null; created_at: string };

export function transcript(rows: readonly TranscriptRow[], maxChars = 1000) {
  const kept = rows.filter(row => row.body?.trim() && !row.customer_deleted_at && row.source in SPEAKERS);
  return {
    lines: kept.map(row => `${SPEAKERS[row.source as keyof typeof SPEAKERS]}: ${String(row.body).slice(0, maxChars)}`),
    customerMessages: kept.filter(row => row.source === "customer").map(row => String(row.body)),
    /** The customer's messages with their place in `lines` (1-based), so a quote can be tied to the one message it is from. */
    customer: kept.flatMap((row, index) => row.source === "customer" ? [{ at: index + 1, text: String(row.body) }] : []),
    /** The newest message read, whatever its kind: a newer one makes a reading stale. */
    basedOn: rows.at(-1)?.id ?? null,
  };
}
