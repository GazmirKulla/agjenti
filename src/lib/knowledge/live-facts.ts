import { createServiceSupabase } from "@/lib/supabase/service";
import type { LiveSource } from "./live-source-model";

/**
 * A live source's value as the customer reply may use it: only a value the server verified on the page, never the page.
 * current: read within its age; stale: older but within twice its age (said with its date); unavailable: no usable
 * value, so the reply cannot give it and the question goes to the owner as missing knowledge.
 */
export type LiveFact = { id: string; knowledgeId: string; purpose: string; publisher: string | null; status: "current" | "stale" | "unavailable";
  value: string | null; sourceDate: string | null; readAt: string | null };

type Read = { knowledge_entry_id: string; url: string; value: string | null; source_date: string | null; read_at: string | null };
const DUE_WAIT_MS = 6000;

/**
 * The facts of the knowledge chosen for this reply that has a live source. A value older than its age is read again
 * first, waiting a few seconds at most (refresh false: the isolated test reads only what is stored).
 */
export async function liveFactsFor(businessId: string, entries: { id: string; live_source?: LiveSource | null }[], options: { refresh: boolean; deadline: number; now?: number }): Promise<LiveFact[]> {
  const sourced = entries.filter((entry): entry is { id: string; live_source: LiveSource } => Boolean(entry.live_source));
  if (!sourced.length) return [];
  const read = async () => {
    const { data, error } = await createServiceSupabase().from("knowledge_live_reads").select("knowledge_entry_id,url,value,source_date,read_at")
      .eq("business_id", businessId).in("knowledge_entry_id", sourced.map(entry => entry.id));
    if (error) throw new Error("live_reads_unavailable");
    return new Map(((data ?? []) as Read[]).map(row => [row.knowledge_entry_id, row]));
  };
  let reads = await read();
  const now = options.now ?? Date.now();
  const age = (entry: { id: string; live_source: LiveSource }) => {
    const row = reads.get(entry.id);
    return row?.url === entry.live_source.url && row.value && row.read_at ? now - Date.parse(row.read_at) : Infinity;
  };
  const due = sourced.filter(entry => age(entry) > entry.live_source.maxAgeMinutes * 60_000);
  const wait = Math.min(DUE_WAIT_MS, options.deadline - Date.now() - 25_000);
  if (options.refresh && due.length && wait > 0) {
    const { refreshLiveSources } = await import("./live-source");
    const refreshed = Promise.allSettled(due.map(entry => refreshLiveSources(1, entry.id)));
    await Promise.race([refreshed, new Promise(resolve => setTimeout(resolve, wait))]);
    reads = await read();
  }
  return sourced.map((entry, index) => {
    const row = reads.get(entry.id), max = entry.live_source.maxAgeMinutes * 60_000;
    const elapsed = row?.url === entry.live_source.url && row.value && row.read_at ? (options.now ?? Date.now()) - Date.parse(row.read_at) : Infinity;
    const status = elapsed <= max ? "current" : elapsed <= 2 * max ? "stale" : "unavailable";
    return { id: `f${index + 1}`, knowledgeId: entry.id, purpose: entry.live_source.purpose, publisher: entry.live_source.publisher ?? null, status,
      value: status === "unavailable" ? null : row!.value, sourceDate: status === "unavailable" ? null : row!.source_date, readAt: status === "unavailable" ? null : row!.read_at };
  });
}

export class LiveSlotError extends Error {}

/** A number as a page writes it: 89.76, 89,76, 1.234,56, 1,234.56, +10°C. Null when it holds none. */
export function numberOf(value: string): number | null {
  const token = value.match(/[-+]?\d[\d.,\s]*/)?.[0]?.replace(/\s/g, "").replace(/[.,]$/, "");
  if (!token) return null;
  const comma = token.lastIndexOf(","), dot = token.lastIndexOf(".");
  const decimal = comma > dot ? "," : dot > comma ? "." : null;
  const normalized = decimal === "," ? token.replace(/\./g, "").replace(",", ".") : decimal === "." ? token.replace(/,/g, "") : token;
  const number = Number(normalized);
  return Number.isFinite(number) ? number : null;
}

/**
 * The reply's live slots, filled by the server: [[fact:f1]] is the value as the page wrote it, [[calc:20*f1]] is
 * arithmetic over verified values (numbers, + - * / and parentheses only). The model never writes these numbers itself.
 */
export function renderLiveSlots(text: string, facts: LiveFact[]): { text: string; used: string[] } {
  const usable = new Map(facts.filter(fact => fact.status !== "unavailable" && fact.value).map(fact => [fact.id, fact]));
  const used = new Set<string>();
  const out = text.replace(/\[\[(fact|calc):([^\]]{1,200})\]\]/g, (_slot, kind: string, body: string) => {
    if (kind === "fact") {
      const fact = usable.get(body.trim());
      if (!fact) throw new LiveSlotError("unknown_fact");
      used.add(fact.id);
      return fact.value!;
    }
    const { result, refs } = evaluate(body, usable);
    refs.forEach(ref => used.add(ref));
    // The decimal mark of the page the value came from.
    const comma = refs.some(ref => /\d,\d+$/.test(usable.get(ref)!.value!.replace(/[^\d.,]/g, "")) && !usable.get(ref)!.value!.includes("."));
    const rounded = Math.round(result * 100) / 100;
    const written = String(rounded);
    return comma ? written.replace(".", ",") : written;
  });
  if (/\[\[(fact|calc):/.test(out)) throw new LiveSlotError("malformed_slot");
  return { text: out, used: [...used] };
}

function evaluate(expression: string, facts: Map<string, LiveFact>) {
  const tokens = expression.match(/f\d+|\d+(?:[.,]\d+)?|[-+*/()]|\S/g) ?? [];
  const refs: string[] = [];
  let at = 0;
  const peek = () => tokens[at];
  const number = (): number => {
    const token = tokens[at++];
    if (token === undefined) throw new LiveSlotError("bad_expression");
    if (token === "(") { const value = sum(); if (tokens[at++] !== ")") throw new LiveSlotError("bad_expression"); return value; }
    if (token === "-") return -number();
    if (/^f\d+$/.test(token)) {
      const fact = facts.get(token);
      const value = fact?.value ? numberOf(fact.value) : null;
      if (value === null) throw new LiveSlotError("unknown_fact");
      refs.push(token);
      return value;
    }
    if (/^\d+(?:[.,]\d+)?$/.test(token)) return Number(token.replace(",", "."));
    throw new LiveSlotError("bad_expression");
  };
  const product = (): number => {
    let value = number();
    while (peek() === "*" || peek() === "/") {
      const op = tokens[at++], right = number();
      if (op === "/" && right === 0) throw new LiveSlotError("bad_expression");
      value = op === "*" ? value * right : value / right;
    }
    return value;
  };
  const sum = (): number => {
    let value = product();
    while (peek() === "+" || peek() === "-") { const op = tokens[at++]; value = op === "+" ? value + product() : value - product(); }
    return value;
  };
  const result = sum();
  // A slot computes from at least one verified value; plain arithmetic of the model's own numbers is not a fact.
  if (at !== tokens.length || !refs.length || !Number.isFinite(result)) throw new LiveSlotError("bad_expression");
  return { result, refs };
}
