import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const sdk = vi.hoisted(() => {
  class Timeout extends Error {}
  return { create: vi.fn(), options: vi.fn(), business: vi.fn(), Timeout };
});
vi.mock("openai", () => ({
  default: class {
    static APIConnectionTimeoutError = sdk.Timeout;
    constructor(options: unknown) { sdk.options(options); }
    responses = { create: sdk.create };
  },
}));

import { structured, text } from "./model";
import { modelJsonSchema } from "./model-schema";
import { modelFor } from "./model-roles";
import { aiUsageBusiness } from "./usage";

const contract = z.strictObject({ kind: z.enum(["a", "b"]), evidence: z.string() });
const call = { role: "utility" as const, name: "probe", schema: contract, instructions: "read", input: "hello", timeoutMs: 1234 };
const answer = (value: unknown, status = "completed") => sdk.create.mockResolvedValue({ status, output_text: typeof value === "string" ? value : JSON.stringify(value) });

beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("OPENAI_API_KEY", "synthetic-never-sent"); });
afterEach(() => vi.unstubAllEnvs());

describe("structured", () => {
  it("returns the value the contract parsed and asks for exactly the contract's strict schema", async () => {
    answer({ kind: "a", evidence: "hello" });
    await expect(structured({ ...call, maxOutputTokens: 99 })).resolves.toEqual({ ok: true, value: { kind: "a", evidence: "hello" } });
    const request = sdk.create.mock.calls[0][0];
    expect(request).toMatchObject({ model: modelFor("utility"), store: false, instructions: "read", input: "hello", max_output_tokens: 99,
      text: { format: { type: "json_schema", name: "probe", strict: true, schema: modelJsonSchema(contract) } } });
    expect(sdk.options).toHaveBeenCalledWith(expect.objectContaining({ timeout: 1234, maxRetries: 0 }));
  });

  it("sends nothing without an API key", async () => {
    vi.stubEnv("OPENAI_API_KEY", " ");
    await expect(structured(call)).resolves.toEqual({ ok: false, reason: "unconfigured" });
    expect(sdk.create).not.toHaveBeenCalled();
  });

  it("names a timeout apart from other provider failures, without throwing", async () => {
    sdk.create.mockRejectedValueOnce(new sdk.Timeout("Request timed out."));
    await expect(structured(call)).resolves.toEqual({ ok: false, reason: "timeout" });
    sdk.create.mockRejectedValueOnce(new Error("rate limited"));
    await expect(structured(call)).resolves.toEqual({ ok: false, reason: "provider" });
  });

  it("refuses an answer that did not complete, even when its text parses", async () => {
    answer({ kind: "a", evidence: "hello" }, "incomplete");
    await expect(structured(call)).resolves.toEqual({ ok: false, reason: "incomplete" });
    answer("");
    await expect(structured(call)).resolves.toEqual({ ok: false, reason: "incomplete" });
  });

  it("refuses an answer that does not parse or does not meet the contract", async () => {
    answer("{not json");
    await expect(structured(call)).resolves.toEqual({ ok: false, reason: "invalid" });
    answer({ kind: "c", evidence: "hello" });
    await expect(structured(call)).resolves.toEqual({ ok: false, reason: "invalid" });
    answer({ kind: "a", evidence: "hello", extra: true });
    await expect(structured(call)).resolves.toEqual({ ok: false, reason: "invalid" });
  });

  it("attributes the usage to the business it names, and passes the call's own request fields", async () => {
    sdk.create.mockImplementation(async () => { sdk.business(aiUsageBusiness()); return { status: "completed", output_text: JSON.stringify({ kind: "b", evidence: "x" }) }; });
    await structured({ ...call, businessId: "business-1", request: { prompt_cache_key: "key-1" } });
    expect(sdk.business).toHaveBeenCalledWith("business-1");
    expect(sdk.create.mock.calls[0][0].prompt_cache_key).toBe("key-1");
  });
});

describe("text", () => {
  const free = { role: "assistant" as const, instructions: "write", input: "about", timeoutMs: 30_000 };

  it("returns the trimmed text, including one that stopped at the output limit", async () => {
    sdk.create.mockResolvedValue({ status: "incomplete", output_text: "  Një tekst  " });
    await expect(text(free)).resolves.toEqual({ ok: true, text: "Një tekst" });
    expect(sdk.create.mock.calls[0][0]).not.toHaveProperty("text");
  });

  it("fails on an empty text and on provider errors", async () => {
    sdk.create.mockResolvedValue({ status: "completed", output_text: "   " });
    await expect(text(free)).resolves.toEqual({ ok: false, reason: "incomplete" });
    sdk.create.mockRejectedValue(new Error("down"));
    await expect(text(free)).resolves.toEqual({ ok: false, reason: "provider" });
  });
});
