import { describe, expect, it } from "vitest";
import {
  HEARTBEAT, MAX_EVENT_BYTES, STREAM_HEADERS, STREAM_PROTOCOL, createStreamDecoder, createStreamWriter, encodeEvent, isTerminal,
  readStopResponse, statusEvent, type StreamEvent,
} from "./stream-protocol";
import { DONE_BODIES, ERROR_ANSWERS, TERMINAL_ONLY_KEYS, TURNS } from "./stream.fixture";

const wire = (events: StreamEvent[]) => events.map((event, i) => encodeEvent(event, i + 1)).join("");
const bytes = (text: string) => new TextEncoder().encode(text);
const decodeAll = (chunks: (string | Uint8Array)[]) => {
  const decoder = createStreamDecoder();
  const events = chunks.flatMap(chunk => decoder.push(chunk));
  return { events, end: decoder.end(), counts: decoder.counts };
};

describe("protocol v1: encoding and decoding", () => {
  it("round-trips every fixture turn, and `done` carries today's JSON body unchanged", () => {
    for (const events of Object.values(TURNS)) {
      const { events: read, end } = decodeAll([wire(events)]);
      expect(read).toEqual(events);
      expect(end).toEqual({ kind: "complete", terminal: events.at(-1) });
    }
    const done = decodeAll([wire(TURNS.preparedChange)]).events.at(-1) as Extract<StreamEvent, { type: "done" }>;
    expect(JSON.stringify(done.result)).toBe(JSON.stringify(DONE_BODIES.prepared));
  });

  it("reads the same events whatever the chunk boundaries, including inside multi-byte characters and CRLF", () => {
    const events: StreamEvent[] = [{ type: "ready", protocol: 1 }, { type: "status", stage: "begun" },
      { type: "done", result: { message: "Çmimi u përditësua për 3 produkte — “Bluza” 💡 ë" } }];
    const encoded = bytes(wire(events).replace(/\n/g, "\r\n"));
    for (let cut = 1; cut < encoded.length; cut++) {
      const { events: read, end } = decodeAll([encoded.slice(0, cut), encoded.slice(cut)]);
      expect(read, `cut at ${cut}`).toEqual(events);
      expect(end.kind).toBe("complete");
    }
    // One byte at a time.
    expect(decodeAll([...encoded].map(b => new Uint8Array([b]))).events).toEqual(events);
  });

  it("accepts lone CR and LF line endings and multi-line data", () => {
    const text = "event: status\rid: 2\rdata: {\"v\":1,\ndata: \"stage\":\"model\"}\r\r";
    expect(decodeAll([text + "\n"]).events).toEqual([{ type: "status", stage: "model" }]);
    // A stream that ends right after a lone CR still completes its last event.
    const done = encodeEvent({ type: "done", result: DONE_BODIES.plain }, 3).replace(/\n/g, "\r");
    expect(decodeAll([text + done]).end).toEqual({ kind: "complete", terminal: { type: "done", result: DONE_BODIES.plain } });
  });

  it("ignores heartbeats and other comments", () => {
    const text = HEARTBEAT + encodeEvent({ type: "status", stage: "model" }, 1) + ": anything\n\n" + HEARTBEAT;
    expect(decodeAll([text]).events).toEqual([{ type: "status", stage: "model" }]);
  });

  it("sends the headers that keep compression and proxies from buffering", () => {
    expect(STREAM_HEADERS["Content-Type"]).toMatch(/^text\/event-stream/);
    expect(STREAM_HEADERS["Cache-Control"]).toContain("no-transform");
    expect(STREAM_HEADERS["X-Accel-Buffering"]).toBe("no");
  });
});

