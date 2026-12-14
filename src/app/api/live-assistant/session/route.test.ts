import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ user: vi.fn(), memberships: vi.fn(), create: vi.fn(), record: vi.fn() }));
vi.mock("@/lib/tenant/access", () => ({ getSessionUser: mocks.user, listMemberships: mocks.memberships }));
vi.mock("@/lib/tracking/system-events", () => ({ recordSystem: mocks.record }));
vi.mock("@/lib/ai/openai", async () => {
  const { default: OpenAI } = await import("openai");
  return { default: class extends OpenAI { constructor(options: object) { super(options); this.realtime.calls.create = mocks.create; } } };
});
import { POST } from "./route";

const OFFER = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
let person = 0;
const post = (body = OFFER, headers: Record<string, string> = {}) => POST(new Request("http://localhost:3003/api/live-assistant/session", {
  method: "POST", body, headers: { host: "localhost:3003", origin: "http://localhost:3003", "content-type": "application/sdp", ...headers },
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("OPENAI_API_KEY", "test-key");
  // A new person each time: the limits are counted per person for the life of the module.
  const id = `user-${++person}`;
  mocks.user.mockResolvedValue({ id });
  mocks.memberships.mockResolvedValue({ admin: false, businesses: [{ id: "b" }] });
  mocks.create.mockImplementation(async () => new Response("v=0 answer"));
});

it("returns only the SDP answer and fixes a text-only session on the server", async () => {
  const response = await post();
  expect(response.status).toBe(201);
  expect(await response.text()).toBe("v=0 answer");
  const [body, options] = mocks.create.mock.calls[0];
  expect(body.sdp).toBe(OFFER);
  expect(body.session).toMatchObject({ output_modalities: ["text"], tracing: null });
  expect(options.headers["OpenAI-Safety-Identifier"]).toMatch(/^[0-9a-f]{64}$/);
  expect(mocks.record).toHaveBeenCalledWith("system.live_assistant", "connected", expect.anything());
});

it("refuses other sites, signed-out people and accounts without a business before calling OpenAI", async () => {
  expect((await post(OFFER, { origin: "https://other.example" })).status).toBe(403);
  mocks.memberships.mockResolvedValue({ admin: false, businesses: [] });
  expect((await post()).status).toBe(403);
  mocks.user.mockResolvedValue(null);
  expect((await post()).status).toBe(401);
  expect(mocks.create).not.toHaveBeenCalled();
});

it("refuses anything that is not an audio offer", async () => {
  expect((await post("{}", { "content-type": "application/json" })).status).toBe(415);
  expect((await post("hello")).status).toBe(400);
  expect((await post(OFFER + "x".repeat(70_000))).status).toBe(413);
  expect(mocks.create).not.toHaveBeenCalled();
});

it("stops a person who opens too many calls", async () => {
  for (let i = 0; i < 20; i++) expect((await post()).status).toBe(201);
  const refused = await post();
  expect(refused.status).toBe(429);
  expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(mocks.create).toHaveBeenCalledTimes(20);
});

it("records a provider failure with its reason and gives no detail away", async () => {
  mocks.create.mockRejectedValue(new Error("secret detail"));
  const response = await post();
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ code: "provider" });
  expect(mocks.record).toHaveBeenCalledWith("system.live_assistant", "failed", expect.objectContaining({ reason: "open:provider" }));
  vi.stubEnv("OPENAI_API_KEY", "");
  expect((await post()).status).toBe(501);
});
