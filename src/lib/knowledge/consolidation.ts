import { createHash } from "node:crypto";

/**
 * Phase 6 memory consolidation, the deterministic half (docs/audits/proactive-6-learning.md §3). The business's memory
 * already has its mechanisms, and this adds none beside them:
 *   - knowledge_entries with provenance (source.kind owner / instructions / website / instagram, owner_edited_at),
 *     versioned through apply_agent_configuration_change and agent_configuration_versions;
 *   - live sources that mark an imported entry notFoundAt when the page no longer shows it;
 *   - the semantic review (knowledge-review job, knowledge_review_checks) that finds conflicts and overlaps by meaning;
 *   - training memories (agent_training_memories) and Knowledge Requests.
 * This module only reads what they stored and reports what identity and provenance alone can show:
 *   duplicate    active entries (or lessons, or open questions) whose text is the same once case, width and spacing are
 *                normalised. Identity of characters, not meaning: two texts saying the same thing differently are the
 *                semantic review's to find.
 *   outdated     an imported entry its live source no longer shows (source.notFoundAt).
 *   authority    which copy of a duplicate is authoritative: the owner's own words (source owner or owner_edited_at), then
 *                the business's instructions, then an import; newest within the same rank.
 *   conflict     the semantic review's own stored result, cited (not recomputed).
 * Nothing here changes anything: an improvement is a proposal the owner approves through the existing versioned path.
 */
export type ConsolidationEntry = { id: string; title: string; body: string; isActive: boolean; source: unknown; ownerEditedAt: string | null; updatedAt: string };
export type ConsolidationLesson = { id: string; kind: string; instruction: string | null; isActive: boolean; updatedAt: string };
export type ConsolidationRequest = { id: string; question: string; createdAt: string };
export type ReviewCheck = { status: string; findings: Record<string, number> | null; checkedAt: string } | null;

export type Authority = "owner" | "instructions" | "imported" | "unknown";
export type ConsolidationItem =
  | { kind: "duplicate"; target: "knowledge" | "lesson" | "question"; refs: string[]; keep: string; ranks: Authority[] }
  | { kind: "outdated"; ref: string; since: string; sourceKind: string }
  | { kind: "conflict"; checkedAt: string; findings: Record<string, number> };
export type Consolidation = { items: ConsolidationItem[]; counts: { entries: number; owner: number; imported: number; instructions: number; unknown: number } };

/** Identity of text: Unicode compatibility form, case, and runs of spacing. Not meaning. */
export const identityOf = (...parts: (string | null | undefined)[]) =>
  createHash("sha256").update(parts.map(p => (p ?? "").normalize("NFKC").toLocaleLowerCase("und").replace(/\s+/gu, " ").trim()).join("\u0000")).digest("hex");

const RANK: Authority[] = ["owner", "instructions", "imported", "unknown"];
export function authorityOf(entry: Pick<ConsolidationEntry, "source" | "ownerEditedAt">): Authority {
  if (entry.ownerEditedAt) return "owner";
  const kind = (entry.source as { kind?: unknown } | null)?.kind;
  if (kind === "owner") return "owner";
  if (kind === "instructions") return "instructions";
  if (kind === "website" || kind === "instagram") return "imported";
  return "unknown";
}

function duplicates<T extends { id: string; updatedAt: string }>(items: T[], identity: (item: T) => string, rank: (item: T) => Authority) {
  const groups = new Map<string, T[]>();
  for (const item of items) (groups.get(identity(item)) ?? groups.set(identity(item), []).get(identity(item))!).push(item);
  return [...groups.values()].filter(group => group.length > 1).map(group => {
    const ordered = [...group].sort((a, b) => RANK.indexOf(rank(a)) - RANK.indexOf(rank(b)) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || a.id.localeCompare(b.id));
    return { ordered, ranks: ordered.map(rank) };
  });
}

export function consolidate(input: { entries: ConsolidationEntry[]; lessons: ConsolidationLesson[]; requests: ConsolidationRequest[]; review: ReviewCheck }): Consolidation {
  const active = input.entries.filter(e => e.isActive);
  const items: ConsolidationItem[] = [];
  for (const { ordered, ranks } of duplicates(active, e => identityOf(e.title, e.body), authorityOf))
    items.push({ kind: "duplicate", target: "knowledge", refs: ordered.map(e => `knowledge:${e.id}`), keep: `knowledge:${ordered[0].id}`, ranks });
  // The body alone, for entries whose titles differ but say exactly the same (not already reported above).
  const reported = new Set(items.flatMap(i => i.kind === "duplicate" ? i.refs : []));
  for (const { ordered, ranks } of duplicates(active.filter(e => !reported.has(`knowledge:${e.id}`) && e.body.trim()), e => identityOf(e.body), authorityOf))
    items.push({ kind: "duplicate", target: "knowledge", refs: ordered.map(e => `knowledge:${e.id}`), keep: `knowledge:${ordered[0].id}`, ranks });
  for (const { ordered } of duplicates(input.lessons.filter(l => l.isActive && l.instruction?.trim()), l => identityOf(l.kind, l.instruction), () => "unknown"))
    items.push({ kind: "duplicate", target: "lesson", refs: ordered.map(l => `lesson:${l.id}`), keep: `lesson:${ordered[0].id}`, ranks: ordered.map(() => "unknown") });
  for (const { ordered } of duplicates(input.requests.map(r => ({ ...r, updatedAt: r.createdAt })), r => identityOf(r.question), () => "unknown"))
    // The oldest question keeps the customers who wait on it; the newer copy is the one to close.
    items.push({ kind: "duplicate", target: "question", refs: [...ordered].reverse().map(r => `request:${r.id}`), keep: `request:${ordered[ordered.length - 1].id}`, ranks: ordered.map(() => "unknown") });
  for (const entry of active) {
    const source = entry.source as { kind?: unknown; notFoundAt?: unknown } | null;
    if (typeof source?.notFoundAt === "string") items.push({ kind: "outdated", ref: `knowledge:${entry.id}`, since: source.notFoundAt, sourceKind: String(source.kind ?? "") });
  }
  if (input.review?.status === "found" && input.review.findings && Object.values(input.review.findings).some(n => n > 0))
    items.push({ kind: "conflict", checkedAt: input.review.checkedAt, findings: input.review.findings });
  const ranks = active.map(authorityOf);
  return { items, counts: { entries: active.length, owner: ranks.filter(r => r === "owner").length, imported: ranks.filter(r => r === "imported").length,
    instructions: ranks.filter(r => r === "instructions").length, unknown: ranks.filter(r => r === "unknown").length } };
}
