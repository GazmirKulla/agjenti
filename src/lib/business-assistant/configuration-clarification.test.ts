import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ model: vi.fn(), from: vi.fn(), prepare: vi.fn(), execute: vi.fn(), events: vi.fn() }));
vi.mock("openai", () => ({ default: class { responses = { create: m.model }; } }));
vi.mock("@/lib/capabilities/assessment", () => ({ assessBusinessCapabilities: async () => [], summarizeCapabilityAssessments: () => [] }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: m.from }) }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: m.events }));
vi.mock("@/lib/actions/operations/plans", async original => ({ ...(await original<object>()), prepareConfigurationPlan: m.prepare, executeConfigurationPlan: m.execute }));
import { planRequest } from "./service";

// Test data only: the request text is an example, never read by runtime logic.
const request = "Shto një njohuri të re: Pagesa mund të bëhet edhe me transfertë bankare.";
const access = { businessId: "business", userId: "owner", modules: ["knowledge"], catalogSource: "internal" as const };
const proposal = { action: "configuration_apply", id: null, message: "Po e shtoj.", planRelation: "new", choices: [], automation: null, changes: [
  { field: "steps", value: JSON.stringify([{ key: "knowledge.save", input: { title: "Pagesa", body: "Pagesa mund të bëhet edhe me transfertë bankare.", is_active: true } }]) },
] };
const review = (value: object) => ({ status: "completed", output_text: JSON.stringify({ question: "", remainingQuestion: "", ...value }) });
const grounded = { step: 0, quote: "Pagesa mund të bëhet edhe me transfertë bankare.", withinRequest: true, factsGrounded: true };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("OPENAI_API_KEY", "synthetic-key");
  process.env.TOKEN_ENCRYPTION_KEY = "synthetic-test-key";
  m.from.mockImplementation(() => {
    const q = { select: () => q, eq: () => q, in: () => q, order: () => q, limit: () => q, gte: () => q, maybeSingle: async () => ({ data: null, error: null }),
      returns: async () => ({ data: [], count: 0, error: null }) };
    return q;
  });
});
const points = () => m.events.mock.calls.flatMap(([events]) => events).filter(e => e.capability === "assistant.configuration_apply").map(e => e.point);

it.each([
  ["the review's own question", review({ question: "Si dëshiron ta titullosh këtë njohuri?", steps: [grounded] }), "Si dëshiron ta titullosh këtë njohuri?"],
  ["a step without evidence in the request", review({ steps: [{ ...grounded, factsGrounded: false }] }), "Duhet sqaruar informacioni ose ndryshimi që dëshiron përpara aktivizimit."],
  ["a quote that is not in the request", review({ steps: [{ ...grounded, quote: "Pagesa me kartë" }] }), "Duhet sqaruar informacioni ose ndryshimi që dëshiron përpara aktivizimit."],
])("asks the owner as a normal reply when the review needs %s, and changes nothing", async (_case, reviewed, question) => {
  m.model.mockResolvedValueOnce({ status: "completed", output_text: JSON.stringify(proposal) }).mockResolvedValueOnce(reviewed);
  const result = await planRequest(access, request, []);
  expect(result).toMatchObject({ clarifying: true, message: question });
  expect(result).not.toHaveProperty("token");
  expect(result).not.toHaveProperty("saved");
  expect(m.prepare).not.toHaveBeenCalled();
  expect(m.execute).not.toHaveBeenCalled();
  expect(points()).toEqual(["requested", "clarified"]);
});

it.each([
  ["invalid review output", review({ steps: [{ ...grounded, step: 5 }] })],
  ["a missing review answer", { status: "completed", output_text: "{}" }],
])("keeps %s a controlled failure, without preparing a change", async (_case, reviewed) => {
  m.model.mockResolvedValueOnce({ status: "completed", output_text: JSON.stringify(proposal) }).mockResolvedValueOnce(reviewed);
  await expect(planRequest(access, request, [])).rejects.toThrow("Verifikimi i konfigurimit nuk përfundoi.");
  expect(m.prepare).not.toHaveBeenCalled();
  expect(points()).not.toContain("clarified");
});

it("keeps an unreachable review model a failure, not a question", async () => {
  m.model.mockResolvedValueOnce({ status: "completed", output_text: JSON.stringify(proposal) }).mockRejectedValueOnce(Error("provider unavailable"));
  await expect(planRequest(access, request, [])).rejects.toThrow("provider unavailable");
  expect(m.prepare).not.toHaveBeenCalled();
});
