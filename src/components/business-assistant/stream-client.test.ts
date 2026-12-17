/**
 * Phase 5A client contract (docs/research/progressive-streaming-m0-contract.md §5), M2: the panel's reader of one answer.
 * The wire is the real protocol (encodeEvent from stream-protocol.ts); only fetch is a stand-in, so every test also
 * counts the requests sent. Stop (C-11…C-15) is out of scope until its own milestone.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeEvent, HEARTBEAT, STREAM_HEADERS, type StreamEvent } from "@/lib/business-assistant/stream-protocol";
import { canStream, INCOMPATIBLE, INTERRUPTED_RECORDED, INTERRUPTED_UNRECORDED, postAnswer, progressLabel, readAnswer, settle,
  STREAM_ACCEPT, type Progress } from "./stream-reader";

/** Today's 200 body of a plan turn: persistence, blocks, a narrative surface, live actions, recovery flag. */
const BODY = { message: "Porosia është në rregull [1].", persistence: { conversationId: "c", revision: 3 }, recovered: false,
  blocks: [{ type: "surface", narrative: true, components: [] }, { type: "metrics", title: "Burimet", items: [] }],
  calculations: { k: { signature: "s" } }, form: { id: "f" } };
const ERROR = { error: "Ky propozim ka skaduar.", outcome: { status: "stale" }, publication: { state: "blocked" } };

const wire = (events: StreamEvent[], extra: string[] = []) => events.map((e, i) => encodeEvent(e, i + 1)).concat(extra);
/** A streamed response; `cut`: the body ends after these chunks without a terminal event (a dropped connection). */
function streamed(chunks: string[], { cut = false, fail = false } = {}) {
  const bytes = new TextEncoder();
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(bytes.encode(chunk));
      if (fail) controller.error(new TypeError("network error"));
      else if (cut || chunks.length) controller.close();
    },
  }), { status: 200, headers: STREAM_HEADERS });
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const progressOf = async (response: Response) => {
  const seen: Progress[] = [];
  const answer = await readAnswer(response, p => seen.push(p));
  return { answer, seen };
};
const settleError = (answer: Parameters<typeof settle>[0]) => { try { settle(answer); return null; } catch (e) { return e as Error & { recovery?: string }; } };

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("consuming the answer", () => {
  it("C-1 a JSON response (switch off, not eligible, a refusal before the turn) is handled exactly as before", async () => {
    for (const [body, status] of [[BODY, 200], [ERROR, 409], [{ error: "Nuk ke qasje." }, 403]] as const) {
      const { answer, seen } = await progressOf(json(body, status));
      expect(answer).toEqual({ kind: "json", ok: status === 200, status, data: body });
      expect(settle(answer)).toEqual({ ok: status === 200, data: body });
      expect(seen).toEqual([]);
    }
  });

  it("C-2 a stream's done carries the 200 body unchanged, so persistence, blocks, Generative UI and live actions take today's path", async () => {
    const { answer, seen } = await progressOf(streamed(wire([{ type: "ready", protocol: 1 }, { type: "status", stage: "begun" },
      { type: "status", stage: "context" }, { type: "status", stage: "model" }, { type: "status", stage: "search", reader: "order_detail" },
      { type: "done", result: BODY }], [HEARTBEAT])));
    expect(answer).toEqual({ kind: "done", data: BODY });
    expect(settle(answer)).toEqual({ ok: true, data: BODY });
    expect(seen).toEqual(["ready", "begun", "context", "model", "search"]);
  });

  it("C-2 split anywhere on the wire, even inside a multi-byte character, it reads the same body", async () => {
    const text = wire([{ type: "status", stage: "begun" }, { type: "done", result: { ...BODY, message: "Çmimi: 1 200 lekë — ë ç" } }]).join("");
    const bytes = new TextEncoder().encode(text);
    const response = new Response(new ReadableStream<Uint8Array>({ start(c) { for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7)); c.close(); } }),
      { headers: STREAM_HEADERS });
    expect(await readAnswer(response, () => {})).toEqual({ kind: "done", data: { ...BODY, message: "Çmimi: 1 200 lekë — ë ç" } });
  });

  it("C-3 an error terminal is today's non-ok body: its message, publication and outcome", async () => {
    const { answer } = await progressOf(streamed(wire([{ type: "status", stage: "begun" }, { type: "error", status: 409, body: ERROR }])));
    expect(answer).toEqual({ kind: "error", status: 409, data: ERROR });
    expect(settle(answer)).toEqual({ ok: false, data: ERROR });
  });

  it("C-4 the indicator shows only step labels from codes, the latest one; no server text before the terminal event", async () => {
    const { seen } = await progressOf(streamed(wire([{ type: "ready", protocol: 1 }, { type: "status", stage: "begun" }, { type: "status", stage: "proposal" },
      { type: "done", result: BODY }])));
    // Each progress value is a code; the label is the panel's own text for it, never anything the server sent.
    expect(seen.every(p => typeof p === "string" && /^[a-z_]+$/.test(p))).toBe(true);
    expect(seen.map(progressLabel)).toEqual(["Po punoj…", "Kërkesa u regjistrua", "Po përgatis ndryshimin"]);
    expect(progressLabel(null)).toBeNull();
    // Every stage the protocol knows has a label.
    for (const stage of ["context", "chart", "relation", "prior_plan", "briefing", "model", "search"] as const) expect(progressLabel(stage)).toBeTruthy();
  });

  it("C-5 only a plan request in a browser that can read a stream asks for one; FormData and other requests stay JSON", async () => {
    const send = vi.fn<typeof fetch>(async () => json(BODY));
    const signal = new AbortController().signal;
    await postAnswer("/api/business-assistant?slug=zana", JSON.stringify({ mode: "plan" }), { signal, stream: true }, () => {}, send);
    await postAnswer("/api/business-assistant?slug=zana", JSON.stringify({ mode: "confirm" }), { signal, stream: false }, () => {}, send);
    await postAnswer("/api/business-assistant?slug=zana", new FormData(), { signal, stream: true }, () => {}, send);
    const headers = send.mock.calls.map(([, init]) => (init?.headers ?? {}) as Record<string, string>);
    expect(headers[0]).toEqual({ "Content-Type": "application/json", Accept: STREAM_ACCEPT });
    expect(headers[1]).toEqual({ "Content-Type": "application/json" });
    expect(headers[2]).toEqual({});
    expect(STREAM_ACCEPT).toContain("application/json");
    // The check is on features, not the user agent: without a readable body it is off.
    expect(canStream()).toBe(true);
    vi.stubGlobal("ReadableStream", undefined);
    expect(canStream()).toBe(false);
  });
});

