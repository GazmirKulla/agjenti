// Characterization of each step of the Assistant request (P2-5): written against the route
// before its work moved to `src/lib/business-assistant/request.ts`, and kept passing after.
import { beforeEach, expect, it, vi } from "vitest";
import { ContinuationError } from "@/lib/onboarding/continuation";
import { BriefingError } from "@/lib/business-assistant/briefing";

const m = vi.hoisted(() => ({
  user: vi.fn(), access: vi.fn(), profile: vi.fn(), navigation: vi.fn(),
  plan: vi.fn(), execute: vi.fn(), ticket: vi.fn(), booking: vi.fn(),
  persisted: vi.fn(), reassess: vi.fn(), history: [] as unknown[], prior: undefined as unknown,
  onboarding: vi.fn(), remind: vi.fn(), usage: vi.fn(), consume: vi.fn(), reply: vi.fn(), revalidate: vi.fn(),
  chart: vi.fn(), chartReply: vi.fn(), independent: vi.fn(), briefingPeriod: vi.fn(), briefing: vi.fn(), briefingReply: vi.fn(), composed: vi.fn(),
}));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: m.revalidate }));
vi.mock("@/lib/tenant/access", () => ({ getSessionUser: m.user, requireBusinessAccess: m.access }));
vi.mock("@/lib/dashboard/profile/service", () => ({ loadDashboardProfile: m.profile, loadNavigationProfile: m.navigation }));
vi.mock("@/lib/business-assistant/service", () => ({
  planRequest: m.plan, executeTicket: m.execute, openTicket: m.ticket, prepareBookingSelection: m.booking,
}));
vi.mock("@/lib/business-assistant/persistence", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/business-assistant/persistence")>(),
  reassessPlan: m.reassess,
  persistedTurn: async (access: unknown, body: unknown, input: unknown, run: (history: unknown[], prior: unknown, preferences: object) => unknown) => {
    m.persisted(access, body, input);
    return run(m.history, m.prior, { kept: true });
  },
}));
vi.mock("@/lib/onboarding/assistant-chat", () => ({ onboardingTurn: m.onboarding, remindOnboarding: m.remind }));
vi.mock("@/lib/billing/service", () => ({ loadBillingUsage: m.usage, consumeAssistantMessage: m.consume, consumeAssistantReply: m.reply }));
vi.mock("@/lib/business-assistant/report-chart", () => ({ reportChartQuestion: m.chart, orderChartReply: m.chartReply }));
vi.mock("@/lib/business-assistant/report-surface", () => ({ composedAnswersOn: m.composed }));
vi.mock("@/lib/business-assistant/request-relation", () => ({ isIndependentRequest: m.independent }));
vi.mock("@/lib/business-assistant/briefing-intent", () => ({ briefingQuestion: m.briefingPeriod }));
vi.mock("@/lib/business-assistant/briefing-model", () => ({ briefingReply: m.briefingReply }));
vi.mock("@/lib/business-assistant/briefing", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/business-assistant/briefing")>(), loadBriefing: m.briefing,
}));
import { POST } from "./route";

const access = { accessToken: undefined, userId: "user", businessId: "business", modules: ["products"], catalogSource: "internal", session: { slug: "demo", request: expect.any(Request), timing: expect.any(Object) } };
const product = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const req = (body: unknown) => new Request("https://example.com/api/business-assistant?slug=demo", {
  method: "POST", headers: { origin: "https://example.com", "content-type": "application/json" }, body: JSON.stringify(body),
});
const send = async (body: unknown) => { const response = await POST(req(body)); return { status: response.status, body: await response.json() }; };

beforeEach(() => {
  vi.clearAllMocks();
  m.history = []; m.prior = undefined;
  m.user.mockResolvedValue({ id: "user" });
  m.access.mockResolvedValue({ business: { id: "business", catalog_source: "internal" } });
  m.profile.mockResolvedValue({ enabledModules: ["products"] });
  m.navigation.mockResolvedValue({ hiddenModules: [] });
  m.plan.mockResolvedValue({ message: "Cilin produkt?" });
  m.onboarding.mockResolvedValue(null);
  m.remind.mockImplementation(async (_access, _id, result) => result);
  m.usage.mockResolvedValue({ available: 5 });
  m.consume.mockResolvedValue(true);
  m.reply.mockResolvedValue(true);
  m.chart.mockResolvedValue(null);
  m.composed.mockResolvedValue(false);
  m.independent.mockResolvedValue(false);
  m.briefingPeriod.mockResolvedValue(null);
});

