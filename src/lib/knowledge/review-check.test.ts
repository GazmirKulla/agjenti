import { describe, expect, it, vi } from "vitest";
vi.mock("./reorganize-review", () => ({ reviewAgentKnowledge: vi.fn() }));
import type { SupabaseClient } from "@supabase/supabase-js";
import { checkBusinessKnowledge, countFindings, openReviewFindings, reviewContentStamp } from "./review-check";
import type { ReorganizeItem, ReorganizeReview } from "./reorganize-review";

// A database of one business: what the Agent reads and the last check, with every write recorded.
function database(state: { knowledge: { updated_at: string }[]; agent?: string; lessons?: { updated_at: string }[]; profile?: string;
  check?: { content_stamp: string; status: string; findings: object } | null }) {
  const writes: unknown[] = [];
  const from = (table: string) => {
    const result = () => {
      if (table === "knowledge_entries") return { data: state.knowledge.slice(0, 1), count: state.knowledge.length, error: null };
      if (table === "agent_training_memories") return { data: (state.lessons ?? []).slice(0, 1), count: state.lessons?.length ?? 0, error: null };
      if (table === "ai_agents") return { data: state.agent ? { updated_at: state.agent } : null, error: null };
      if (table === "businesses") return { data: { public_profile_updated_at: state.profile ?? "2026-11-01T00:00:00Z" }, error: null };
      if (table === "knowledge_review_checks") return { data: state.check ?? null, error: null };
      return { data: null, error: { message: "unexpected table" } };
    };
    const chain: Record<string, unknown> = {};
    for (const name of ["select", "eq", "or", "order"]) chain[name] = () => chain;
    chain.limit = async () => result();
    chain.maybeSingle = async () => result();
    chain.upsert = async (row: unknown) => { writes.push(row); return { error: null }; };
    return chain;
  };
  return { db: { from } as unknown as SupabaseClient, writes };
}
const review = (items: ReorganizeItem[], pages = 1) => vi.fn(async () => ({ items, pages } as unknown as ReorganizeReview));
const entry = { id: "e", title: "t", body: "b", status: "active" as const, updatedAt: "x", evidence: "q" };
const conflict: ReorganizeItem = { kind: "conflict", key: "c1", entries: [entry, entry], instructions: null, lesson: null, lessonIndex: null, explanation: "" };
const merge: ReorganizeItem = { kind: "merge", key: "m1", entries: [entry, entry], keep: "e", title: "t", body: "b", explanation: "" };

describe("the daily review of what the Agent reads", () => {
  it("reviews a business only after its content changed since the last check", async () => {
    const { db, writes } = database({ knowledge: [{ updated_at: "2026-11-30T10:00:00Z" }], agent: "2026-11-29T10:00:00Z" });
    const stamp = await reviewContentStamp(db, "b");
    const run = review([conflict]);
    expect(await checkBusinessKnowledge(db, "b", { content_stamp: stamp }, run)).toBe("unchanged");
    expect(run).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });

  it("gives a new stamp for an edit, an addition, a removal, new instructions and a new profile", async () => {
    const base = { knowledge: [{ updated_at: "2026-11-30T10:00:00Z" }, { updated_at: "2026-11-01T00:00:00Z" }], agent: "a1" };
    const stamp = await reviewContentStamp(database(base).db, "b");
    const changed = await Promise.all([
      { ...base, knowledge: [{ updated_at: "2026-11-30T11:00:00Z" }, base.knowledge[1]] },
      { ...base, knowledge: [...base.knowledge, { updated_at: "2026-10-01T00:00:00Z" }] },
      { ...base, knowledge: base.knowledge.slice(0, 1) },
      { ...base, agent: "a2" },
      { ...base, profile: "2026-11-30T12:00:00Z" },
    ].map(state => reviewContentStamp(database(state).db, "b")));
    for (const next of changed) expect(next).not.toBe(stamp);
  });

  it("keeps only the counts of what it found, with the stamp of the content it reviewed", async () => {
    const { db, writes } = database({ knowledge: [{ updated_at: "2026-11-30T10:00:00Z" }] });
    expect(await checkBusinessKnowledge(db, "b", null, review([conflict, merge, conflict]))).toBe("found");
    expect(writes).toEqual([expect.objectContaining({ business_id: "b", status: "found", findings: { conflict: 2, merge: 1 },
      content_stamp: await reviewContentStamp(db, "b") })]);
  });

  it("marks a large business partial when the first group found nothing, and saves nothing when the review fails", async () => {
    const { db, writes } = database({ knowledge: [{ updated_at: "2026-11-30T10:00:00Z" }] });
    expect(await checkBusinessKnowledge(db, "b", null, review([], 2))).toBe("partial");
    const failing = database({ knowledge: [{ updated_at: "2026-11-30T10:00:00Z" }] });
    await expect(checkBusinessKnowledge(failing.db, "b", null, vi.fn(async () => { throw new Error("unavailable"); }))).rejects.toThrow();
    expect(failing.writes).toEqual([]);
    expect(writes).toHaveLength(1);
  });
});

describe("the owner's notice", () => {
  it("shows the findings only while the reviewed content is still the current one", async () => {
    const state = { knowledge: [{ updated_at: "2026-11-30T10:00:00Z" }], agent: "a1" };
    const stamp = await reviewContentStamp(database(state).db, "b");
    const check = { content_stamp: stamp, status: "found", findings: countFindings([conflict]) };
    expect(await openReviewFindings(database({ ...state, check }).db, "b")).toEqual({ conflict: 1 });
    expect(await openReviewFindings(database({ ...state, agent: "a2", check }).db, "b")).toBeNull();
    expect(await openReviewFindings(database({ ...state, check: { ...check, status: "clean", findings: {} } }).db, "b")).toBeNull();
    expect(await openReviewFindings(database({ ...state, check: null }).db, "b")).toBeNull();
  });

  it("leaves the owner's other notices available while the table is not there yet, and reports any other read failure", async () => {
    const missing = (code: string) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { code } }) }) }) }) }) as unknown as SupabaseClient;
    expect(await openReviewFindings(missing("PGRST205"), "b")).toBeNull();
    expect(await openReviewFindings(missing("42P01"), "b")).toBeNull();
    await expect(openReviewFindings(missing("XX000"), "b")).rejects.toMatchObject({ code: "XX000" });
  });
});
