/**
 * Contract amendment 2 (progressive-streaming-m0-contract.md §14): the `data` event on the wire, in the server writer, in
 * the streamed response and in the panel's reader. Verified datasets only, never an end, never after the end.
 */
import { describe, expect, it, vi } from "vitest";
import { readAnswer } from "@/components/business-assistant/stream-reader";
import { answerAsStream, type StreamOutcome } from "./stream-response";
import { createStreamDecoder, createStreamWriter, encodeEvent, isTerminal, MAX_DATA_EVENT_BYTES, STREAM_PROTOCOL } from "./stream-protocol";
import { TERMINAL_ONLY_KEYS } from "./stream.fixture";
import { turnTiming, type TurnTiming } from "./turn-timing";
import { liveUnit } from "./read-data";
import type { Dataset } from "@/lib/presentation/protocol";

const BUSINESS = "5e7e7e7e-0000-4000-8000-00000000e001";
const datasets: Record<string, Dataset> = {
  an_a: { shape: "scalar", provenance: { reader: "analytics", businessId: BUSINESS, generatedAt: "2026-12-16T12:00:00Z", partial: true }, label: "Porosi", unit: "count", value: 3 },
};
const made = liveUnit(["an_a"], datasets, BUSINESS);
if (!("unit" in made)) throw new Error("fixture");
const SURFACE = made.surface;
/** Component types and fields a data event may never carry (§14.3). */
const FORBIDDEN = /"(type)":"(prose|section|calculator|form|figure)"|"(narrative|queries|adjust|sort|filter|heading)":/;
const wire = (...events: string[]) => events.join("");
const ev = (type: string, id: number, payload: object) => `event: ${type}\nid: ${id}\ndata: ${JSON.stringify({ v: STREAM_PROTOCOL, ...payload })}\n\n`;
const READY = ev("ready", 1, { protocol: 1 }), BEGUN = ev("status", 2, { stage: "begun" });
const DONE = (id: number) => ev("done", id, { result: { message: "ok" } });
const DATA = (id: number, unit = "an_a", surface: unknown = SURFACE) => ev("data", id, { unit, surface });
const response = (text: string) => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(text)); c.close(); } }),
  { headers: { "Content-Type": "text/event-stream" } });

describe("wire format", () => {
  it("encodes and decodes a data event as a non-terminal event", () => {
    const decoder = createStreamDecoder();
    const out = decoder.push(wire(READY, BEGUN, encodeEvent({ type: "data", unit: "an_a", surface: SURFACE }, 3), DONE(4)));
    expect(out.map(e => e.type)).toEqual(["ready", "status", "data", "done"]);
    expect(out[2]).toEqual({ type: "data", unit: "an_a", surface: SURFACE });
    expect(isTerminal(out[2])).toBe(false);
  });

  it("malformed, duplicate and late data events never reach the reader", () => {
    const decoder = createStreamDecoder();
    const out = decoder.push(wire(READY, BEGUN, DATA(3, "AN_A"), DATA(4, "an_a", [1]), "event: data\nid: 5\ndata: {nope\n\n",
      DATA(6), DATA(6), DONE(7), DATA(8)));
    expect(out.map(e => e.type)).toEqual(["ready", "status", "data", "done"]);
    expect(decoder.counts).toMatchObject({ malformed: 3, duplicate: 1, afterTerminal: 1 });
  });

  it("R5: a data event carries no terminal-only key and no forbidden component or field", () => {
    const payload = JSON.parse(encodeEvent({ type: "data", unit: "an_a", surface: SURFACE }, 1).split("\n").find(l => l.startsWith("data: "))!.slice(6));
    expect(Object.keys(payload).sort()).toEqual(["surface", "unit", "v"]);
    for (const key of TERMINAL_ONLY_KEYS) expect(payload).not.toHaveProperty(key);
    expect(JSON.stringify(payload.surface)).not.toMatch(FORBIDDEN);
    expect(payload.v).toBe(1); // never a newer version: an old client would stop reading the whole answer
  });
});

