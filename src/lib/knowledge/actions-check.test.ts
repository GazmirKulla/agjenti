import { beforeEach, expect, it, vi } from "vitest";

// The knowledge form's check before Ruaj: scoped to the owner's business, reads only, and says what it found.
const m = vi.hoisted(() => ({ check: vi.fn(), actor: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/actions/command-actor", () => ({ manualCommandActor: m.actor }));
vi.mock("./commands", () => ({ createKnowledgeEntry: vi.fn(), saveKnowledgeEntry: vi.fn() }));
vi.mock("./write-check", async original => ({ ...await original<object>(), checkKnowledgeWrites: m.check }));
import { checkKnowledgeDraft } from "./actions";

const id = "00000000-0000-4000-8000-000000000001";
beforeEach(() => {
  m.check.mockReset(); m.actor.mockReset();
  m.actor.mockResolvedValue({ business: { id: "business", slug: "shop" }, userId: "owner" });
  m.check.mockResolvedValue({ status: "conflict", lines: [{ label: "Kontrolli · “T”", before: "“Pagesa”: me kartë", after: "Thotë ndryshe: kartë kundrejt transfertës" }], checked: 1, skipped: 0 });
});

it("checks an edited entry in the owner's business as the same change Ruaj would make", async () => {
  const result = await checkKnowledgeDraft("shop", { id, updatedAt: "2026-11-30T10:00:00Z", title: " Pagesa ", body: " Me transfertë. ", active: true });
  expect(m.check).toHaveBeenCalledWith("business", [{ type: "knowledge.save", id, expected: "2026-11-30T10:00:00Z", title: "Pagesa", body: "Me transfertë.", is_active: true }]);
  expect(result).toMatchObject({ status: "conflict", notice: expect.stringContaining("thonë ndryshe") });
});

it("checks a new entry without an id, and passes an entry switched off as such", async () => {
  await checkKnowledgeDraft("shop", { title: "Dërgesa", body: "Brenda ditës.", active: true });
  expect(m.check).toHaveBeenLastCalledWith("business", [{ type: "knowledge.save", title: "Dërgesa", body: "Brenda ditës.", is_active: true }]);
  await checkKnowledgeDraft("shop", { id, updatedAt: "t", title: "Dërgesa", body: "Brenda ditës.", active: false });
  expect(m.check.mock.lastCall?.[1][0]).toMatchObject({ is_active: false });
});

it("refuses an empty text and a caller without access, without checking", async () => {
  expect(await checkKnowledgeDraft("shop", { title: " ", body: "x", active: true })).toHaveProperty("error");
  m.actor.mockRejectedValueOnce(new Error("Nuk ke qasje."));
  expect(await checkKnowledgeDraft("shop", { title: "A", body: "B", active: true })).toEqual({ error: "Nuk ke qasje." });
  expect(m.check).not.toHaveBeenCalled();
});
