import { OperationError } from "@/lib/actions/operations/error";
import { outcomeOf } from "@/lib/actions/operations/outcome";
import { after } from "next/server";
import { deliverMobileNotifications } from "@/lib/mobile/notifications";
import { getRequestUser, permittedWrite, bearerToken } from "@/lib/auth/request";
import { requireBusinessAccess } from "@/lib/tenant/access";
import { loadDashboardProfile } from "@/lib/dashboard/profile/service";
import { transcribeAudio } from "@/lib/business-intelligence/transcription";
import { readAudioForm } from "@/lib/onboarding/audio-upload";
import { PersistenceError, isUuid } from "@/lib/business-assistant/persistence";
import { AssistantError } from "@/lib/business-assistant/model";
import { BriefingError } from "@/lib/business-assistant/briefing";
import { answerAssistantRequest } from "@/lib/business-assistant/request";
import { meteredRoute } from "@/lib/ai/usage";
import { withAiWorkload } from "@/lib/tracking/ai-workload";
import { turnTiming, type TurnTiming } from "@/lib/business-assistant/turn-timing";
import { dataAdmitted, dataReaders, streamEligible, streamRollout } from "@/lib/business-assistant/stream-policy";
import { dispositionCounts, readDataSession, type ReadDataSession } from "@/lib/business-assistant/read-data";
import { dashboardLanguage } from "@/lib/dashboard/language/core";
import type { Access } from "@/lib/business-assistant/ticket";
import { answerAsStream, type StreamOutcome } from "@/lib/business-assistant/stream-response";
import type { ErrorBody } from "@/lib/business-assistant/stream-protocol";
import { recordCapabilityEvents } from "@/lib/tracking/events";
export const runtime = "nodejs";
export const maxDuration = 300;
const json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
async function readJson(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new AssistantError("Mungon kërkesa.");
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2200000) {
        await reader.cancel();
        throw new AssistantError("Kërkesa është shumë e gjatë.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new AssistantError("Kërkesa nuk është e vlefshme.");
  }
}
/** Owner-facing errors keep their text; anything else gets the generic one. The JSON answer and the stream's `error`
 * event carry exactly this status and body. */
function errorAnswer(error: unknown): { status: number; body: ErrorBody } {
  const shown = error instanceof AssistantError || error instanceof OperationError || error instanceof PersistenceError;
  return {
    body: {
      ...(error instanceof AssistantError && error.publication ? { publication: error.publication } : {}),
      // Phase 4b: what a failed confirmation means for the change, as a code (failed, expired, uncertain).
      ...(outcomeOf(error) ? { outcome: { status: outcomeOf(error)! } } : {}),
      error: shown ? error.message : "Veprimi nuk përfundoi. Provo përsëri pas pak.",
    },
    status: error instanceof BriefingError || error instanceof PersistenceError ? error.status : shown ? 400 : 500,
  };
}
function errorResponse(error: unknown) {
  const { body, status } = errorAnswer(error);
  return json(body, status);
}
const MODES = new Set(["plan", "confirm", "workflow_test"]);
/** What the request was, as codes, for its timing line. */
type Seen = { mode?: string; business?: string; request?: string; streamed?: boolean;
  /** Handler start (performance.now), the first status of a stream, and Stage 1's per-request state. */
  started?: number; firstStatusMs?: number; data?: ReadDataSession };

/** Codes and numbers only; the request id matches the panel's own request for comparison. */
function logTiming(timing: TurnTiming, seen: Seen, status: number, stream?: StreamOutcome["point"]) {
  // Server-side moments only: `enqueued` is handed to the response stream, never a claim that the browser received it.
  const skipped = seen.data && Object.keys(seen.data.skipped).length ? { skipped: seen.data.skipped } : {};
  const data = seen.data?.on && seen.data.emit ? { data: { ...seen.data.transport, collected: seen.data.collected, ...skipped } } : {};
  const first = stream && seen.firstStatusMs !== undefined ? { firstStatusMs: seen.firstStatusMs } : {};
  if (seen.mode) try {
    console.info("[assistant.timing]", JSON.stringify({ business: seen.business, request: seen.request, ...timing.summary({ mode: seen.mode, status }), ...(stream ? { stream } : {}), ...first, ...data }));
  } catch { /* Timing never affects the response. */ }
}

async function handlePOST(request: Request) {
  if (!permittedWrite(request))
    return json({ error: "Kërkesë e palejuar." }, 403);
  const timing = turnTiming();
  const seen: Seen = { started: performance.now() };
  const response = await respond(request, timing, seen);
  // Server time only, from the handler's start to its response (the client also waits for the network, Next's routing
  // and rendering). A streamed answer writes its line at its terminal event instead, so totalMs covers the whole turn.
  if (!seen.streamed) logTiming(timing, seen, response.status);
  return response;
}

