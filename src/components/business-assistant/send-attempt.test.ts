import { describe, expect, it } from "vitest";
import { sendAttemptFor } from "./send-attempt";

describe("sendAttemptFor", () => {
  let n = 0;
  const newId = () => `id-${++n}`;

  it("keeps the id when the same request is sent again after an unknown outcome", () => {
    const first = sendAttemptFor(null, "k", false, newId);
    expect(sendAttemptFor(first, "k", false, newId)).toBe(first);
  });

  it("gives a different request a new id", () => {
    const first = sendAttemptFor(null, "k", false, newId);
    expect(sendAttemptFor(first, "other", false, newId).id).not.toBe(first.id);
  });

  it("gives a retry of a failed read a new id even for the same text and context", () => {
    const first = sendAttemptFor(null, "k", false, newId);
    const retry = sendAttemptFor(first, "k", true, newId);
    expect(retry.key).toBe("k");
    expect(retry.id).not.toBe(first.id);
  });
});
