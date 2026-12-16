/**
 * Phase 5A server tests that depend on M1 (stream) and M2 (Stop), written down before either exists. Owner: Claude CLI.
 * Each `todo` becomes a real test in the milestone named in its title; none may be deleted or weakened, only made real.
 * Contract: docs/research/progressive-streaming-m0-contract.md. Fixtures: src/lib/business-assistant/stream.fixture.ts.
 */
import { describe, it } from "vitest";

describe("M1 · legacy JSON stays byte-identical", () => {
  it.todo("T-JSON-1 with ASSISTANT_STREAM on and no Accept header: status and body equal today's for answered, clarify, error, 409 and recovered turns");
  it.todo("T-JSON-2 confirm, workflow_test, stop and multipart audio with Accept: text/event-stream answer JSON through today's code path");
  it.todo("T-JSON-3 a request without conversationId/requestId/revision never streams (planWithoutConversation keeps JSON)");
  it.todo("T-JSON-4 ASSISTANT_STREAM=admins: an owner who is not a platform admin gets JSON; an admin gets the stream");
  it.todo("T-JSON-5 errors raised before the turn begins (origin, session, membership, size, allowance) answer JSON with today's status, never a stream");
});

describe("M1 · stream", () => {
  it.todo("T-SSE-1 a streamed turn writes ready, statuses, then done whose result deep-equals the JSON body of the same fixture");
  it.todo("T-SSE-2 an error at each stage (context, chart, relation, prior_plan, model, search, proposal, storage) ends with error carrying today's status and body");
  it.todo("T-SSE-3 over every fixture turn, no event before the terminal one carries a TERMINAL_ONLY_KEYS key (tokens, forms, calculations, previews, choices, reader args, prompts)");
  it.todo("T-SSE-4 the client disconnects mid-turn: the turn finishes, finish is stored, nothing throws, the outcome is in the history (disconnect is never Stop)");
  it.todo("T-SSE-5 a progress sink that throws on every call: the turn's result and stored reply equal those of a turn without a sink");
  // D1 (approved 2026-12-16): `begun` comes from the end of a successful measure("begin"); it means only that the request
  // is durably recorded, never that a model execution started. Pinned on today's code by streaming-durability.baseline.test.ts.
  it.todo("T-SSE-6 `begun` is emitted only after the request has been durably recorded (measure(\"begin\") ended without throwing), at most once, never for a failed begin; a duplicate in progress then ends with today's 409 and a stored one with today's recovered body, with no second planner call and no second charge");
  it.todo("T-SSE-7 a duplicate request id on the stream ends with today's 409/recovered answer as its terminal event, without running the planner");
  it.todo("T-SSE-8 heartbeats are written every HEARTBEAT_MS while the turn runs and stop after the terminal event");
  it.todo("T-ALS-1 a streamed turn records record_ai_usage for its business: the work starts inside meteredRoute, not in the stream's pull()");
  it.todo("T-ALS-2 after() callbacks scheduled during a streamed turn (usage recording, mobile notifications, knowledge.answer_request transport) run as in the JSON path");
  it.todo("T-CHAR-1 plan-request.characterization snapshot unchanged with a sink and no signal");
});

describe("M2 · Stop", () => {
  it.todo("T-STOP-1 Stop before markPossibleEffect: answer `stopping`; the planner request received an aborted signal; turn stored read_failed with reason `stopped`; no message charged");
  it.todo("T-STOP-2 Stop after markPossibleEffect: answer `detached`; the signal is never aborted; the turn completes and is stored");
  it.todo("T-STOP-3 the race: Stop between askModel resolving and handleProposal: either the checkpoint throws before markPossibleEffect, or Stop sees effect=true; never both, never neither");
  it.todo("T-STOP-4 Stop for a confirm, onboarding answer or booking selection: `detached` (their turns are not bound to a stop gate)");
  it.todo("T-STOP-5 Stop with another user's or another business's request id: `unknown`, the same answer as for an id never seen");
  it.todo("T-STOP-6 Stop after the turn finished, before it registered, or on another instance: `unknown`; the registry is empty after every turn (finally)");
  it.todo("T-STOP-7 `stopping` followed by a turn that was past its last checkpoint ends with done: the client shows the answer, never 'stopped'");
  it.todo("T-ISO-1 two concurrent turns of two businesses: stopping one never aborts the other's signal; each records its own usage");
  it.todo("T-ISO-2 a concurrent customer turn (processConversationMessage, mocked model) during an Assistant Stop receives no signal and its result is unchanged");
  it.todo("T-ISO-3 confirming knowledge.answer_request then running the after() callbacks: continueTransport sees no Assistant signal or sink");
  it.todo("T-METER-1 the aborted planner request takes the no_response path: no record, no throw from metering; planning.usage counts only completed calls");
});