it("confirms inside a conversation with the saved reference and the hidden-section hint", async () => {
  m.ticket.mockReturnValue({ id: "ticket-1", action: "product_update", values: {} });
  m.execute.mockResolvedValue({ message: "U ruajt.", path: "products" });
  m.navigation.mockResolvedValue({ hiddenModules: ["products"] });
  const { status, body } = await send({ mode: "confirm", token: "sealed", conversationId: "chat" });
  expect(status).toBe(200);
  expect(m.persisted).toHaveBeenCalledWith(access, expect.objectContaining({ token: "sealed" }),
    { content: "Konfirmova ndryshimin e shqyrtuar.", mode: "confirm", fingerprintData: "sealed" });
  expect(body).toEqual({
    message: expect.stringMatching(/^U ruajt\. Seksioni “.+” është i fshehur në menu\.$/), path: "products",
    moduleHint: { id: "products", label: expect.any(String) }, saved: true,
    outcome: { status: "backend_acknowledged", action: "product_update", reference: { table: "products", id: "ticket-1" } },
  });
  expect(m.revalidate).toHaveBeenCalledWith("/b/demo", "layout");
  expect(m.consume).not.toHaveBeenCalled();
});

it.each([
  ["booking_create", { table: "bookings", request_key: "assistant:ticket-1" }],
  ["operation_plan", { table: "business_operation_plans", id: "ticket-1" }],
  ["configuration_apply", { table: "business_operation_plans", id: "ticket-1" }],
  ["operation", { table: "business_operation_receipts", id: "ticket-1" }],
])("records the %s confirmation against its table", async (action, reference) => {
  m.ticket.mockReturnValue({ id: "ticket-1", action, values: {} });
  m.execute.mockResolvedValue({ message: "Gati.", configurationEffect: { saved: true } });
  m.navigation.mockRejectedValue(new Error("down"));
  const { body } = await send({ mode: "confirm", token: "sealed", conversationId: "chat" });
  expect(body.outcome).toEqual({ status: "backend_acknowledged", action, configurationEffect: { saved: true }, reference });
  expect(body.message).toBe("Gati.");
});

it("rejects a malformed confirmation token before opening it", async () => {
  expect((await send({ mode: "confirm", token: 7 })).status).toBe(400);
  expect((await send({ mode: "confirm", token: "x".repeat(300001) })).status).toBe(400);
  expect(m.execute).not.toHaveBeenCalled();
});

it("stores an onboarding answer without charging a message and refreshes when the profile changed", async () => {
  m.onboarding.mockResolvedValue({ message: "Faleminderit.", profileChanged: true });
  const { status, body } = await send({ mode: "plan", text: "Dyqan rrobash", conversationId: "chat", onboarding: { field: "category", values: ["clothes"] } });
  expect(status).toBe(200);
  expect(body).toEqual({ message: "Faleminderit.", profileChanged: true });
  expect(m.onboarding).toHaveBeenCalledWith(access, expect.objectContaining({ conversationId: "chat", text: "Dyqan rrobash" }));
  expect(m.revalidate).toHaveBeenCalledWith("/b/demo", "layout");
  expect(m.usage).not.toHaveBeenCalled(); expect(m.consume).not.toHaveBeenCalled(); expect(m.plan).not.toHaveBeenCalled();
});

it("rejects an answer to a closed onboarding question and maps continuation failures to their status", async () => {
  expect(await send({ mode: "plan", text: "Po", conversationId: "chat", onboarding: { field: "category", values: ["x"] } }))
    .toEqual({ status: 409, body: { error: "Kjo pyetje nuk është më e hapur. Rifresko bisedën." } });
  expect((await send({ mode: "plan", text: "Po", conversationId: "chat", onboarding: "bad" })).status).toBe(400);
  m.onboarding.mockRejectedValue(new ContinuationError("Biseda nuk u gjet.", 404));
  expect(await send({ mode: "plan", text: "Po", conversationId: "chat" })).toEqual({ status: 404, body: { error: "Biseda nuk u gjet." } });
  expect(m.plan).not.toHaveBeenCalled();
});