describe("interruptions and recovery (never an automatic resend)", () => {
  it("C-6 cut after begun: the answer will appear in the history; nothing is sent again", async () => {
    const send = vi.fn(async () => streamed(wire([{ type: "ready", protocol: 1 }, { type: "status", stage: "begun" }, { type: "status", stage: "model" }]), { cut: true }));
    const answer = await postAnswer("/x", "{}", { signal: new AbortController().signal, stream: true }, () => {}, send);
    expect(answer).toEqual({ kind: "interrupted", begun: true });
    const error = settleError(answer)!;
    expect(error.message).toBe(INTERRUPTED_RECORDED);
    expect(error.recovery).toBe("history");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("C-7 cut before begun: the request may not have been received; the owner may resend (the same requestId is the panel's)", async () => {
    const answer = await readAnswer(streamed(wire([{ type: "ready", protocol: 1 }]), { fail: true }), () => {});
    expect(answer).toEqual({ kind: "interrupted", begun: false });
    expect(settleError(answer)!.message).toBe(INTERRUPTED_UNRECORDED);
  });

  it("C-8 a newer protocol: stops reading, never interprets its events, recovers from the history", async () => {
    const newer = 'event: done\nid: 2\ndata: {"v":2,"result":{"message":"x"}}\n\n';
    const { answer, seen } = await progressOf(streamed([encodeEvent({ type: "status", stage: "begun" }, 1), newer]));
    expect(answer).toEqual({ kind: "incompatible" });
    expect(seen).toEqual(["begun"]);
    expect(settleError(answer)!.message).toBe(INCOMPATIBLE);
  });

  it("C-9 a fetch that fails before any response rejects as before, after exactly one request", async () => {
    const send = vi.fn(async () => { throw new TypeError("Failed to fetch"); });
    await expect(postAnswer("/x", "{}", { signal: new AbortController().signal, stream: true }, () => {}, send)).rejects.toThrow("Failed to fetch");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("C-10 an abort (unmount, timeout) only ends the reading: no request is sent, the stream ends as interrupted", async () => {
    const controller = new AbortController();
    const bytes = new TextEncoder();
    let enqueue!: (text: string) => void;
    const send = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = new ReadableStream<Uint8Array>({ start(c) {
        enqueue = text => c.enqueue(bytes.encode(text));
        init!.signal!.addEventListener("abort", () => c.error(new DOMException("aborted", "AbortError")));
      } });
      return new Response(body, { headers: STREAM_HEADERS });
    });
    const seen: Progress[] = [];
    const pending = postAnswer("/x", "{}", { signal: controller.signal, stream: true }, p => seen.push(p), send);
    await vi.waitFor(() => expect(send).toHaveBeenCalled());
    enqueue(wire([{ type: "status", stage: "begun" }]).join(""));
    await vi.waitFor(() => expect(seen).toEqual(["begun"]));
    controller.abort();
    expect(await pending).toEqual({ kind: "interrupted", begun: true });
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("M2 · Stop (not in this milestone)", () => {
  it.todo("C-11 Stop sends { mode: 'stop', requestId } and keeps reading the stream until its terminal event or a bounded wait");
  it.todo("C-12 `stopping` then error read_failed: 'stopped, nothing changed, you can ask again' with the existing retry");
  it.todo("C-13 `stopping` then done: the answer is shown; the message never claims it stopped");
  it.todo("C-14 `detached`: 'it may already be changing something; the result will appear in the history'");
  it.todo("C-15 `unknown` or a failed stop request: 'stop not confirmed', then the stream or the history decides");
});

describe("verified data before the answer (amendment 2)", () => {
  it("postAnswer hands data events to onData, completes on done, and sends exactly one request", async () => {
    const surface = { type: "surface", version: 2, root: "read_unit", components: [], data: {} };
    const send = vi.fn(async () => streamed(wire([{ type: "ready", protocol: 1 }, { type: "status", stage: "begun" },
      { type: "data", unit: "an_a", surface }, { type: "status", stage: "model" }, { type: "data", unit: "an_b", surface },
      { type: "done", result: BODY }])));
    const units: string[] = [], steps: Progress[] = [];
    const answer = await postAnswer("/api/business-assistant?slug=zana", JSON.stringify({ mode: "plan" }), { signal: new AbortController().signal, stream: true },
      p => steps.push(p), send as unknown as typeof fetch, unit => units.push(unit));
    expect(answer).toEqual({ kind: "done", data: BODY });
    expect(units).toEqual(["an_a", "an_b"]);
    expect(steps).toEqual(["ready", "begun", "model"]); // data never shows as a step
    expect(send).toHaveBeenCalledTimes(1);
  });
});
