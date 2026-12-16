/**
 * M1 exactly-once rules (docs/research/progressive-streaming-m0-rebase-verification.md §11): whatever the order of the
 * turn's end and the client's disconnect, a streamed answer has one terminal event, one `ended` call (the timing line
 * and tracking), no timer left and a closed status decorator. Statuses come from the decorator of the real TurnTiming.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { answerAsStream, type StreamOutcome } from "./stream-response";
import { observedTiming } from "./stream-status";
import { createStreamDecoder, isTerminal } from "./stream-protocol";
import { turnTiming, type TurnTiming } from "./turn-timing";

afterEach(() => { vi.useRealTimers(); });

function harness(work: (timing: TurnTiming) => Promise<unknown>) {
  const ended = vi.fn<(outcome: StreamOutcome) => void>();
  const plain = vi.fn((answer: { status: number; body: unknown }) => Response.json(answer.body, { status: answer.status }));
  const response = answerAsStream({
    timing: turnTiming(), run: work, plain, ended,
    failure: error => ({ status: 400, body: { error: error instanceof Error ? error.message : "x" } }),
  });
  return { response, ended, plain };
}
const begin = (timing: TurnTiming) => timing.measure("begin", async () => undefined);
async function events(response: Response) {
  const decoder = createStreamDecoder();
  const list = decoder.push(await response.text());
  return list;
}
const gate = () => { let open!: (value?: unknown) => void; const promise = new Promise(resolve => { open = resolve; }); return { promise, open }; };

describe("answerAsStream", () => {
  it("success: ready, begun, statuses, one done, ended once as completed, no timer left", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const { response, ended, plain } = harness(async timing => {
      await begin(timing);
      await timing.measure("context", async () => undefined);
      await timing.measure("planner_model", async () => undefined);
      return { message: "ok" };
    });
    const list = await events(await response);
    expect(list.map(e => e.type === "status" ? e.stage : e.type)).toEqual(["ready", "begun", "context", "model", "done"]);
    expect(list.filter(isTerminal)).toHaveLength(1);
    expect(ended.mock.calls).toEqual([[{ status: 200, point: "completed" }]]);
    expect(plain).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("an error after begun: one error event with the failure's status and body, ended once as failed", async () => {
    const { response, ended } = harness(async timing => { await begin(timing); throw new Error("nope"); });
    const list = await events(await response);
    expect(list.filter(isTerminal)).toEqual([{ type: "error", status: 400, body: { error: "nope" } }]);
    expect(ended.mock.calls).toEqual([[{ status: 400, point: "failed" }]]);
  });

  it("a turn that ends before begun answers as plain JSON: no stream, no ended call", async () => {
    for (const work of [async () => ({ message: "early" }), async () => { throw new Error("allowance"); }]) {
      const { response, ended, plain } = harness(work);
      const answer = await response;
      expect(answer.headers.get("content-type")).toMatch(/^application\/json/);
      expect(plain).toHaveBeenCalledTimes(1);
      expect(ended).not.toHaveBeenCalled();
    }
  });

  it("a begin that throws is never begun: plain JSON error", async () => {
    const { response, ended, plain } = harness(timing => timing.measure("begin", async () => { throw new Error("stale"); }));
    expect((await response).status).toBe(400);
    expect(plain.mock.calls).toEqual([[{ status: 400, body: { error: "stale" } }]]);
    expect(ended).not.toHaveBeenCalled();
  });

  it("disconnect before the terminal event: the turn finishes, ended once as disconnected, nothing throws, no timer left", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const hold = gate();
    const finished = vi.fn();
    const { response, ended } = harness(async timing => {
      await begin(timing);
      await timing.measure("planner_model", () => hold.promise);
      finished();
      return { message: "ok" };
    });
    const reader = (await response).body!.getReader();
    await reader.read();
    await reader.cancel();
    expect(vi.getTimerCount()).toBe(0);
    hold.open();
    await vi.waitFor(() => expect(ended).toHaveBeenCalledTimes(1));
    expect(finished).toHaveBeenCalledTimes(1);
    expect(ended.mock.calls).toEqual([[{ status: 200, point: "disconnected" }]]);
  });

  it("disconnect after the terminal event: still one terminal and one ended (completed)", async () => {
    const { response, ended } = harness(async timing => { await begin(timing); return { message: "ok" }; });
    const answer = await response;
    await vi.waitFor(() => expect(ended).toHaveBeenCalledTimes(1));
    const reader = answer.body!.getReader();
    let text = "";
    for (;;) { const { done, value } = await reader.read(); if (done) break; text += new TextDecoder().decode(value); }
    await reader.cancel();
    expect(text.match(/event: done/g)).toHaveLength(1);
    expect(ended.mock.calls).toEqual([[{ status: 200, point: "completed" }]]);
  });

  it("a throwing ended callback, failure mapper or run never changes the answer or throws", async () => {
    const throwing = answerAsStream({
      timing: turnTiming(), plain: () => new Response("plain"),
      run: async timing => { await begin(timing); throw new Error("x"); },
      failure: () => { throw new Error("mapper down"); },
      ended: () => { throw new Error("sink down"); },
    });
    expect((await events(await throwing)).filter(isTerminal)).toEqual([{ type: "error", status: 500, body: { error: "Veprimi nuk përfundoi. Provo përsëri pas pak." } }]);
    const synchronous = harness(() => { throw new Error("sync"); });
    expect((await synchronous.response).status).toBe(400);
  });

  it("the turn starts synchronously, before answerAsStream returns (inside the caller's request scope)", () => {
    const started = vi.fn();
    void harness(async () => { started(); return {}; }).response;
    expect(started).toHaveBeenCalledTimes(1);
  });
});

describe("observedTiming", () => {
  it("emits a phase's stage when it starts, begun once when begin ends, and nothing after close; measurement is unchanged", async () => {
    const stages: string[] = [];
    const base = turnTiming();
    const timing = observedTiming(base, stage => { stages.push(stage); });
    await timing.measure("auth", async () => undefined);
    await timing.measure("begin", async () => undefined);
    await timing.measure("begin", async () => undefined);
    await timing.measure("reader", async () => undefined);
    await timing.measure("persist", async () => undefined);
    timing.close();
    await timing.measure("planner_model", async () => undefined);
    expect(stages).toEqual(["begun", "search"]);
    expect(Object.keys(base.summary({ mode: "plan", status: 200 }).phases as object)).toEqual(["auth", "begin", "planner_model", "reader", "persist"]);
  });

  it("a failed begin emits nothing and rethrows the same error; work starts synchronously; a throwing sink is ignored", async () => {
    const stages: string[] = [];
    const timing = observedTiming(turnTiming(), stage => { stages.push(stage); throw new Error("sink"); });
    const error = new Error("stale");
    await expect(timing.measure("begin", async () => { throw error; })).rejects.toBe(error);
    const started = vi.fn();
    const pending = timing.measure("context", async () => { started(); return 7; });
    expect(started).toHaveBeenCalledTimes(1);
    expect(await pending).toBe(7);
    expect(stages).toEqual(["context"]);
  });
});
