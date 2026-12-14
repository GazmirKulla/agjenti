import { z } from "zod";
import { getRequestUser, permittedWrite } from "@/lib/auth/request";
import { mayUseLiveAssistant } from "@/lib/live-assistant/access";
import { rooms, tokenSchema } from "@/lib/live-assistant/shared";
import { reply } from "@/lib/live-assistant/shared-http";
import { recordSystem } from "@/lib/tracking/system-events";

const bodySchema = z.object({ token: tokenSchema, hostKey: tokenSchema });

/** The main device opens its session to the one link it made. */
export async function POST(request: Request) {
  if (!permittedWrite(request)) return reply("forbidden");
  const user = await getRequestUser(request);
  if (!user) return reply("unauthorized");
  if (!(await mayUseLiveAssistant(user.id))) return reply("forbidden");
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return reply("invalid");
  const result = rooms.open(body.data.token, body.data.hostKey, user.id);
  await recordSystem("system.live_assistant", result === "ok" ? "shared" : "share_failed", { reason: result === "ok" ? undefined : `share:${result}` });
  return reply(result);
}
