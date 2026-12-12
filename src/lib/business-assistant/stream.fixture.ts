/**
 * Synthetic Phase 5A stream fixtures (test data only; never runtime logic). Terminal bodies have the shapes the route
 * returns today (`route.ts` `json(...)` / `errorResponse`), so a test can compare a streamed `done`/`error` with the
 * JSON answer of the same turn.
 */
import type { ErrorBody, StatusStage, StreamEvent } from "./stream-protocol";

const persistence = { conversation: { id: "00000000-0000-4000-8000-0000000000c1", revision: 3, title: "Porositë", title_generated: true, plan_revision: 0,
  pending_request: null, pending_since: null, updated_at: "2026-12-12T10:00:00.000Z" }, messages: [], before: null, plan: null };

/** Today's 200 bodies, one per kind of turn. */
export const DONE_BODIES = {
  plain: { message: "Këtë javë ke 12 porosi (sintetike).", persistence },
  clarify: { message: "Për cilën periudhë?", clarifying: true, choices: ["Këtë javë", "Këtë muaj"], persistence },
  composed: { message: "Përmbledhja e porosive (sintetike).", blocks: [{ type: "surface", id: "s1" }], persistence },
  // A prepared change: its ticket, form and calculations must never appear before `done`.
  prepared: { message: "Kontrollo propozimin.", token: "sealed.ticket.synthetic", preview: { title: "Ndryshim çmimi", fields: [] },
    form: { id: "f1", fields: [] }, calculations: [{ id: "c1", signature: "sig" }], persistence },
  recovered: { message: "Kjo kërkesë është trajtuar. U rikthye historia, pa përsëritur veprimin.", saved: false, recovered: true, persistence },
} as const;

/** Today's error answers: status and body as `errorResponse` builds them. */
export const ERROR_ANSWERS: Record<string, { status: number; body: ErrorBody }> = {
  duplicatePending: { status: 409, body: { error: "Kërkesa është ruajtur, por përgjigjja ende nuk është konfirmuar. Mos e dërgo sërish si veprim të ri." } },
  refusal: { status: 400, body: { error: "Kërkesa nuk u analizua. Provo përsëri ose jep më shumë hollësi." } },
  unexpected: { status: 500, body: { error: "Veprimi nuk përfundoi. Provo përsëri pas pak." } },
  failedChange: { status: 400, body: { error: "Ndryshimi nuk u zbatua: asgjë nuk ndryshoi.", outcome: { status: "failed" } } },
};

const status = (stage: StatusStage, reader?: string): StreamEvent => ({ type: "status", stage, ...(reader ? { reader } : {}) });
const ready: StreamEvent = { type: "ready", protocol: 1 };

/** Event logs as the server would write them for real turns. */
export const TURNS: Record<string, StreamEvent[]> = {
  plainAnswer: [ready, status("begun"), status("context"), status("model"), status("proposal"), { type: "done", result: DONE_BODIES.plain }],
  twoReads: [ready, status("begun"), status("relation"), status("context"), status("model"), status("proposal"), status("search", "orders"),
    status("model"), status("proposal"), status("search", "customers"), status("model"), status("proposal"), { type: "done", result: DONE_BODIES.composed }],
  preparedChange: [ready, status("begun"), status("context"), status("model"), status("proposal"), { type: "done", result: DONE_BODIES.prepared }],
  refused: [ready, status("begun"), status("context"), status("model"), { type: "error", ...ERROR_ANSWERS.refusal }],
  duplicate: [ready, { type: "error", ...ERROR_ANSWERS.duplicatePending }],
};

/**
 * Keys that may appear only inside a terminal event: action controls, sealed tokens and anything the model or a reader
 * produced. A status or ready event carrying one of them is a leak.
 */
export const TERMINAL_ONLY_KEYS = ["message", "token", "form", "calculations", "preview", "choices", "blocks", "actionPlan", "workflow",
  "persistence", "args", "query", "prompt", "instructions", "reasoning", "input", "output", "text", "result", "body", "error"];
