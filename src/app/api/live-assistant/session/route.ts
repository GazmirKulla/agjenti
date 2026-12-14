import { createHash } from "node:crypto";
import { openRealtimeCall } from "@/lib/ai/realtime-call";
import { getRequestUser, permittedWrite } from "@/lib/auth/request";
import { mayUseLiveAssistant } from "@/lib/live-assistant/access";
import { limitLiveCalls } from "@/lib/live-assistant/rate-limit";
import { LIVE_SESSION } from "@/lib/live-assistant/session";
import { recordSystem } from "@/lib/tracking/system-events";

const MAX_OFFER_BYTES = 64 * 1024;
const refuse = (status: number, code: string, headers?: HeadersInit) => Response.json({ code }, { status, headers: { "Cache-Control": "no-store", ...headers } });

/** Opens a live call: the browser's SDP offer in, OpenAI's SDP answer out. Nothing said in the call passes through here. */
export async function POST(request: Request) {
  if (!permittedWrite(request)) return refuse(403, "origin");
  const user = await getRequestUser(request);
  if (!user) return refuse(401, "unauthorized");
  if (!(await mayUseLiveAssistant(user.id))) return refuse(403, "forbidden");

  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/sdp") return refuse(415, "content_type");
  if (Number(request.headers.get("content-length") ?? 0) > MAX_OFFER_BYTES) return refuse(413, "too_large");
  const offer = await request.text();
  if (offer.length > MAX_OFFER_BYTES) return refuse(413, "too_large");
  if (!offer.startsWith("v=0") || !offer.includes("m=audio")) return refuse(400, "invalid_offer");

  const wait = limitLiveCalls(user.id);
  if (wait !== null) return refuse(429, "rate_limited", { "Retry-After": String(wait) });

  const started = Date.now();
  const call = await openRealtimeCall({
    offer, session: LIVE_SESSION, timeoutMs: 12_000,
    safetyIdentifier: createHash("sha256").update(`live-assistant:${user.id}`).digest("hex"),
  });
  await recordSystem("system.live_assistant", call.ok ? "connected" : "failed", { reason: call.ok ? undefined : `open:${call.reason}`, durationMs: Date.now() - started });
  if (!call.ok) return call.reason === "unconfigured" ? refuse(501, "unconfigured") : refuse(502, call.reason);
  return new Response(call.sdp, { status: 201, headers: { "Content-Type": "application/sdp", "Cache-Control": "no-store" } });
}
