import { getDashboardTranslator } from "@/lib/dashboard/language/server";
import { InboxRefresh } from "./inbox-refresh";
import Link from "next/link";
import { notFound } from "next/navigation";
import { loadInboxPage, loadThreadConversation, loadThreadPage, type InboxRow, type ThreadConversation } from "@/lib/conversations/inbox-read";
import { loadInboxVersion } from "@/lib/conversations/inbox-version";
import { createServiceSupabase } from "@/lib/supabase/service";
import { ThreadClient } from "@/app/b/[slug]/inbox/[conversationId]/thread-client";
import { getSessionUser } from "@/lib/tenant/access";
import { ConversationPanel } from "./conversation-panel";
import { loadConversationContext } from "@/lib/conversations/context";
import { InboxList } from "./inbox-list";
import type { LeadFilter } from "@/lib/leads/model";
import { EmptyState, PageHeading } from "./ui";
import { waitingConversations, waitingInConversation } from "@/lib/knowledge/requests";
import { KnowledgeWait } from "@/components/learn/knowledge-wait";

export async function InboxWorkspace({
  businessId,
  slug,
  conversationId,
  view,
  lead = null,
}: {
  businessId: string;
  slug: string;
  conversationId?: string;
  view?: "customer";
  /** Bisedat filtered by lead (the old Leads page opens here). */
  lead?: LeadFilter | null;
}) {
  const t = await getDashboardTranslator();
  const user = await getSessionUser();
  if (!user) notFound();
  const db = createServiceSupabase();
  const selected = conversationId;
  const settle = <T,>(promise: Promise<T>) =>
    promise.then((data) => ({ data, error: null }), (error: unknown) => ({ data: null, error }));
  // Everything this page reads, in parallel: opening a conversation waits for the slowest read, not their sum.
  const [instagram, whatsapp, rowsResult, conversationResult, messageResult, contextResult, logResult, versionResult, escalationResult, waitingList, waitingHere] = await Promise.all([
    db.from("instagram_connections").select("status,expires_at").eq("business_id", businessId).neq("status", "disconnected").maybeSingle(),
    db.from("whatsapp_connections").select("status").eq("business_id", businessId).maybeSingle(),
    settle(loadInboxPage(db, businessId, { lead })),
    selected ? settle(loadThreadConversation(db, businessId, selected)) : Promise.resolve({ data: null, error: null }),
    selected ? settle(loadThreadPage(db, businessId, selected)) : Promise.resolve({ data: null, error: null }),
    selected ? settle(loadConversationContext(db, businessId, selected)) : Promise.resolve({ data: null, error: null }),
    selected
      ? db.from("integration_logs").select("id,target,status,error,created_at").eq("business_id", businessId)
          .order("created_at", { ascending: false }).limit(8)
      : Promise.resolve({ data: null, error: null }),
    // Fingerprint of what this render shows: the client refreshes only when it changes.
    settle(loadInboxVersion(db, businessId, selected ?? null)),
    // Where the agent understood that this customer needs a person: the message it came from, this conversation only.
    selected
      ? db.from("capability_events").select("point,reason,ref,created_at").eq("business_id", businessId).eq("conversation_id", selected)
          .eq("capability", "customer.escalation").eq("mode", "live").like("ref", "message:%").order("created_at", { ascending: false }).limit(20)
      : Promise.resolve({ data: null, error: null }),
    // Customers who wait for the owner's answer to a question the Agent did not know; unreadable shows none.
    waitingConversations(businessId).catch(() => new Map<string, string | null>()),
    selected ? waitingInConversation(businessId, selected).catch(() => []) : Promise.resolve([]),
  ]);
  const waiting = [...waitingList.keys()];
  const waits = waitingHere.map(wait => ({ id: wait.id, question: wait.question, deadline: wait.chat.deadline }));
  const escalations = (escalationResult.error ? [] : escalationResult.data ?? []).flatMap((row) => {
    const messageId = String(row.ref).slice("message:".length);
    return /^[0-9a-f-]{36}$/i.test(messageId) ? [{ messageId, reason: String(row.reason ?? ""), handedOff: row.point === "handed_off" }] : [];
  });
  const version = versionResult.data;
  const channels = (["instagram", "whatsapp"] as const).map(channel => {
    const result = channel === "instagram" ? instagram : whatsapp;
    const expired = channel === "instagram" && instagram.data?.expires_at && Date.parse(instagram.data.expires_at) <= Date.now();
    return {
      channel,
      connected: !result.error && result.data?.status === "connected" && !expired,
      status: result.error ? t("Statusi nuk u ngarkua") : expired ? t("Kërkon rilidhje") : result.data?.status === "connected" ? t("I lidhur") : t("I palidhur"),
    };
  });
  if (rowsResult.error || !rowsResult.data) throw new Error(t("Nuk u ngarkuan bisedat."));
  const inboxRows: InboxRow[] = rowsResult.data.rows;
  const nextRows = rowsResult.data.next;
  const heading = (
    <PageHeading
      title="Bisedat"
      description={t("Menaxho bisedat nga Instagram dhe WhatsApp dhe ndiq porositë e klientëve.")}
    />
  );
  if (!selected)
    return (
      <>
        {heading}
        <InboxRefresh title="Bisedat" businessId={businessId} version={version} />
        <div className="inbox-workspace inbox-list-home">
          <InboxList rows={inboxRows} next={nextRows} slug={slug} channels={channels} lead={lead} waiting={waiting} />
          <section className="panel chat-panel">
            <EmptyState
              title={t(inboxRows.length ? "Zgjidh një bisedë" : "Inbox-i yt është gati")}
              description={t(inboxRows.length
                ? "Zgjidh një bisedë nga lista për të parë mesazhet."
                : "Lidh Instagram-in ose WhatsApp-in për të marrë mesazhet e para të klientëve.")}
            />
            {!inboxRows.length && (
              <Link className="soft-link mx-auto mb-6 w-fit" href={`/b/${slug}/integrations`}>
                {t("Menaxho integrimet →")}
              </Link>
            )}
          </section>
          <aside className="inbox-customer">
            <section className="panel section-pad">
              <h2 className="text-base mb-5">{t("Informacioni i klientit")}</h2>
              <p className="muted-copy">{t("Zgjidh një bisedë për të parë detajet e klientit.")}</p>
            </section>
          </aside>
        </div>
      </>
    );
  if (conversationResult.error) throw new Error(t("Nuk u ngarkua biseda."));
  const conversation: ThreadConversation | null = conversationResult.data;
  if (!conversation) notFound();

  if (messageResult.error || logResult.error)
    throw new Error(t("Nuk u ngarkuan detajet e bisedës."));

  const { name } = conversation;

  return (
    <>
      {heading}
        <InboxRefresh title={name} businessId={businessId} conversationId={selected} version={version} />
      <div
        className={`inbox-workspace ${conversationId ? "has-selection" : "inbox-list-home"} ${view === "customer" ? "is-mobile-customer" : ""}`}
      >
        <InboxList
          lead={lead}
          next={nextRows}
          channels={channels}
          slug={slug}
          selected={selected}
          rows={inboxRows}
          waiting={waiting}
        />
        <ThreadClient
          key={`${user.id}:${selected}`}
          userId={user.id}
          businessId={businessId}
          conversationId={selected}
          slug={slug}
          status={conversation.status}
          channel={conversation.channel}
          lastInboundAt={conversation.last_inbound_at}
          customerName={name}
          customerAvatarUrl={conversation.avatarUrl}
          messages={messageResult.data?.messages ?? []}
          older={messageResult.data?.older ?? null}
          pendingOrder={Boolean(contextResult.data?.pendingOrder)}
          pendingOrderPhotos={Boolean(contextResult.data?.pendingOrder?.photoFields.length || contextResult.data?.pendingOrder?.items?.some(item => item.photoFields.length))}
          canOrder={Boolean(contextResult.data?.forms.order.enabled)}
          canBook={Boolean(contextResult.data?.forms.booking.enabled && contextResult.data.forms.booking.services.length)}
          logs={logResult.data ?? []}
          escalations={escalations}
          waitPanel={<KnowledgeWait slug={slug} conversationId={conversationId} waits={waits} />}
        />
        <aside className="inbox-customer">
          <div className="inbox-customer-mobile-header">
            <Link
              href={`/b/${slug}/inbox/${selected}`}
              aria-label={t("Kthehu te biseda")}
            >
              ‹
            </Link>
            <strong>{t("Klienti dhe biseda")}</strong>
            <span aria-hidden="true">⋮</span>
          </div>
          {contextResult.data ? (
            <ConversationPanel context={contextResult.data} businessId={businessId} slug={slug} />
          ) : (
            <section className="panel section-pad">
              <p className="muted-copy" role="alert">{t("Detajet e bisedës nuk u ngarkuan. Rifresko faqen.")}</p>
            </section>
          )}
        </aside>
      </div>
    </>
  );
}
