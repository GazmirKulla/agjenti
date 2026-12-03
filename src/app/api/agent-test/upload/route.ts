import { resolveMaterials } from "@/lib/business-assistant/materials";
import { getSessionUser, requireBusinessAccess } from "@/lib/tenant/access";
import { inspectAttachment, readAttachmentForm, sealAttachment, UploadError } from "@/lib/agents/test-chat/attachments";
import { AssistantError } from "@/lib/business-assistant/assistant-error";
import { readAudioForm } from "@/lib/onboarding/audio-upload";
import { transcribeAudio } from "@/lib/business-intelligence/transcription";
import { meteredRoute } from "@/lib/ai/usage";
import { requestOrigin } from "@/lib/http/request-origin";
export const runtime = "nodejs";
export const maxDuration = 60;
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
async function handlePOST(request: Request) {
  if (request.headers.get("origin") !== requestOrigin(request)) return json({ error: "Kërkesë e palejuar." }, 403);
  const user = await getSessionUser();
  if (!user) return json({ error: "Hyr përsëri në llogari." }, 401);
  const url = new URL(request.url);
  const access = await requireBusinessAccess(user.id, url.searchParams.get("slug") ?? "");
  if (!access) return json({ error: "Nuk ke qasje në këtë biznes." }, 403);
  try {
    if (url.searchParams.get("mode") === "link") {
      const link = url.searchParams.get("url") ?? "";
      const [material] = await resolveMaterials([], [link], user.id, access.business.id);
      return json({ attachment: sealAttachment({ name: material.name, kind: "document", text: `Burimi: ${material.url}\n${material.text}`.slice(0,16000) }, user.id, access.business.id) });
    }
    if (url.searchParams.get("mode") === "audio") {
      const { file } = await readAudioForm(request);
      const transcript = await transcribeAudio(file);
      if (transcript.length > 2000) return json({ error: "Audioja kalon kufirin prej 2,000 karakteresh. Regjistro një mesazh më të shkurtër." }, 400);
      return json({ transcript });
    }
    if (!process.env.TOKEN_ENCRYPTION_KEY?.trim()) return json({ error: "Konfiguro çelësin e sesioneve të provës." }, 503);
    const content = await inspectAttachment(await readAttachmentForm(request));
    return json({ attachment: sealAttachment(content, user.id, access.business.id) });
  } catch (error) {
    // Provider errors may contain request details; never expose those to the browser.
    // Only errors written for the owner are shown (an upload's or a link's refusal); anything else gets the generic text.
    const shown = error instanceof UploadError || error instanceof AssistantError;
    return json({ error: shown ? error.message : "Përpunimi nuk përfundoi. Provo përsëri." }, 400);
  }
}
export const POST = meteredRoute(handlePOST);
