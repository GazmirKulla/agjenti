import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ user: vi.fn(), memberships: vi.fn(), structured: vi.fn(), record: vi.fn() }));
vi.mock("@/lib/tenant/access", () => ({ getSessionUser: mocks.user, listMemberships: mocks.memberships }));
vi.mock("@/lib/tracking/system-events", () => ({ recordSystem: mocks.record }));
vi.mock("@/lib/ai/model", () => ({ structured: mocks.structured }));
import { POST } from "./route";

const post = (body: unknown, origin = "http://localhost:3003") => POST(new Request("http://localhost:3003/api/live-assistant/speakers", {
  method: "POST", body: JSON.stringify(body), headers: { host: "localhost:3003", origin, "content-type": "application/json" },
}));
const answer = (...utterances: { n: number; speaker: string }[]) => mocks.structured.mockResolvedValue({ ok: true, value: { utterances } });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.user.mockResolvedValue({ id: "user" });
  mocks.memberships.mockResolvedValue({ admin: false, businesses: [{ id: "b" }] });
});

it("returns one speaker for each utterance", async () => {
  answer({ n: 1, speaker: "A" }, { n: 2, speaker: "B" });
  const response = await post({ utterances: ["Sa kushton?", "Njëzet euro."] });
  expect(await response.json()).toEqual({ speakers: ["A", "B"] });
});

it("refuses an answer that does not match the utterances", async () => {
  for (const wrong of [[{ n: 1, speaker: "A" }], [{ n: 2, speaker: "A" }, { n: 1, speaker: "B" }]]) {
    answer(...wrong);
    expect((await post({ utterances: ["Sa kushton?", "Njëzet euro."] })).status).toBe(502);
  }
  expect(mocks.record).toHaveBeenCalledWith("system.live_assistant", "speakers_failed", { reason: "speakers:invalid" });
});

it("refuses other sites, people without access and invalid transcripts before asking a model", async () => {
  expect((await post({ utterances: ["x"] }, "https://other.example")).status).toBe(403);
  expect((await post({ utterances: [] })).status).toBe(400);
  expect((await post({ utterances: Array(61).fill("x") })).status).toBe(400);
  mocks.memberships.mockResolvedValue({ admin: false, businesses: [] });
  expect((await post({ utterances: ["x"] })).status).toBe(403);
  mocks.user.mockResolvedValue(null);
  expect((await post({ utterances: ["x"] })).status).toBe(401);
  expect(mocks.structured).not.toHaveBeenCalled();
});
