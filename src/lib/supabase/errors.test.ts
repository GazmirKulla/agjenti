import { describe, expect, it } from "vitest";
import { isUniqueViolation, raisedCode } from "./errors";

describe("raisedCode", () => {
  it("returns the bare code our SQL raised", () => {
    expect(raisedCode({ message: "stale_workflow", code: "P0001" })).toBe("stale_workflow");
  });

  it("returns null for any message that is not exactly a code", () => {
    expect(raisedCode({ message: "stale_workflow: revision 3" })).toBeNull();
    expect(raisedCode({ message: 'duplicate key value violates unique constraint "x"', code: "23505" })).toBeNull();
    expect(raisedCode({ message: "TypeError: fetch failed" })).toBeNull();
    expect(raisedCode({ message: "" })).toBeNull();
    expect(raisedCode({})).toBeNull();
    expect(raisedCode(null)).toBeNull();
  });
});

describe("isUniqueViolation", () => {
  it("reads the SQLSTATE, not the text", () => {
    expect(isUniqueViolation({ message: "anything", code: "23505" })).toBe(true);
    expect(isUniqueViolation({ message: "duplicate key value violates unique constraint", code: "23503" })).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
  });
});