it("skips onboarding when the message carries a booking choice, material or proposal", async () => {
  await send({ mode: "plan", text: "Ndrysho", conversationId: "chat", pendingToken: "sealed" });
  expect(m.onboarding).not.toHaveBeenCalled();
  expect(m.plan).toHaveBeenCalled();
});

it("stops before any model work when the plan's messages are used up", async () => {
  m.usage.mockResolvedValue({ available: 0 });
  const { status, body } = await send({ mode: "plan", text: "Ndrysho çmimin" });
  expect(status).toBe(400);
  expect(body.error).toMatch(/^Mesazhet e paketës/);
  expect(m.briefingPeriod).not.toHaveBeenCalled(); expect(m.plan).not.toHaveBeenCalled();
});

it("keeps answering when the allowance cannot be read and charges one message after the reply", async () => {
  m.usage.mockRejectedValue(new Error("down"));
  m.plan.mockImplementation(async () => { expect(m.consume).not.toHaveBeenCalled(); return { message: "Gati" }; });
  expect((await send({ mode: "plan", text: "Ndrysho çmimin" })).status).toBe(200);
  expect(m.consume).toHaveBeenCalledTimes(1); expect(m.consume).toHaveBeenCalledWith("business");
});

it("does not charge a message when planning fails", async () => {
  m.plan.mockRejectedValue(new Error("model down"));
  expect((await send({ mode: "plan", text: "Ndrysho çmimin" })).status).toBe(500);
  expect(m.consume).not.toHaveBeenCalled();
});

it("reviews a booking choice only inside its conversation and replaces the plan", async () => {
  expect((await send({ mode: "plan", text: "Ora 10", bookingSelection: { slot: 1 } })).status).toBe(400);
  expect((await send({ mode: "plan", text: "Ora 10", bookingSelection: { slot: 1 }, conversationId: "chat", pendingToken: "x" })).status).toBe(400);
  m.booking.mockResolvedValue({ message: "Konfirmo rezervimin.", token: "t" });
  const { body } = await send({ mode: "plan", text: " Ora 10 ", bookingSelection: { slot: 1 }, conversationId: "chat" });
  expect(body).toEqual({ message: "Konfirmo rezervimin.", token: "t", replacePlan: true });
  expect(m.booking).toHaveBeenCalledWith(access, { slot: 1 });
  expect(m.persisted).toHaveBeenCalledWith(access, expect.any(Object), { content: "Ora 10", context: undefined, mode: "plan", fingerprintData: { slot: 1 } });
  // A reply in a conversation is counted by its request (consume_assistant_reply), once.
  expect(m.reply).toHaveBeenCalledTimes(1); expect(m.consume).not.toHaveBeenCalled();
});

it("answers a briefing question in its conversation with the stored context and the onboarding reminder", async () => {
  m.briefingPeriod.mockResolvedValue("today");
  m.briefing.mockResolvedValue({ period: "today" });
  m.briefingReply.mockReturnValue({ message: "Sot: 2 porosi." });
  m.prior = { context: { page: "orders" } };
  const { body } = await send({ mode: "plan", text: "Si shkoi sot?", conversationId: "chat" });
  expect(body).toEqual({ briefing: { period: "today" }, message: "Sot: 2 porosi.", recoveryContext: { page: "orders" } });
  expect(m.remind).toHaveBeenCalledWith(access, "chat", body);
  expect(m.reassess).not.toHaveBeenCalled(); expect(m.plan).not.toHaveBeenCalled();
  expect(m.reply).toHaveBeenCalledTimes(1); expect(m.consume).not.toHaveBeenCalled();
});

it("does not treat a briefing question with material as a briefing", async () => {
  m.briefingPeriod.mockResolvedValue("today");
  const { sealAttachment } = await import("@/lib/agents/test-chat/attachments");
  vi.stubEnv("TOKEN_ENCRYPTION_KEY", "a".repeat(64));
  try {
    const file = sealAttachment({ name: "a.txt", kind: "document", text: "x" }, "user", "business");
    await send({ mode: "plan", text: "Si shkoi sot?", attachments: [file.token] });
  } finally { vi.unstubAllEnvs(); }
  expect(m.briefing).not.toHaveBeenCalled();
  expect(m.plan).toHaveBeenCalled();
});

