import { isUuid } from "./persistence";
import { STREAM_MEDIA_TYPE } from "./stream-protocol";
import { isReadDataReader, READ_DATA_READERS, STAGE1_READERS, type ReadDataReader } from "./read-data";

/**
 * Which Assistant requests may be answered as a stream (Phase 5A). The route decides on the server; the panel always
 * accepts either answer, so turning streaming off is only a server setting.
 *
 * ASSISTANT_STREAM (no migration, read at each request):
 * - unset, "off" or any value not listed below: nobody gets a stream (fails closed).
 * - "admins": only platform administrators (platform_admins, as `requireBusinessAccess` already reports it) in any business
 *   they open; every owner keeps today's JSON.
 * - "on": every owner.
 * Setting the variable never widens itself: "admins" stays limited to administrators until it is set to "on".
 */
export type StreamRollout = "off" | "admins" | "on";
export function streamRollout(value: string | undefined): StreamRollout {
  const setting = value?.trim();
  return setting === "on" || setting === "admins" ? setting : "off";
}

export type StreamCandidate = {
  rollout: StreamRollout;
  /** From the server's own membership check, never from the request. */
  admin: boolean;
  accept: string | null;
  contentType: string | null;
  /** The parsed request body (untrusted). */
  body: unknown;
};

/**
 * A stream only for a durable question: `mode: "plan"` with a conversation, a request id and a revision, so a broken
 * connection can always be recovered from the history and a resend with the same request id is never run twice.
 * Never for confirmations (`confirm`), workflow tests (`workflow_test`), Stop (`stop`), audio (multipart) or a request
 * without a conversation (no idempotency): those keep today's JSON exactly.
 */
export function streamEligible({ rollout, admin, accept, contentType, body }: StreamCandidate): boolean {
  if (rollout === "off" || (rollout === "admins" && !admin)) return false;
  if (!accept?.split(",").some(part => part.split(";")[0].trim().toLowerCase() === STREAM_MEDIA_TYPE)) return false;
  if (contentType?.toLowerCase().startsWith("multipart/form-data")) return false;
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const request = body as { mode?: unknown; conversationId?: unknown; requestId?: unknown; revision?: unknown };
  // The same check persistedTurn applies before it begins a turn.
  return request.mode === "plan" && isUuid(request.conversationId) && isUuid(request.requestId)
    && Number.isInteger(request.revision) && Number(request.revision) >= 0;
}

/**
 * Progressive Verified Data, Stage 1 (read-data.ts): ASSISTANT_STREAM_DATA, read at each request, with the same values
 * and the same closed default as ASSISTANT_STREAM. It decides the supplementary section of a stored answer for JSON and
 * streamed requests alike, and the data events of a streamed one. Independent of ASSISTANT_STREAM.
 */
export function dataAdmitted(rollout: StreamRollout, admin: boolean): boolean {
  return rollout === "on" || (rollout === "admins" && admin);
}

/**
 * Progressive Tool Results, Stage 2a (amendment 3 §15): ASSISTANT_STREAM_DATA_READERS, read at each request, names the
 * readers whose data a request admitted by ASSISTANT_STREAM_DATA may send early and keep in its section. A comma list of
 * reader kinds, e.g. "analytics,follow_up,order_detail".
 * - Analytics (Stage 1) is always included: this setting only adds readers, so no value of it can turn Stage 1 off or
 *   change it (that is ASSISTANT_STREAM_DATA's job).
 * - A kind this code cannot send (any other reader, discovery included, or a misspelling) is ignored; unset, empty or
 *   nothing recognised is exactly Stage 1. Fails closed: a wrong value never widens what is sent.
 * - Rolling one reader back is removing it from the list (read at the next request; no deploy).
 */
export function dataReaders(value: string | undefined): readonly ReadDataReader[] {
  const listed = new Set((value ?? "").split(",").map(part => part.trim()).filter(isReadDataReader));
  return READ_DATA_READERS.filter(kind => STAGE1_READERS.includes(kind) || listed.has(kind));
}
