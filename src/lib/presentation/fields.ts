/**
 * Which fields of a records dataset a component shows, decided the same way by the renderer and the text form
 * (Phase 4a). Two rules hold whatever the composition picked:
 * - a money measure split by currency is shown whole: picking one of its fields shows all (one currency never stands
 *   for the total, as with the parts of an analytics reading);
 * - an image is never printed as text, and a value's evidence is named where it is shown.
 * Pure functions; no reader, no model.
 */
import type { DatasetOf, EVIDENCE } from "./protocol";

type Records = DatasetOf<"records">;
export type RecordField = Records["fields"][number];

/** The fields asked for, each money measure completed with its other currencies right after it, image fields left out. */
export function withMeasures(d: Records, keys: readonly string[]): RecordField[] {
  const byKey = new Map(d.fields.map(f => [f.key, f]));
  const out: RecordField[] = [];
  const seen = new Set<string>();
  const add = (f: RecordField | undefined) => { if (f && !seen.has(f.key) && f.type !== "image") { seen.add(f.key); out.push(f); } };
  for (const key of keys) {
    const f = byKey.get(key);
    add(f);
    if (f?.measure) for (const sibling of d.fields) if (sibling.measure === f.measure) add(sibling);
  }
  return out;
}

const role = (d: Records, r: RecordField["role"]) => d.fields.find(f => f.role === r);
export const titleField = (d: Records) => role(d, "title") ?? d.fields.find(f => f.type === "text");
export const imageField = (d: Records) => d.fields.find(f => f.type === "image");
export const statusField = (d: Records) => role(d, "status");
export const subtitleField = (d: Records) => role(d, "subtitle");

/** The facts on a card besides its title, image and status: the ones picked, else the first four ungrouped ones. */
export function cardFields(d: Records, picked?: readonly string[]): RecordField[] {
  const own = new Set([titleField(d), imageField(d), statusField(d), subtitleField(d)].filter(Boolean).map(f => f!.key));
  const keys = picked ?? d.fields.filter(f => !own.has(f.key) && !f.group && f.type !== "image").slice(0, 4).map(f => f.key);
  return withMeasures(d, keys.filter(k => !own.has(k)));
}

/** Every fact of one record for its detail card: top facts first, then each group in order. */
export function detailSections(d: Records): { key: string | null; label: string | null; fields: RecordField[] }[] {
  const own = new Set([titleField(d), imageField(d), statusField(d), subtitleField(d)].filter(Boolean).map(f => f!.key));
  const rest = d.fields.filter(f => !own.has(f.key) && f.type !== "image");
  const known = new Set((d.groups ?? []).map(g => g.key));
  const top = rest.filter(f => !f.group || !known.has(f.group));
  return [{ key: null, label: null, fields: withMeasures(d, top.map(f => f.key)) },
    ...(d.groups ?? []).map(g => ({ key: g.key, label: g.label, fields: withMeasures(d, rest.filter(f => f.group === g.key).map(f => f.key)) }))]
    .filter(s => s.fields.length);
}

export const EVIDENCE_LABEL: Record<(typeof EVIDENCE)[number], string | null> = {
  verified: null, declared: "Deklaruar nga klienti", ai_interpretation: "Interpretim i AI-së", owner_declared: "Deklaruar nga ti",
};
/** The same, inside a line of text. */
export const EVIDENCE_TEXT: Record<(typeof EVIDENCE)[number], string | null> = {
  verified: null, declared: "deklaruar nga klienti", ai_interpretation: "interpretim i AI-së", owner_declared: "deklaruar nga ti",
};
type Evidence = (typeof EVIDENCE)[number];
/** A field's evidence: its own, else its dataset's, else a verified record. */
export const evidenceOf = (f: { evidence?: Evidence }, d: { provenance: { evidence?: Evidence } }): Evidence => f.evidence ?? d.provenance.evidence ?? "verified";
/** A field's label with its evidence, where the value is not a stored record. */
export const labelWithEvidence = (f: { label: string; evidence?: Evidence }, d: { provenance: { evidence?: Evidence } }) => {
  const text = EVIDENCE_TEXT[evidenceOf(f, d)];
  return text ? `${f.label} (${text})` : f.label;
};

/** An image link the renderer may load: https only, from the reader's own record. Anything else shows the fallback. */
export function safeImage(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try { const url = new URL(value); return url.protocol === "https:" ? url.toString() : null; } catch { return null; }
}

/** The page of an entity inside the business, from a fixed table: never a link written in data. Null where the
 * dashboard has no page for one record (a customer has none yet). */
export function entityPath(entity: Records["entity"], id: string): string | null {
  switch (entity) {
    case "product": return `products/${encodeURIComponent(id)}`;
    case "order": return `orders?order=${encodeURIComponent(id)}`;
    case "knowledge": return `knowledge?entry=${encodeURIComponent(id)}`;
    default: return null;
  }
}

/** Progress over a checklist's defined steps. Suggestions are not steps; unknown steps are counted as not done and
 * named, so a percentage never claims more than was verified. */
export function checklistProgress(d: DatasetOf<"checklist">) {
  const count = (s: string) => d.items.filter(i => i.state === s).length;
  const done = count("done"), pending = count("pending"), unknown = count("unknown"), suggested = count("suggested");
  const steps = done + pending + unknown;
  return { done, pending, unknown, suggested, steps, percent: steps ? Math.round(done / steps * 1000) / 10 : null };
}

/** Each part's share of a whole, rounded to a tenth; null when the whole is zero. */
export const shareOf = (value: number, total: number) => total > 0 ? Math.round(value / total * 1000) / 10 : null;
