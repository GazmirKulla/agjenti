import { expect, it, vi } from "vitest";
vi.mock("@/lib/business-assistant/service", () => ({ openTicket: vi.fn(), loadSelectedContext: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: vi.fn() }));
import { storageError, PersistenceError } from "./persistence";

const status = (error: Parameters<typeof storageError>[0]) => {
  try { storageError(error); } catch (thrown) { return (thrown as PersistenceError).status; }
};

it("maps each code the conversation store raises to its status", () => {
  for (const code of ["migo_revision_conflict", "migo_request_conflict", "migo_busy"]) expect(status({ message: code })).toBe(409);
  expect(status({ message: "migo_not_found" })).toBe(404);
  expect(status({ message: "migo_forbidden" })).toBe(403);
});

it("treats any other failure as unsaved, including text that only mentions a code", () => {
  expect(status({ message: "migo_busy: retry later" })).toBe(503);
  expect(status({ message: "permission denied for table assistant_messages", code: "42501" })).toBe(503);
  expect(status(null)).toBe(503);
});
