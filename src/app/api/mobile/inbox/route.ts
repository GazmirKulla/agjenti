import { InboxReadError, loadInboxPage, parseCursor } from "@/lib/conversations/inbox-read";
import { inboxFilter, loadInboxFilters } from "@/lib/conversations/inbox-filters";
import { waitingConversations } from "@/lib/knowledge/requests";
import { mobileInboxAccess, mobileInboxError, mobileInboxHeaders } from "@/lib/mobile/inbox";

export const runtime = "nodejs";

/**
 * One page of the Inbox (newest first). `?before=<next>` reads the page after it; `?q=` searches it; `?filter=` and
 * `?channel=` narrow it; `?pinned=1` reads only the conversations pinned to Home. The first page says which filters fit the business (`filters`).
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const access = await mobileInboxAccess(request, url.searchParams.get("slug") ?? "");
  if (access.status !== 200) return mobileInboxError(access.status);
  try {
    const before = parseCursor(url.searchParams.get("before"));
    const filter = inboxFilter(url.searchParams.get("filter"));
    const channel = url.searchParams.get("channel");
    const [ids, filters] = await Promise.all([
      filter === "owner" ? waitingConversations(access.businessId).then(waiting => [...waiting.keys()]) : null,
      before ? undefined : loadInboxFilters(access.db, access.businessId),
    ]);
    const page = await loadInboxPage(access.db, access.businessId, {
      before,
      ...(filter ? { filter } : {}),
      ...(ids ? { ids } : {}),
      ...(channel === "instagram" || channel === "whatsapp" ? { channel } : {}),
      ...(url.searchParams.get("pinned") === "1" ? { pinned: true } : {}),
      limit: Number(url.searchParams.get("limit")) || undefined,
      query: url.searchParams.get("q"),
    });
    return Response.json({ businessId: access.businessId, conversations: page.rows, next: page.next, ...(filters ? { filters } : {}) }, { headers: mobileInboxHeaders });
  } catch (error) {
    if (error instanceof InboxReadError || (error instanceof Error && error.message === "knowledge_requests_unavailable")) return mobileInboxError(503);
    throw error;
  }
}
