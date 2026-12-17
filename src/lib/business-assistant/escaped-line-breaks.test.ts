import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ model: vi.fn() }));
vi.mock("@/lib/actions/operations/service", () => ({ prepareOperation: vi.fn(), executeOperation: vi.fn() }));
vi.mock("@/lib/capabilities/assessment", () => ({ assessBusinessCapabilities: async () => [], summarizeCapabilityAssessments: () => [] }));
vi.mock("openai", () => ({ default: class { responses = { create: m.model }; } }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: () => {
  const calls: string[] = [];
  const chain: Record<string, unknown> = { then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: calls.includes("maybeSingle") ? null : [], error: null }).then(resolve) };
  for (const name of ["select", "eq", "in", "order", "limit", "range", "returns", "maybeSingle"]) chain[name] = () => { calls.push(name); return chain; };
  return chain;
} }) }));
import { escapedLineBreaks, planRequest } from "./service";
import { replySummary } from "./format-reply";

const access = { businessId: "business", userId: "owner", modules: ["products"], catalogSource: "internal" };
const context = { page: "products", entryPoint: "contextual" as const, searchQuery: "", filters: { status: "all" } };
const reply = (proposal: Record<string, unknown>) => ({ status: "completed", output_text: JSON.stringify({ planRelation: null, automation: null, choices: [], id: null, message: "", changes: [], ...proposal }) });
const inputOf = (call: number) => JSON.parse(m.model.mock.calls[call][0].input);
// What production stored for L5 (17 Dec): line breaks as the two visible characters.
const escaped = "Ja çfarë dimë:\\n\\n- **Ashensori:** nuk ka.\\n\\n- **Paketat:** 3–4 vjeç.";
const fixed = "Ja çfarë dimë:\n\n- **Ashensori:** nuk ka.\n\n- **Paketat:** 3–4 vjeç.";

beforeEach(() => { vi.clearAllMocks(); process.env.OPENAI_API_KEY = "synthetic-key"; process.env.TOKEN_ENCRYPTION_KEY = "synthetic-test-key"; });

it.each([
  ["the L5 shape", escaped, true],
  ["real line breaks", fixed, false],
  ["a single Windows path", "Skedari është te C:\\new\\raporti.csv.", false],
  ["real line breaks around a code sample with \\n", "Shembull:\n\n`printf(\"a\\nb\\n\")`", false],
  ["a regex in one line, once", "Përdor /\\n/ për rreshtin.", false],
])("detects only an answer with no real line break and repeated visible backslash-n: %s", (_, text, expected) => {
  expect(escapedLineBreaks(text)).toBe(expected);
});

it("asks once for the same answer with real line breaks and uses it", async () => {
  m.model.mockResolvedValueOnce(reply({ action: "clarify", message: escaped })).mockResolvedValueOnce(reply({ action: "clarify", message: fixed }));
  const result = await planRequest(access, "çfarë dimë?", [], context);
  expect(m.model).toHaveBeenCalledTimes(2);
  expect(inputOf(1).data.proposalRepair).toMatchObject({ diagnostic: expect.stringContaining("escaped_line_breaks") });
  expect(result.message).toBe(replySummary(fixed));
  expect(result.message).not.toContain("\\n");
});

it("never asks twice: a repair still escaped is used as written, never decoded on the server", async () => {
  m.model.mockResolvedValue(reply({ action: "clarify", message: escaped }));
  const result = await planRequest(access, "çfarë dimë?", [], context);
  expect(m.model).toHaveBeenCalledTimes(2);
  expect(result.message).toBe(replySummary(escaped));
  expect(result.message).toContain("\\n");
});

it("keeps the original answer when the repair breaks the contract or is not an answer", async () => {
  m.model.mockResolvedValueOnce(reply({ action: "clarify", message: escaped })).mockResolvedValueOnce(reply({ action: "clarify", message: "x".repeat(20000) }));
  expect((await planRequest(access, "çfarë dimë?", [], context)).message).toBe(replySummary(escaped));
  m.model.mockReset();
  m.model.mockResolvedValueOnce(reply({ action: "clarify", message: escaped })).mockResolvedValueOnce(reply({ action: "search", changes: [{ field: "kind", value: "product" }] }));
  expect((await planRequest(access, "çfarë dimë?", [], context)).message).toBe(replySummary(escaped));
  expect(m.model).toHaveBeenCalledTimes(2);
});

it("legitimate escaped content makes no extra call", async () => {
  m.model.mockResolvedValueOnce(reply({ action: "clarify", message: "Skedari është te C:\\new\\raporti.csv." }));
  const result = await planRequest(access, "ku është skedari?", [], context);
  expect(m.model).toHaveBeenCalledTimes(1);
  expect(result.message).toBe("Skedari është te C:\\new\\raporti.csv."); // unchanged, backslashes kept
});