it("maps an unavailable briefing to its status with the generic text", async () => {
  m.briefingPeriod.mockResolvedValue("today");
  m.briefing.mockRejectedValue(new BriefingError(503));
  expect(await send({ mode: "plan", text: "Si shkoi sot?" })).toEqual({ status: 503, body: { error: "Veprimi nuk përfundoi. Provo përsëri pas pak." } });
});

it("refuses to retarget an earlier plan to a different selection", async () => {
  m.prior = { request: "Ndrysho çmimin", target: { kind: "product", id: product } };
  m.reassess.mockResolvedValue({ recovery: { verified: true }, plan: { snapshot: m.prior } });
  const { status, body } = await send({ mode: "plan", text: "Edhe emrin", conversationId: "chat",
    context: { page: "products", entryPoint: "contextual", entityType: "product", entityId: other } });
  expect(status).toBe(409);
  expect(body.error).toBe("Ky plan i përket një elementi tjetër. Fillo një bisedë të re për zgjedhjen e re.");
  expect(m.reassess).toHaveBeenCalledWith(access, { revision: 0, snapshot: m.prior, preferences: {} });
  expect(m.plan).not.toHaveBeenCalled();
});

it("continues an earlier plan in its own target when the new message has no selection", async () => {
  m.history = [{ role: "user", content: "Ndrysho çmimin" }];
  const snapshot = { request: "Ndrysho çmimin", target: { kind: "product", id: product } };
  m.prior = { request: "old" };
  m.reassess.mockResolvedValue({ recovery: { verified: true }, plan: { snapshot } });
  m.plan.mockResolvedValue({ message: "U ruajt.", saved: true });
  const { body } = await send({ mode: "plan", text: "Bëje 20", conversationId: "chat" });
  const target = { page: "products", entityType: "product", entityId: product, entryPoint: "contextual" };
  expect(m.plan).toHaveBeenCalledWith(access, "Bëje 20", m.history, target, undefined, [], undefined, snapshot, { kept: true });
  expect(body).toEqual({ message: "U ruajt.", saved: true, recoveryContext: target });
  expect(m.revalidate).toHaveBeenCalledWith("/b/demo", "layout");
});

it("does not continue an earlier plan that no longer verifies", async () => {
  m.prior = { request: "old" };
  m.reassess.mockResolvedValue({ recovery: { verified: false, message: "Produkti u fshi." } });
  expect(await send({ mode: "plan", text: "Bëje 20", conversationId: "chat" }))
    .toEqual({ status: 409, body: { error: "Produkti u fshi. Fillo një bisedë të re për një objektiv tjetër." } });
});

it("answers a chart question outside a conversation as one charged message", async () => {
  m.chart.mockResolvedValue({ range: 7, kind: "line" });
  m.chartReply.mockResolvedValue({ message: "Grafiku", reportChart: true });
  const request = req({ mode: "plan", text: " Porositë e javës " });
  const response = await POST(request);
  expect(await response.json()).toEqual({ message: "Grafiku", reportChart: true });
  expect(m.chart).toHaveBeenCalledWith("Porositë e javës", []);
  expect(m.chartReply).toHaveBeenCalledWith("demo", { range: 7, kind: "line" }, request);
  expect(m.consume).toHaveBeenCalledTimes(1); expect(m.plan).not.toHaveBeenCalled();
});

it("with composed answers on, a period or chart question goes to the planner: no shortcut and no shortcut model call", async () => {
  // The shortcuts would answer as they would with everything off (no presentation wish, no coverage, no controls).
  m.composed.mockResolvedValue(true);
  m.briefingPeriod.mockResolvedValue("today");
  m.chart.mockResolvedValue({ range: 30, kind: "line" });
  await send({ mode: "plan", text: "Si shkoi sot, pa grafik?", conversationId: "chat" });
  await send({ mode: "plan", text: "Porositë e 30 ditëve" });
  expect(m.briefingPeriod).not.toHaveBeenCalled(); expect(m.chart).not.toHaveBeenCalled();
  expect(m.briefing).not.toHaveBeenCalled(); expect(m.chartReply).not.toHaveBeenCalled();
  expect(m.plan).toHaveBeenCalledTimes(2);
  expect(m.composed).toHaveBeenCalledWith("business");
});

it("keeps only the last eight history messages", async () => {
  const history = Array.from({ length: 10 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `m${i}` }));
  await send({ mode: "plan", text: "Ndrysho", history });
  expect(m.plan).toHaveBeenCalledWith(access, "Ndrysho", history.slice(-8));
});
