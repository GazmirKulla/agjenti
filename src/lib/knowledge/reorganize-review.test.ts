import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: vi.fn() }));
import { reorganizeRequests, ReviewUnavailable, validReview, type ReviewEntry } from "./reorganize-review";

const at = "2026-11-28T10:00:00Z";
const id = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
const entries: ReviewEntry[] = [
  { id: id(1), title: "Dërgesa", body: "Dërgesa me postë në gjithë Shqipërinë.", status: "active", updatedAt: at },
  { id: id(2), title: "Transporti", body: "Posta arrin brenda 2 ditëve.", status: "active", updatedAt: at },
  { id: id(3), title: "Kontakti", body: "Na telefononi në 069 000 0000.", status: "active", updatedAt: at },
  { id: id(4), title: "Dërgesa e vjetër", body: "Dërgesa falas.", status: "off", updatedAt: at },
  { id: id(5), title: "Pagesa", body: "Me kartë.", status: "pending", updatedAt: at },
];
const context = { instructions: "Thuaju klientëve që dërgesa është falas.", lessons: ["Klienti pyet për dërgesën"], stated: ["contacts"] };
const item = (over: Record<string, unknown>) => ({ kind: "merge", entries: [], evidence: [], keep: -1, title: "", body: "", profileSection: "", instructionsEvidence: "", lessonIndex: -1, explanation: "", ...over });

describe("validReview", () => {
  it("keeps a merge of entries in use, each quoted from itself, and never touches the same entry twice", () => {
    const items = validReview({ items: [
      item({ kind: "merge", entries: [0, 1], evidence: ["me postë", "brenda 2 ditëve"], keep: 0, title: "Dërgesa", body: "Me postë; arrin brenda 2 ditëve." }),
      item({ kind: "merge", entries: [1, 2], evidence: ["brenda 2 ditëve", "069 000 0000"], keep: 1, title: "x y", body: "x y" }),
    ] }, entries, context);
    expect(items.map(i => [i.kind, "entries" in i ? i.entries.map(e => e.id) : []])).toEqual([["merge", [id(1), id(2)]]]);
  });
  it("drops invented quotes, proposals and switched-off entries in merges, and moves to the profile only what it states", () => {
    const items = validReview({ items: [
      item({ kind: "merge", entries: [0, 1], evidence: ["me korrier", "brenda 2 ditëve"], keep: 0, title: "a b", body: "a b" }),
      item({ kind: "merge", entries: [0, 4], evidence: ["me postë", "Me kartë"], keep: 0, title: "a b", body: "a b" }),
      item({ kind: "merge", entries: [0, 3], evidence: ["me postë", "falas"], keep: 0, title: "a b", body: "a b" }),
      item({ kind: "profile", entries: [2], evidence: ["069 000 0000"], profileSection: "contacts" }),
      item({ kind: "profile", entries: [1], evidence: ["brenda 2 ditëve"], profileSection: "hours" }),
    ] }, entries, context);
    expect(items.map(i => [i.kind, i.kind === "profile" ? i.stated : null])).toEqual([["profile", true], ["profile", false]]);
  });
  it("shows a conflict with the instructions only with a quote from them, and needs two sides", () => {
    const items = validReview({ items: [
      item({ kind: "conflict", entries: [0], evidence: ["me postë"], instructionsEvidence: "dërgesa është falas", explanation: "Udhëzimet: falas; njohuria: me postë" }),
      item({ kind: "conflict", entries: [0], evidence: ["me postë"], instructionsEvidence: "dërgesa kushton 300 lekë" }),
      item({ kind: "instructions", instructionsEvidence: "Thuaju klientëve" }),
    ] }, entries, context);
    expect(items.map(i => i.kind)).toEqual(["conflict", "instructions"]);
    expect(() => validReview({}, entries, context)).toThrow(ReviewUnavailable);
  });
});

describe("reorganizeRequests", () => {
  it("turns the chosen items into one change: the merged text saved, the others switched off, each against its version", () => {
    expect(reorganizeRequests([
      { kind: "merge", keep: { id: id(1), expected: at }, title: "Dërgesa", body: "Me postë.", off: [{ id: id(2), expected: at }] },
      { kind: "off", off: [{ id: id(3), expected: at }] },
    ])).toEqual([
      { type: "knowledge.save", id: id(1), title: "Dërgesa", body: "Me postë.", expected: at },
      { type: "knowledge.active", id: id(2), is_active: false, expected: at },
      { type: "knowledge.active", id: id(3), is_active: false, expected: at },
    ]);
  });
  it("refuses an entry in two changes, a missing version and an empty choice", () => {
    expect(() => reorganizeRequests([{ kind: "off", off: [{ id: id(1), expected: at }] }, { kind: "off", off: [{ id: id(1), expected: at }] }])).toThrow();
    expect(() => reorganizeRequests([{ kind: "off", off: [{ id: id(1) }] }])).toThrow();
    expect(() => reorganizeRequests([])).toThrow();
  });
});

it("settles a conflict by putting the chosen switched-off side back in use and switching the other off, together", () => {
  expect(reorganizeRequests([{ kind: "off", off: [{ id: id(1), expected: at }], on: { id: id(4), expected: at } }])).toEqual([
    { type: "knowledge.active", id: id(4), is_active: true, expected: at },
    { type: "knowledge.active", id: id(1), is_active: false, expected: at },
  ]);
  expect(() => reorganizeRequests([{ kind: "off", off: [{ id: id(1), expected: at }], on: { id: id(1), expected: at } }])).toThrow();
});