describe("protocol v1: robustness", () => {
  it("drops malformed events and keeps reading", () => {
    const text = "event: status\nid: 1\ndata: {not json\n\n" + "event: status\nid: 2\ndata: [1]\n\n" + "event: status\nid: 3\ndata: {\"stage\":\"model\"}\n\n"
      + "event: status\nid: 4\ndata: {\"v\":1,\"stage\":\"thinking_out_loud\"}\n\n" + "event: error\nid: 5\ndata: {\"v\":1,\"status\":200,\"body\":{\"error\":\"x\"}}\n\n"
      + encodeEvent({ type: "status", stage: "search", reader: "orders" }, 6);
    const { events, counts } = decodeAll([text]);
    expect(events).toEqual([{ type: "status", stage: "search", reader: "orders" }]);
    expect(counts.malformed).toBe(5);
  });

  it("accepts exactly one terminal event: later ones (and anything after) are ignored", () => {
    const text = wire([{ type: "status", stage: "model" }, { type: "done", result: DONE_BODIES.plain }])
      + encodeEvent({ type: "error", ...ERROR_ANSWERS.unexpected }, 3) + encodeEvent({ type: "done", result: DONE_BODIES.clarify }, 4);
    const { events, end, counts } = decodeAll([text]);
    expect(events.filter(isTerminal)).toHaveLength(1);
    expect(end).toEqual({ kind: "complete", terminal: { type: "done", result: DONE_BODIES.plain } });
    expect(counts.afterTerminal).toBe(2);
  });

  it("drops a repeated event id", () => {
    const one = encodeEvent({ type: "status", stage: "model" }, 2);
    const { events, counts } = decodeAll([encodeEvent({ type: "ready", protocol: 1 }, 1), one, one, encodeEvent({ type: "status", stage: "proposal" }, 3)]);
    expect(events.map(e => e.type === "status" ? e.stage : e.type)).toEqual(["ready", "model", "proposal"]);
    expect(counts.duplicate).toBe(1);
  });

  it("ignores event types and fields it does not know (a newer server of the same version)", () => {
    const text = "event: progress_hint\nid: 2\ndata: {\"v\":1,\"anything\":true}\n\n"
      + "event: status\nid: 3\ndata: {\"v\":1,\"stage\":\"model\",\"later\":\"field\"}\n\n";
    const { events, counts } = decodeAll([text]);
    expect(events).toEqual([{ type: "status", stage: "model" }]);
    expect(counts.ignored).toBe(1);
  });

  it("stops at a newer protocol version and asks for recovery, never guessing at its events", () => {
    const text = encodeEvent({ type: "status", stage: "begun" }, 1) + `event: done\nid: 2\ndata: {"v":${STREAM_PROTOCOL + 1},"result":{}}\n\n`
      + encodeEvent({ type: "done", result: DONE_BODIES.plain }, 3);
    expect(decodeAll([text]).end).toEqual({ kind: "incompatible", protocol: STREAM_PROTOCOL + 1 });
  });

  it("an unexpected end is an interruption, and says whether the turn had been recorded", () => {
    const begun = wire(TURNS.twoReads.slice(0, 5));
    expect(decodeAll([begun]).end).toEqual({ kind: "interrupted", begun: true });
    expect(decodeAll([wire([{ type: "ready", protocol: 1 }])]).end).toEqual({ kind: "interrupted", begun: false });
    expect(decodeAll([]).end).toEqual({ kind: "interrupted", begun: false });
    // A terminal event cut in half is not an answer.
    const full = wire(TURNS.plainAnswer);
    expect(decodeAll([full.slice(0, full.length - 10)]).end).toEqual({ kind: "interrupted", begun: true });
  });

  it("treats an event larger than any reply as a broken stream, not a partial answer", () => {
    const decoder = createStreamDecoder();
    decoder.push(encodeEvent({ type: "status", stage: "begun" }, 1));
    decoder.push("event: done\nid: 2\ndata: " + "x".repeat(MAX_EVENT_BYTES + 1));
    expect(decoder.push("\n\n")).toEqual([]);
    expect(decoder.end()).toEqual({ kind: "interrupted", begun: true });
  });
});

