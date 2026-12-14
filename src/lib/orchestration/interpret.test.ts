import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initialSnapshot } from "./contracts";
import { interpretCustomer } from "./interpret";
import { readingFailureCode } from "./reading-failure";
import { type Environment } from "./transition";

const { create } = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("openai", () => ({ default: class { responses = { create }; } }));
beforeEach(() => { create.mockReset(); vi.stubEnv("OPENAI_API_KEY", "synthetic-key"); });
afterEach(() => { vi.unstubAllEnvs(); });
const env: Environment = { mode: "test", now: 1000, definitions: [], startableVersionIds: new Set(), tools: [], promptTtlMs: 60000 };
function input() { return { state: initialSnapshot("business", "conversation", "test"), message: "Please continue", env, history: [], deadline: Date.now() + 5000 }; }
describe("model failure boundary", () => {
  it("returns a controlled provider error without a phrase-based approval fallback", async () => {
    create.mockRejectedValue(new Error("provider unavailable"));
    const request = input();
    const before = structuredClone(request.state);
    await expect(interpretCustomer(request)).rejects.toMatchObject({ reason: "provider" });
    expect(request.state).toEqual(before);
    expect(create).toHaveBeenCalledTimes(1);
  });
  it.each([
    { status: "incomplete", output_text: '{"revision":0,"commands":[],"needsClarification":false}' },
    { status: "completed", output_text: "" },
  ])("does not accept incomplete/refused output %#", async response => {
    create.mockResolvedValue(response);
    await expect(interpretCustomer(input())).rejects.toMatchObject({ reason: "incomplete" });
  });
  it("names the contract field that failed, without its list position, and records it as a code", async () => {
    create.mockResolvedValue({ status: "completed", output_text: JSON.stringify({ revision: 0, needsClarification: false,
      commands: [{ kind: "cancel", instanceId: "p1", evidence: "stop" }, { kind: "approve", instanceId: "p1", waitId: "", evidence: "yes" }] }) });
    const error = await interpretCustomer(input()).catch(e => e);
    expect(error).toMatchObject({ reason: "invalid_output", field: "commands.waitId" });
    expect(readingFailureCode(error)).toBe("reading.commands.waitId:invalid_output");
    expect(readingFailureCode(new Error("other"))).toBeNull();
  });
  it("rejects authority-bearing JSON even if the provider reports completion", async () => {
    create.mockResolvedValue({ status: "completed", output_text: '{"revision":0,"commands":[],"needsClarification":false,"authorized":true}' });
    await expect(interpretCustomer(input())).rejects.toMatchObject({ reason: "invalid_output" });
  });
  it("does not call a model after the turn budget is exhausted", async () => {
    await expect(interpretCustomer({ ...input(), deadline: Date.now() })).rejects.toMatchObject({ reason: "budget" });
    expect(create).not.toHaveBeenCalled();
  });
  it("tells the reading who wrote each business message, as data, and no times or process markers", async () => {
    create.mockResolvedValue({ status: "completed", output_text: JSON.stringify({ revision: 0, needsClarification: false, commands: [] }) });
    await interpretCustomer({ ...input(), history: [{ role: "user", content: "Si e porosis?", at: 1 },
      { role: "assistant", content: "Më dërgo emrin dhe adresën", at: 2, author: "staff" }] }).catch(() => undefined);
    const sent = JSON.parse(create.mock.calls[0][0].input);
    expect(sent.history).toEqual([{ role: "user", content: "Si e porosis?" }, { role: "assistant", content: "Më dërgo emrin dhe adresën", author: "staff" }]);
  });
});

describe("the reading never asks to see an image: the system reads them before it", () => {
  const reply = (extra: Record<string, unknown> = {}) => ({ status: "completed", output_text: JSON.stringify({ revision: 0, needsClarification: false, commands: [], ...extra }) });
  it("refuses a reading that asks for one", async () => {
    create.mockResolvedValue(reply({ needsVisual: ["r1"] }));
    await expect(interpretCustomer(input())).rejects.toMatchObject({ reason: "invalid_output" });
  });
});
