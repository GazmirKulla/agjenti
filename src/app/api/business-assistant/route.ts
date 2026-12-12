import { OperationError } from "@/lib/actions/operations/error";
import { outcomeOf } from "@/lib/actions/operations/outcome";
import { after } from "next/server";
import { deliverMobileNotifications } from "@/lib/mobile/notifications";
import { getRequestUser, permittedWrite, bearerToken } from "@/lib/auth/request";
import { requireBusinessAccess } from "@/lib/tenant/access";
import { loadDashboardProfile } from "@/lib/dashboard/profile/service";
import { transcribeAudio } from "@/lib/business-intelligence/transcription";
import { readAudioForm } from "@/lib/onboarding/audio-upload";
import { PersistenceError } from "@/lib/business-assistant/persistence";
import { AssistantError } from "@/lib/business-assistant/model";
import { BriefingError } from "@/lib/business-assistant/briefing";
import { answerAssistantRequest } from "@/lib/business-assistant/request";
import { meteredRoute } from "@/lib/ai/usage";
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
/** Owner-facing errors keep their text; anything else gets the generic one. */
function errorResponse(error: unknown) {
  const shown = error instanceof AssistantError || error instanceof OperationError || error instanceof PersistenceError;
  return json(
    {
      ...(error instanceof AssistantError && error.publication ? { publication: error.publication } : {}),
      // Phase 4b: what a failed confirmation means for the change, as a code (failed, expired, uncertain).
      ...(outcomeOf(error) ? { outcome: { status: outcomeOf(error) } } : {}),
      error: shown ? error.message : "Veprimi nuk përfundoi. Provo përsëri pas pak.",
    },
    error instanceof BriefingError || error instanceof PersistenceError ? error.status : shown ? 400 : 500,
  );
}
async function handlePOST(request: Request) {
  if (!permittedWrite(request))
    return json({ error: "Kërkesë e palejuar." }, 403);
  try {
    const slug = new URL(request.url).searchParams.get("slug") ?? "";
    const user = await getRequestUser(request);
    if (!user) return json({ error: "Hyr përsëri në llogari." }, 401);
    const membership = await requireBusinessAccess(user.id, slug);
    if (!membership)
      return json({ error: "Nuk ke qasje në këtë biznes." }, 403);
    if (bearerToken(request)) after(async () => {
      try { await deliverMobileNotifications(); } catch { /* Durable outbox remains for the scheduled retry. */ }
    });
    const profile = await loadDashboardProfile(membership.business.id);
    const access = {
      accessToken: bearerToken(request),
      userId: user.id,
      businessId: membership.business.id,
      modules: profile.enabledModules,
      catalogSource: membership.business.catalog_source,
      session: { slug, request },
    };
    if (request.headers.get("content-type")?.startsWith("multipart/form-data;")) {
      const { file } = await readAudioForm(request);
      return json({ transcript: await transcribeAudio(file) });
    }
    return json(await answerAssistantRequest({ slug, request, access }, await readJson(request)));
  } catch (error) {
    return errorResponse(error);
  }
}
export const POST = meteredRoute(handlePOST);
