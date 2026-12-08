import { describe, expect, it } from "vitest";
import { consolidate } from "@/lib/knowledge/consolidation";
import { summarizeExperience } from "./experience";
import { proactiveOperations } from "./proactive-actions";
import { checkReflection, type RawReflection, type ReflectionInput } from "./reflection";

const K1 = "00000000-0000-4000-8000-00000000a001", K2 = "00000000-0000-4000-8000-00000000a002";
const action = (id: string, state = "executed") => ({ id, operation: "knowledge.save", sourceKind: "finding", state, continuationId: null, learningNoteId: null });
// x1: knowledge.save worked (2 improved); x2: origin; x3: product.edit uncertain (1 measured).
const experience = summarizeExperience({
  actions: [action("a1"), action("a2"), { ...action("a3"), operation: "product.edit" }],
  outcomes: [{ actionId: "a1", verdict: "improved", sufficient: true, execution: "confirmed" }, { actionId: "a2", verdict: "improved", sufficient: true, execution: "confirmed" },
    { actionId: "a3", verdict: "improved", sufficient: true, execution: "confirmed" }],
  readingFeedback: [], noticeFeedback: [], findings: [], continuations: [] });
const consolidation = consolidate({ entries: [
  { id: K1, title: "Dërgesa", body: "3 ditë", isActive: true, source: { kind: "owner" }, ownerEditedAt: null, updatedAt: "2026-12-01T00:00:00Z" },
  { id: K2, title: "dërgesa", body: "3 ditë", isActive: true, source: { kind: "website" }, ownerEditedAt: null, updatedAt: "2026-12-02T00:00:00Z" }],
  lessons: [], requests: [], review: null });
const input: ReflectionInput = { business: { name: "B" }, experience, consolidation, offered: proactiveOperations(),
  records: [{ ref: "r1", id: K2, kind: "knowledge", title: "dërgesa", text: "3 ditë" }] };
type Note = RawReflection["notes"][number];
const note = (extra: Partial<Note>): Note => ({ kind: "observation", statement: "Shënim.", evidence: ["x1"], uncertainty: null, operation: null, inputJson: null, ...extra });
const check = (...notes: Note[]) => checkReflection({ notes }, input);

describe("checkReflection", () => {
  it("keeps a valid note with the stored records its refs stand for", () => {
    const { notes, dropped } = check(note({ kind: "fact", statement: "Dy aktivizime njohurish u ndoqën nga përmirësim." }));
    expect(dropped).toEqual([]);
    expect(notes[0]).toMatchObject({ kind: "fact", evidence: ["action:a1", "action:a2"], change: null });
  });

  it.each([
    ["unknown_ref", note({ evidence: ["x99"] })],
    ["no_evidence", note({ evidence: [] })],
    ["empty_statement", note({ statement: "   " })],
    ["fact_beyond_computed", note({ kind: "fact", evidence: ["r1"] })],
    ["hypothesis_without_uncertainty", note({ kind: "hypothesis" })],
    // A lesson needs a measured fact or a memory finding; x3 is "uncertain" (one measured outcome).
    ["not_measured", note({ kind: "lesson", evidence: ["x3"] })],
    ["change_without_proposal", note({ operation: "knowledge.save", inputJson: "{}" })],
    ["operation_not_offered", note({ kind: "proposed_change", evidence: ["c1"], operation: "product.delete", inputJson: JSON.stringify({ id: K2 }) })],
    ["field_not_allowed", note({ kind: "proposed_change", evidence: ["c1"], operation: "knowledge.save", inputJson: JSON.stringify({ id: K2, owner: "x" }) })],
    ["unknown_id", note({ kind: "proposed_change", evidence: ["c1"], operation: "knowledge.save", inputJson: JSON.stringify({ id: K1.replace("a001", "f00f"), is_active: false }) })],
    ["input_not_json", note({ kind: "proposed_change", evidence: ["c1"], operation: "knowledge.save", inputJson: "{" })],
  ] as const)("drops %s", (code, given) => expect(check(given)).toEqual({ notes: [], dropped: [{ index: 0, code }] }));

  it("keeps a proposed change resting on a memory finding, as a note only (nothing runs)", () => {
    const { notes } = check(note({ kind: "proposed_change", statement: "Fik kopjen e importuar.", evidence: ["c1"], operation: "knowledge.save",
      inputJson: JSON.stringify({ id: K2, is_active: false }) }));
    expect(notes[0]).toMatchObject({ kind: "proposed_change", change: { operation: "knowledge.save", input: { id: K2, is_active: false } },
      evidence: [`knowledge:${K1}`, `knowledge:${K2}`] });
  });

  it("deduplicates by what a note rests on, not by its wording", () => {
    const { notes, dropped } = check(note({ statement: "Njohuritë ndihmuan." }), note({ statement: "Aktivizimi i njohurive duket se ndihmoi." }));
    expect(notes).toHaveLength(1);
    expect(dropped).toEqual([{ index: 1, code: "duplicate" }]);
    expect(check(note({ statement: "Tjetër fjali." })).notes[0].signature).toBe(notes[0].signature);
  });

  it("keeps a hypothesis only with what is uncertain about it", () =>
    expect(check(note({ kind: "hypothesis", evidence: ["x3"], uncertainty: "Vetëm një rast i matur." })).notes[0]).toMatchObject({ kind: "hypothesis", uncertainty: "Vetëm një rast i matur." }));
});
