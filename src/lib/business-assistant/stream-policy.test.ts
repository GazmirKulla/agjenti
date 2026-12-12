import { expect, it } from "vitest";
import { streamEligible, streamRollout, type StreamCandidate } from "./stream-policy";

const durable = { mode: "plan", text: "Sa porosi kam?", conversationId: "00000000-0000-4000-8000-0000000000c1", requestId: "00000000-0000-4000-8000-0000000000a1", revision: 2 };
const candidate = (over: Partial<StreamCandidate> = {}): StreamCandidate =>
  ({ rollout: "on", admin: false, accept: "text/event-stream", contentType: "application/json", body: durable, ...over });

it("the switch fails closed: only 'on' and 'admins' enable anything", () => {
  for (const value of [undefined, "", "off", "true", "1", "ON", "admin", "yes"]) expect(streamRollout(value)).toBe("off");
  expect(streamRollout(" on ")).toBe("on");
  expect(streamRollout("admins")).toBe("admins");
});

it("'admins' reaches platform administrators only; enabling the variable does not widen it", () => {
  expect(streamEligible(candidate({ rollout: "admins", admin: true }))).toBe(true);
  expect(streamEligible(candidate({ rollout: "admins", admin: false }))).toBe(false);
  expect(streamEligible(candidate({ rollout: "off", admin: true }))).toBe(false);
  expect(streamEligible(candidate({ rollout: "on", admin: false }))).toBe(true);
});

it("streams only when the client asks for it", () => {
  for (const accept of [null, "", "application/json", "*/*", "text/plain", "text/event-streams"])
    expect(streamEligible(candidate({ accept }))).toBe(false);
  expect(streamEligible(candidate({ accept: "application/json, text/event-stream;q=0.9" }))).toBe(true);
  expect(streamEligible(candidate({ accept: "TEXT/EVENT-STREAM" }))).toBe(true);
});

it("confirmations, workflow tests, Stop and audio keep today's JSON", () => {
  for (const mode of ["confirm", "workflow_test", "stop", undefined, "PLAN"])
    expect(streamEligible(candidate({ body: { ...durable, mode } }))).toBe(false);
  expect(streamEligible(candidate({ contentType: "multipart/form-data; boundary=x" }))).toBe(false);
});

it("a request without durable idempotency (no conversation, request id or revision) never streams", () => {
  for (const body of [{ ...durable, conversationId: undefined }, { ...durable, requestId: "r-1" }, { ...durable, revision: -1 },
    { ...durable, revision: "2" }, { ...durable, conversationId: "not-a-uuid" }, null, [], "plan"])
    expect(streamEligible(candidate({ body }))).toBe(false);
});
