import { getRequestUser, permittedWrite } from "@/lib/auth/request";
import { requireBusinessAccess } from "@/lib/tenant/access";
import { inspectAttachment, readAttachmentForm, sealAttachment } from "@/lib/business-assistant/materials";
import { UploadError } from "@/lib/agents/test-chat/attachments";
import { meteredRoute } from "@/lib/ai/usage";
export const runtime = "nodejs";
export const maxDuration = 60;
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
async function handlePOST(request: Request) {
  if (!permittedWrite(request)) return json({ error: "Kërkesë e palejuar." }, 403);
  const user = await getRequestUser(request);
  if (!user) return json({ error: "Hyr përsëri në llogari." }, 401);
  const access = await requireBusinessAccess(user.id, new URL(request.url).searchParams.get("slug") ?? "");
  if (!access) return json({ error: "Nuk ke qasje në këtë biznes." }, 403);
  try {
    const content = await inspectAttachment(await readAttachmentForm(request));
    return json({ attachment: sealAttachment(content, user.id, access.business.id) });
  } catch (error) {
    // Only errors written for the owner are shown; anything else gets the generic text.
    return json({ error: error instanceof UploadError ? error.message : "Përpunimi nuk përfundoi. Provo përsëri." }, 400);
  }
}
export const POST = meteredRoute(handlePOST);
