/**
 * Phase 5A client tests that depend on M1/M2, written down before the code exists. Owner: Claude Desktop.
 * Each `todo` becomes a real test in its milestone; the decoder itself is already tested in stream-protocol.test.ts.
 * Contract: docs/research/progressive-streaming-m0-contract.md §5.
 */
import { describe, it } from "vitest";

describe("M1 · consuming the answer", () => {
  it.todo("C-1 a JSON response (switch off, not eligible, any error before the turn) is handled exactly as request() does today");
  it.todo("C-2 a text/event-stream response is read with createStreamDecoder; done.result goes through today's result handling (archive.accept, liveActions, setResult)");
  it.todo("C-3 error terminal: same message, publication and outcome handling as a non-ok JSON response today");
  it.todo("C-4 the status line shows only the latest status code's label; no text from the server is shown before done");
  it.todo("C-5 a client without response.body streaming never sends Accept: text/event-stream (feature check, not user agent)");
});

describe("M1 · interruptions and recovery (never an automatic resend)", () => {
  it.todo("C-6 interrupted with begun=true: shows 'the answer will appear in the history', re-reads the conversation, keeps sendAttempt (same requestId)");
  it.todo("C-7 interrupted with begun=false: shows the request may not have been received, keeps the text and sendAttempt; a manual resend reuses the requestId");
  it.todo("C-8 incompatible protocol: stops reading, re-reads the history, never interprets the newer events");
  it.todo("C-9 a fetch that fails before any response is handled as today (no second POST, sendAttempt kept)");
  it.todo("C-10 unmounting the panel aborts the connection only; the server is not told to stop (disconnect is never Stop)");
});

describe("M2 · Stop", () => {
  it.todo("C-11 Stop sends { mode: 'stop', requestId } and keeps reading the stream until its terminal event or a bounded wait");
  it.todo("C-12 `stopping` then error read_failed: 'stopped, nothing changed, you can ask again' with the existing retry");
  it.todo("C-13 `stopping` then done: the answer is shown; the message never claims it stopped");
  it.todo("C-14 `detached`: 'it may already be changing something; the result will appear in the history'");
  it.todo("C-15 `unknown` or a failed stop request: 'stop not confirmed', then the stream or the history decides");
});
