import { getRequestUser, permittedWrite } from "@/lib/auth/request";
import { mayUseLiveAssistant } from "@/lib/live-assistant/access";
import { limitSpeakerRequests } from "@/lib/live-assistant/rate-limit";
import { identifySpeakers, transcriptSchema } from "@/lib/live-assistant/speakers";
import { recordSystem } from "@/lib/tracking/system-events";

const reply = (status: number, body: object, headers?: HeadersInit) => Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

/** Who asks and who answers in the transcript the page holds. The text is read, answered and forgotten. */
export async function POST(request: Request) {
  if (!permittedWrite(request)) return reply(403, { code: "origin" });
  const user = await getRequestUser(request);
  if (!user) return reply(401, { code: "unauthorized" });
  if (!(await mayUseLiveAssistant(user.id))) return reply(403, { code: "forbidden" });

  const input = transcriptSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return reply(400, { code: "invalid" });
  const wait = limitSpeakerRequests(user.id);
  if (wait !== null) return reply(429, { code: "rate_limited" }, { "Retry-After": String(wait) });

  const result = await identifySpeakers(input.data.utterances);
  if (!result.ok) {
    await recordSystem("system.live_assistant", "speakers_failed", { reason: `speakers:${result.reason}` });
    return reply(502, { code: result.reason });
  }
  return reply(200, { speakers: result.speakers });
}