describe("protocol v1: nothing private or actionable before the end", () => {
  it("status events are codes only: a known stage and a reader kind", () => {
    expect(statusEvent("search", "orders")).toEqual({ type: "status", stage: "search", reader: "orders" });
    for (const bad of [["model", "SELECT * FROM orders"], ["search", "orders where id=1"], ["reasoning"], ["model", 3], [{ stage: "model" }]])
      expect(statusEvent(...(bad as [unknown, unknown?]))).toBeNull();
  });

  it("no fixture turn carries a terminal-only key before its terminal event", () => {
    for (const events of Object.values(TURNS)) {
      for (const event of events.filter(e => !isTerminal(e))) {
        const encoded = JSON.parse(encodeEvent(event, 1).split("\n").find(l => l.startsWith("data: "))!.slice(6));
        for (const key of TERMINAL_ONLY_KEYS) expect(encoded, `${event.type} carries ${key}`).not.toHaveProperty(key);
      }
    }
  });
});

describe("server writer", () => {
  it("opens with `ready`, writes statuses, ends with exactly one terminal event", () => {
    const out: string[] = [];
    const writer = createStreamWriter(text => out.push(text));
    writer.status("begun"); writer.status("search", "orders");
    writer.done(DONE_BODIES.plain);
    writer.error(500, ERROR_ANSWERS.unexpected.body); writer.done(DONE_BODIES.clarify); writer.status("model"); writer.heartbeat();
    expect(decodeAll([out.join("")]).events).toEqual([{ type: "ready", protocol: 1 }, { type: "status", stage: "begun" },
      { type: "status", stage: "search", reader: "orders" }, { type: "done", result: DONE_BODIES.plain }]);
    expect(writer.closed).toBe(true);
  });

  it("never throws into the turn: a disconnected client closes it quietly and later writes are dropped", () => {
    let open = true;
    const writer = createStreamWriter(() => { if (!open) throw new TypeError("Invalid state: Controller is already closed"); });
    writer.status("begun");
    open = false;
    expect(() => { writer.status("model"); writer.heartbeat(); writer.done(DONE_BODIES.prepared); writer.error(409, ERROR_ANSWERS.duplicatePending.body); }).not.toThrow();
    expect(writer.closed).toBe(true);
    expect(writer.counts.dropped).toBeGreaterThan(0);
  });

  it("never throws on input it cannot encode or does not accept", () => {
    const out: string[] = [];
    const writer = createStreamWriter(text => out.push(text));
    const circular: Record<string, unknown> = {}; circular.self = circular;
    expect(() => {
      writer.status("thinking" as never); writer.status("search", "DROP TABLE" as never);
      writer.done(circular); writer.done(DONE_BODIES.plain);
    }).not.toThrow();
    // The unencodable answer was the terminal event: the stream ends without one, so the client recovers from the history.
    expect(decodeAll([out.join("")]).end).toEqual({ kind: "interrupted", begun: false });
  });

  it("keeps today's error status and body; anything not shaped like one becomes the generic 500", () => {
    const write = (status: number, body: unknown) => { const out: string[] = []; createStreamWriter(t => out.push(t)).error(status, body as never); return decodeAll([out.join("")]).events.at(-1); };
    expect(write(409, ERROR_ANSWERS.duplicatePending.body)).toEqual({ type: "error", ...ERROR_ANSWERS.duplicatePending });
    expect(write(400, ERROR_ANSWERS.failedChange.body)).toEqual({ type: "error", ...ERROR_ANSWERS.failedChange });
    expect(write(200, { error: "x" })).toEqual({ type: "error", ...ERROR_ANSWERS.unexpected });
    expect(write(500, { message: "stack trace" })).toEqual({ type: "error", ...ERROR_ANSWERS.unexpected });
  });
});

describe("stop response", () => {
  it("reads only the three outcomes; anything else is unknown, never 'stopped'", () => {
    expect(readStopResponse({ stop: "stopping" })).toBe("stopping");
    expect(readStopResponse({ stop: "detached" })).toBe("detached");
    for (const other of [{ stop: "stopped" }, { stop: "STOPPING" }, {}, null, "stopping", { error: "x" }]) expect(readStopResponse(other)).toBe("unknown");
  });
});