describe("server writer", () => {
  it("true only when enqueued; false after the end, above 64 KiB, or for an invalid unit; ids stay consecutive", () => {
    const out: string[] = [];
    const writer = createStreamWriter(text => out.push(text));
    writer.status("begun");
    expect(writer.data("an_a", SURFACE)).toBe(true);
    expect(writer.data("Bad Unit", SURFACE)).toBe(false);
    expect(writer.data("an_a", { big: "x".repeat(MAX_DATA_EVENT_BYTES) })).toBe(false);
    expect(writer.closed).toBe(false); // a refused data event never closes the answer
    writer.done({ message: "ok" });
    expect(writer.data("an_a", SURFACE)).toBe(false);
    const events = createStreamDecoder().push(out.join(""));
    expect(events.map(e => e.type)).toEqual(["ready", "status", "data", "done"]);
    expect(out.map(t => Number(/id: (\d+)/.exec(t)?.[1]))).toEqual([1, 2, 3, 4]);
    expect(writer.counts.dropped).toBe(3);
  });

  it("a connection that refused a write makes data return false, and the turn goes on", () => {
    let fail = false;
    const writer = createStreamWriter(() => { if (fail) throw new Error("gone"); });
    fail = true;
    expect(writer.data("an_a", SURFACE)).toBe(false);
    expect(() => writer.done({})).not.toThrow();
  });
});

describe("streamed response", () => {
  function harness(work: (timing: TurnTiming, data: (unit: string, surface: unknown) => boolean) => Promise<unknown>) {
    const ended = vi.fn<(outcome: StreamOutcome) => void>();
    const response = answerAsStream({ timing: turnTiming(), run: work, ended, plain: a => Response.json(a.body, { status: a.status }),
      failure: () => ({ status: 400, body: { error: "x" } }) });
    return { response, ended };
  }

  it("no data before begun; data after begun; nothing after the end; one terminal event", async () => {
    let late: ((u: string, s: unknown) => boolean) | null = null;
    const results: boolean[] = [];
    const { response, ended } = harness(async (timing, data) => {
      results.push(data("an_a", SURFACE)); // before begun: there is no stream yet
      await timing.measure("begin", async () => undefined);
      results.push(data("an_a", SURFACE));
      late = data;
      return { message: "ok" };
    });
    const events = createStreamDecoder().push(await (await response).text());
    expect(results).toEqual([false, true]);
    expect(late!("an_a", SURFACE)).toBe(false);
    expect(events.map(e => e.type)).toEqual(["ready", "status", "data", "done"]);
    expect(ended.mock.calls).toEqual([[{ status: 200, point: "completed" }]]);
  });

  it("a turn that fails after data ends with today's error event, and its data is not the answer", async () => {
    const { response } = harness(async (timing, data) => {
      await timing.measure("begin", async () => undefined);
      data("an_a", SURFACE);
      throw new Error("x");
    });
    const events = createStreamDecoder().push(await (await response).text());
    expect(events.map(e => e.type)).toEqual(["ready", "status", "data", "error"]);
  });
});

describe("the panel's reader", () => {
  it("hands data to onData and still completes on done; data never ends the answer", async () => {
    const seen: [string, unknown][] = [];
    const answer = await readAnswer(response(wire(READY, BEGUN, DATA(3), DONE(4))), () => {}, (unit, surface) => seen.push([unit, surface]));
    expect(answer).toEqual({ kind: "done", data: { message: "ok" } });
    expect(seen).toEqual([["an_a", SURFACE]]);
  });

  it("without onData (a caller that does not show data) the event is ignored", async () => {
    expect(await readAnswer(response(wire(READY, BEGUN, DATA(3), DONE(4))), () => {})).toEqual({ kind: "done", data: { message: "ok" } });
  });

  it("a stream that breaks after data is interrupted, recorded: the answer comes from the history", async () => {
    expect(await readAnswer(response(wire(READY, BEGUN, DATA(3))), () => {}, () => {})).toEqual({ kind: "interrupted", begun: true });
  });

  it("an error after data is today's error", async () => {
    const error = ev("error", 4, { status: 400, body: { error: "Jo." } });
    expect(await readAnswer(response(wire(READY, BEGUN, DATA(3), error)), () => {}, () => {})).toEqual({ kind: "error", status: 400, data: { error: "Jo." } });
  });
});
