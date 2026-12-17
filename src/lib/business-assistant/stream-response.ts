import { createStreamWriter, HEARTBEAT_MS, STREAM_HEADERS, type ErrorBody, type StreamWriter } from "./stream-protocol";
import { observedTiming } from "./stream-status";
import type { TurnTiming } from "./turn-timing";

/** Today's answer of the route, as status and body (the JSON path sends exactly this). */
export type PlainAnswer = { status: number; body: unknown };
/** How a streamed answer ended, as codes: `disconnected` when the terminal event could not be delivered. */
export type StreamOutcome = { status: number; point: "completed" | "failed" | "disconnected" };

/**
 * Answers one eligible Assistant turn (Phase 1, M1). The turn starts here, synchronously, inside the route's request
 * scope (`meteredRoute`), and runs to its end whatever happens to the connection; the connection never stops it.
 *
 * The response is decided by the turn itself:
 * - until the request is durably recorded (`begun`, D1) nothing is sent: a turn that ends before that (allowance,
 *   attachments, a refused begin) answers with today's JSON, status and body;
 * - from `begun` on, the answer is a stream: `ready`, statuses, then exactly one terminal event, `done` with today's
 *   body or `error` with today's status and body.
 *
 * Exactly once, whatever the order of events: one terminal event, one `ended` call (the timing line and tracking), the
 * heartbeat cleared, the status decorator closed. A client that goes away only stops the writing.
 */
export function answerAsStream(options: {
  timing: TurnTiming;
  /** `data`: sends one data event (amendment 2). True only when it was enqueued on the response stream; false before
   * `begun` (no stream yet), after the terminal event, or when the writer refused it. Never a claim of delivery. */
  run: (timing: TurnTiming, data: (unit: string, surface: unknown) => boolean) => Promise<unknown>;
  failure: (error: unknown) => { status: number; body: ErrorBody };
  plain: (answer: PlainAnswer) => Response;
  /** The answer became a stream (called once, before the Response is returned). */
  opened?: () => void;
  ended: (outcome: StreamOutcome) => void;
  heartbeatMs?: number;
}): Promise<Response> {
  const { timing, run, failure, plain, opened, ended, heartbeatMs = HEARTBEAT_MS } = options;
  return new Promise<Response>(resolve => {
    let writer: StreamWriter | null = null;
    let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let gone = false, settled = false;
    const stopHeartbeat = () => { if (heartbeat !== undefined) clearInterval(heartbeat); heartbeat = undefined; };

    const open = () => {
      if (writer || settled) return;
      const encoder = new TextEncoder();
      // `start` runs synchronously in the constructor, so the controller exists before the first write.
      const body = new ReadableStream<Uint8Array>({
        start: c => { controller = c; },
        cancel: () => { gone = true; stopHeartbeat(); },
      });
      writer = createStreamWriter(text => {
        if (gone || !controller) throw new Error("stream_closed");
        controller.enqueue(encoder.encode(text));
      });
      heartbeat = setInterval(() => writer?.heartbeat(), heartbeatMs);
      try { opened?.(); } catch { /* Bookkeeping never affects the answer. */ }
      resolve(new Response(body, { status: 200, headers: STREAM_HEADERS }));
    };

    const observed = observedTiming(timing, stage => {
      if (stage === "begun") open();
      writer?.status(stage);
    });

    const settle = (answer: { ok: true; result: unknown } | { ok: false; error: unknown }) => {
      if (settled) return;
      settled = true;
      observed.close();
      stopHeartbeat();
      let end: PlainAnswer & { body: unknown };
      try { end = answer.ok ? { status: 200, body: answer.result } : failure(answer.error); }
      catch { end = { status: 500, body: { error: "Veprimi nuk përfundoi. Provo përsëri pas pak." } }; }
      if (!writer) { resolve(plain(end)); return; }
      const dropped = writer.counts.dropped;
      if (answer.ok) writer.done(end.body);
      else writer.error(end.status, end.body as ErrorBody);
      const delivered = !gone && writer.counts.dropped === dropped;
      try { controller?.close(); } catch { /* Already closed or cancelled by the client. */ }
      try { ended({ status: end.status, point: !delivered ? "disconnected" : answer.ok ? "completed" : "failed" }); }
      catch { /* Measurement never affects the answer. */ }
    };

    let turn: Promise<unknown>;
    const data = (unit: string, surface: unknown) => !settled && !!writer && writer.data(unit, surface);
    try { turn = run(observed, data); } catch (error) { turn = Promise.reject(error); }
    turn.then(result => settle({ ok: true, result }), error => settle({ ok: false, error }));
  });
}
