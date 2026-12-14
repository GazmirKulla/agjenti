import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ user: vi.fn(), memberships: vi.fn(), record: vi.fn() }));
vi.mock("@/lib/tenant/access", () => ({ getSessionUser: mocks.user, listMemberships: mocks.memberships }));
vi.mock("@/lib/tracking/system-events", () => ({ recordSystem: mocks.record }));
import { POST as open } from "./route";
import { DELETE as end, GET as follow, POST as command, PUT as report } from "./[token]/route";
import { GET as photo, PUT as addPhoto } from "./[token]/photos/[photo]/route";

const token = "t".repeat(43), hostKey = "k".repeat(43), id = "11111111-1111-4111-8111-111111111111";
const request = (method: string, body?: BodyInit, headers: Record<string, string> = {}) =>
  new Request("http://localhost:3003/api/live-assistant/shared", { method, body, headers: { host: "localhost:3003", origin: "http://localhost:3003", ...headers } });
const room = { params: Promise.resolve({ token }) }, picture = { params: Promise.resolve({ token, photo: id }) };
const opening = () => open(request("POST", JSON.stringify({ token, hostKey })));
const state = JSON.stringify({ status: "listening", speaking: false, order: ["a"], turns: [{ id: "a", role: "user", text: "Hello", done: true }], applied: 0, acted: false, photos: [] });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.user.mockResolvedValue({ id: "user" });
  mocks.memberships.mockResolvedValue({ admin: false, businesses: [{ id: "b" }] });
});

it("opens a link only for someone who may use the live assistant", async () => {
  mocks.user.mockResolvedValue(null);
  expect((await opening()).status).toBe(401);
  mocks.user.mockResolvedValue({ id: "user" });
  mocks.memberships.mockResolvedValue({ admin: false, businesses: [] });
  expect((await opening()).status).toBe(403);
  expect((await follow(request("GET"), room)).status).toBe(404);
});

it("lets the partner read, add a photo and ask for a pause, but not report or end", async () => {
  expect((await opening()).status).toBe(200);
  expect((await report(request("PUT", state, { "x-live-host": hostKey }), room)).status).toBe(200);
  const stream = await follow(request("GET"), room);
  const reader = stream.body!.getReader();
  expect(JSON.parse(new TextDecoder().decode((await reader.read()).value))).toMatchObject({ type: "state", full: true, turns: [{ text: "Hello" }] });
  await reader.cancel();

  expect((await report(request("PUT", state), room)).status).toBe(403);
  expect((await end(request("DELETE"), room)).status).toBe(403);
  expect((await command(request("POST", JSON.stringify({ want: "pause", base: 0 })), room)).status).toBe(200);
  expect((await command(request("POST", JSON.stringify({ want: "stop", base: 0 })), room)).status).toBe(400);

  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9]);
  expect((await addPhoto(request("PUT", "<svg>"), picture)).status).toBe(400);
  expect((await addPhoto(request("PUT", new Uint8Array(200_001)), picture)).status).toBe(400);
  expect((await addPhoto(request("PUT", jpeg, { origin: "https://other.example" }), picture)).status).toBe(403);
  expect((await addPhoto(request("PUT", jpeg), picture)).status).toBe(200);
  expect((await photo(request("GET"), picture)).headers.get("content-type")).toBe("image/jpeg");

  expect((await end(request("DELETE", undefined, { "x-live-host": hostKey }), room)).status).toBe(200);
  expect((await photo(request("GET"), picture)).status).toBe(404);
});
