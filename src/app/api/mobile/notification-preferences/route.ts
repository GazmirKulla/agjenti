import { bearerToken, getRequestUser, permittedWrite } from "@/lib/auth/request";
import { requireBusinessAccess } from "@/lib/tenant/access";
import { createServiceSupabase } from "@/lib/supabase/service";
import { isNotificationTopic, notificationTopics } from "@/lib/mobile/notification-topics";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers });

type Member = { error: Response } | { userId: string; businessId: string };
async function member(request: Request, slug: unknown): Promise<Member> {
  if (!bearerToken(request)) return { error: json({ error: "Hyr përsëri në llogari." }, 401) };
  const user = await getRequestUser(request);
  if (!user) return { error: json({ error: "Hyr përsëri në llogari." }, 401) };
  if (typeof slug !== "string" || !slug || slug.length > 200) return { error: json({ error: "Kërkesë e pavlefshme." }, 400) };
  const access = await requireBusinessAccess(user.id, slug);
  if (!access) return { error: json({ error: "Nuk ke qasje në këtë biznes." }, 403) };
  return { userId: user.id, businessId: access.business.id as string };
}

async function read(userId: string, businessId: string) {
  const { data, error } = await createServiceSupabase().from("mobile_notification_preferences").select("topic,enabled")
    .eq("user_id", userId).eq("business_id", businessId);
  if (error) throw error;
  const off = new Set((data ?? []).filter((row) => row.enabled === false).map((row) => row.topic));
  // No row means on.
  return Object.fromEntries(notificationTopics.map((topic) => [topic, !off.has(topic)]));
}

/** This member's switches for one business (?slug=), every topic, on unless switched off. */
export async function GET(request: Request) {
  const who = await member(request, new URL(request.url).searchParams.get("slug"));
  if ("error" in who) return who.error;
  try {
    return json({ topics: await read(who.userId, who.businessId) });
  } catch {
    return json({ error: "Cilësimet e njoftimeve nuk u lexuan." }, 503);
  }
}

/** One switch: { slug, topic, enabled }. Answers with every switch as saved. */
export async function POST(request: Request) {
  if (!permittedWrite(request)) return json({ error: "Kërkesë e palejuar." }, 403);
  const body = (await request.json().catch(() => null)) as { slug?: unknown; topic?: unknown; enabled?: unknown } | null;
  const who = await member(request, body?.slug);
  if ("error" in who) return who.error;
  if (!isNotificationTopic(body?.topic) || typeof body?.enabled !== "boolean") return json({ error: "Kërkesë e pavlefshme." }, 400);
  try {
    const { error } = await createServiceSupabase().from("mobile_notification_preferences").upsert({
      user_id: who.userId, business_id: who.businessId, topic: body.topic, enabled: body.enabled, updated_at: new Date().toISOString(),
    });
    if (error) throw error;
    return json({ topics: await read(who.userId, who.businessId) });
  } catch {
    return json({ error: "Ndryshimi nuk u ruajt. Provo përsëri." }, 503);
  }
}
