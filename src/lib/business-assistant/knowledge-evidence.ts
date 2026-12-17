/**
 * The evidence class of one knowledge entry, from trusted storage metadata only: `knowledge_entries.source.kind`
 * (who or what the entry came from, knowledge/context.ts KnowledgeSourceKind), `owner_edited_at` (the owner changed it)
 * and `source.notFoundAt` (an imported text no longer found where it came from). Never from the entry's text.
 *
 * - owner_declared: the owner wrote it (source owner).
 * - owner_edited: it came from another source and the owner has edited it since. The edit shows the owner changed the
 *   entry, not which parts the owner checked: it is not the owner's statement of the whole entry, nor a verification.
 * - source_declared: it came from another source (website, Instagram, profile, old conversations, instructions, the
 *   Assistant) and the owner has not edited it: what that source said, not the owner's statement.
 * An entry from the Assistant (kind assistant) is source_declared even when the owner confirmed the Assistant's draft:
 * that under-claims it, the safe direction, since the stored source does not say what the owner confirmed.
 * These four stay distinct from each other and from customer statements (customer_declared) and records (verified).
 * - null: no source was recorded (entries from before sources were kept): no class is claimed.
 *
 * The scope of an entry (its intent and workflow steps) is a separate field and is never part of the class.
 */
import type { EvidenceClass } from "./readers";

export type KnowledgeEvidence = { evidence: Extract<EvidenceClass, "owner_declared" | "owner_edited" | "source_declared"> | null; origin: string | null; stale: boolean };

const ORIGINS = new Set(["owner", "website", "instagram", "conversation", "profile", "instructions", "assistant"]);

export function knowledgeEvidence(source: unknown, ownerEditedAt: unknown): KnowledgeEvidence {
  const s = source && typeof source === "object" && !Array.isArray(source) ? source as { kind?: unknown; notFoundAt?: unknown } : null;
  const origin = typeof s?.kind === "string" && ORIGINS.has(s.kind) ? s.kind : null;
  const edited = typeof ownerEditedAt === "string" && ownerEditedAt.length > 0;
  const stale = typeof s?.notFoundAt === "string";
  if (!origin) return { evidence: null, origin: null, stale };
  if (origin === "owner") return { evidence: "owner_declared", origin, stale };
  return { evidence: edited ? "owner_edited" : "source_declared", origin, stale };
}