async function respond(request: Request, timing: TurnTiming, seen: Seen) {
  try {
    const slug = new URL(request.url).searchParams.get("slug") ?? "";
    const user = await timing.measure("auth", () => getRequestUser(request));
    if (!user) return json({ error: "Hyr përsëri në llogari." }, 401);
    const membership = await timing.measure("auth", () => requireBusinessAccess(user.id, slug));
    if (!membership)
      return json({ error: "Nuk ke qasje në këtë biznes." }, 403);
    if (bearerToken(request)) after(async () => {
      try { await deliverMobileNotifications(); } catch { /* Durable outbox remains for the scheduled retry. */ }
    });
    seen.business = membership.business.id;
    const profile = await timing.measure("profile", () => loadDashboardProfile(membership.business.id));
    const access: Access = {
      accessToken: bearerToken(request),
      userId: user.id,
      businessId: membership.business.id,
      modules: profile.enabledModules,
      catalogSource: membership.business.catalog_source,
      session: { slug, request, timing },
    };
    if (request.headers.get("content-type")?.startsWith("multipart/form-data;")) {
      seen.mode = "audio";
      const { file } = await readAudioForm(request);
      return json({ transcript: await transcribeAudio(file) });
    }
    const body = await timing.measure("body", () => readJson(request));
    seen.mode = typeof body?.mode === "string" && MODES.has(body.mode) ? body.mode : "other";
    if (isUuid(body?.requestId)) seen.request = body.requestId;
    // Stage 1 (read-data.ts): decided here for JSON and streamed requests alike, so both store the same reply.
    const readData = readDataSession(dataAdmitted(streamRollout(process.env.ASSISTANT_STREAM_DATA), membership.admin),
      dashboardLanguage(body?.language), seen.started, dataReaders(process.env.ASSISTANT_STREAM_DATA_READERS));
    // Attached only when admitted: with the switch off the request's `access` is exactly today's.
    if (readData.on) { access.session!.data = readData; seen.data = readData; }
    // T0 (planner-stream.ts): the planner's own model request as a stream, for JSON and streamed answers alike. Internal:
    // the owner's answer and its transport are unchanged. Same values and closed default as ASSISTANT_STREAM.
    if (dataAdmitted(streamRollout(process.env.ASSISTANT_PLANNER_STREAM), membership.admin)) access.session!.plannerStream = true;
    if (streamEligible({ rollout: streamRollout(process.env.ASSISTANT_STREAM), admin: membership.admin, accept: request.headers.get("accept"),
      contentType: request.headers.get("content-type"), body })) {
      // Phase 1 (M1): statuses of the turn's real steps, then today's answer as the terminal event. Only this request's
      // `access` carries the observed timing; nothing else sees it.
      const businessId = membership.business.id;
      return await answerAsStream({
        timing,
        run: (observed, data) => {
          // Data events only on a streamed answer, only through this request's own writer (explicit carrier, R1).
          if (readData.on) readData.emit = (unit, surface) => data(unit, surface);
          return answerAssistantRequest({ slug, request, access: { ...access, session: { ...access.session!, timing: observed } } }, body);
        },
        failure: errorAnswer,
        plain: ({ status, body: answer }) => json(answer, status),
        opened: () => { seen.streamed = true; seen.firstStatusMs = Math.round(performance.now() - (seen.started ?? 0)); },
        ended: ({ status, point }) => {
          logTiming(timing, seen, status, point);
          void recordCapabilityEvents([{ businessId, capability: "assistant.stream", point, mode: "live",
            ...(point === "completed" ? {} : { reason: `status_${status}` }), ...(seen.request ? { ref: seen.request } : {}) }]);
          const reads = readData.on && (readData.collected || Object.keys(readData.skipped).length) ? readData : null;
          if (reads) {
            // Transport (built, invalid, enqueued, refused) apart from the reply's dispositions, which hold only for a reply
            // the server returned (200): a client that left still has its stored reply. Never delivery.
            const t = reads.transport, final = status === 200 ? dispositionCounts(reads.dispositions) : { bound: 0, sectioned: 0, notRetained: 0 };
            const notRetained = reads.collected - final.bound - final.sectioned;
            // Stage 2a: reads left out by an eligibility rule, only when there were any (a Stage 1 reason is unchanged).
            const skipped = Object.values(reads.skipped).reduce((n, v) => n + (v ?? 0), 0);
            void recordCapabilityEvents([{ businessId, capability: "assistant.read_data", point: "streamed", mode: "live",
              ...(t.firstEnqueuedMs !== undefined ? { durationMs: t.firstEnqueuedMs } : {}), ...(seen.request ? { ref: seen.request } : {}),
              reason: `att:${t.attempted}:inv:${t.invalid}:enq:${t.enqueued}:drop:${t.dropped}:b:${final.bound}:s:${final.sectioned}:nr:${notRetained}${skipped ? `:sk:${skipped}` : ""}:${point}`.slice(0, 80) }]);
          }
        },
      });
    }
    return json(await answerAssistantRequest({ slug, request, access }, body));
  } catch (error) {
    return errorResponse(error);
  }
}
export const POST = meteredRoute((...args: Parameters<typeof handlePOST>) => withAiWorkload("assistant.turn", () => handlePOST(...args)));
