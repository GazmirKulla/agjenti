"use client";
import { LocalizedStatusBadge } from "@/components/dashboard/language";
import { useDashboardTranslator } from "@/components/dashboard/language";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import type { NormalizedAttachment } from "@/lib/instagram/types";
import { Icon } from "@/components/dashboard/icon";
import Link from "next/link";
import { RowMenu } from "@/components/dashboard/row-menu";
import { messageDate, timeGroups } from "@/lib/conversations/message-date";
import { instagramReplyWindow } from "@/lib/instagram/window";
import { ThreadOutbound } from "@/components/learn/knowledge-wait";
import { useReplyOutbox } from "@/components/agents/reply-outbox";
import { MessageReactions, useMessageReactions } from "@/components/agents/message-reactions";
import { IntegrationActivity, type IntegrationActivityLog } from "@/components/dashboard/integration-activity";
import { ParticipantAvatar } from "@/components/dashboard/participant-avatar";
import { pauseReasonText, type PauseReason } from "@/lib/conversations/pause-reason";
import { showsInlineDelivery, threadReceipt } from "@/lib/conversations/delivery-status";
import type { ReplyQuote } from "@/lib/conversations/reply-target";
import { ChatMediaCard } from "@/components/dashboard/chat-media-card";
import { ChatVoice } from "@/components/dashboard/chat-voice";
import { sharedMediaFrom } from "@/lib/instagram/shared-media";
import { ReplySuggestionControl } from "@/components/dashboard/reply-suggestion";
import { InlineSuggestionField, useInlineSuggestion } from "@/components/dashboard/inline-suggestion";

/** What a shared item is, from the channel's own attachment type. */
const shareLabels: Record<string, string> = {
  story_mention: "Ju përmendi në story", story: "Shpërndau një story", ig_story: "Shpërndau një story",
  ig_reel: "Shpërndau një reel", reel: "Shpërndau një reel", ig_post: "Shpërndau një postim",
};
function storyOf(value: unknown): { url: string | null } | null {
  const story = value && typeof value === "object" && !Array.isArray(value) ? (value as { story?: { url?: unknown } }).story : null;
  if (!story || typeof story !== "object") return null;
  return { url: typeof story.url === "string" && story.url.startsWith("https://") ? story.url : null };
}
type Message = {
  id: string;
  direction: string;
  source: string;
  sent_via?: string | null;
  campaign_name?: string | null;
  body: string | null;
  media: NormalizedAttachment[] | null;
  created_at: string;
  customer_deleted_at?: string | null;
  customer_edited_at?: string | null;
  reply_to?: unknown;
  reply_quote?: ReplyQuote | null;
  referral?: { source: string | null; adTitle: string | null; ref: string | null; adId?: string | null } | null;
  /** The business's own posts the customer shared, by attachment index: the post's photo and instagram.com link. */
  shared_posts?: Record<string, { permalink: string | null; imageUrl: string | null }> | null;
  delivery_status: string | null;
  delivery_error: string | null;
  transport_request_id?: string | null;
  external_message_id?: string | null;
  message_transport_parts?: { id: string; part_index: number; part_count: number; body: string; status: string }[];
};
const escalationReasons: Record<string, string> = { not_helped: "nuk po ndihmohej", dissatisfied: "i pakënaqur", complaint: "ankesë" };
export function ThreadClient(props: {
  businessId: string;
  userId: string;
  conversationId: string;
  slug: string;
  status: string;
  channel?: string;
  lastInboundAt?: string | null;
  customerName: string;
  customerAvatarUrl?: string | null;
  messages: Message[];
  /** Reads the messages before the first one shown; null when there are none. */
  older?: string | null;
  /** An order the agent prepared waits for staff confirmation. */
  pendingOrder?: boolean;
  /** The website needs photos: staff choose them in the customer panel before sending. */
  pendingOrderPhotos?: boolean;
  /** The owner can record an order / book an appointment from this conversation. */
  canOrder?: boolean;
  canBook?: boolean;
  logs: IntegrationActivityLog[];
  /** Customer messages where the agent understood that the customer needs a person. */
  escalations?: { messageId: string; reason: string; handedOff: boolean }[];
  /** Why the agent is silent in this paused conversation; null when it could not be read. */
  pauseReason?: PauseReason | null;
  /** Above the manual reply: what this customer waits on from the owner (the Agent did not know it). */
  waitPanel?: React.ReactNode;
}) {
  const t = useDashboardTranslator();
  const replyWindow = props.channel === "instagram" ? instagramReplyWindow(props.lastInboundAt) : "standard";
  const router = useRouter();
  const messageList = useRef<HTMLDivElement>(null);
  // Older messages the owner loaded; the latest page refreshes from the server on its own.
  const [earlier, setEarlier] = useState<{ messages: Message[]; older: string | null } | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState(false);
  const keepScroll = useRef<number | null>(null);
  const latestIds = new Set(props.messages.map((m) => m.id));
  // A reply is shown as Instagram shows it: what it answers, faded, above the message.
  const withReply = (m: Message, bubble: React.ReactNode) => {
    const quote = m.reply_quote;
    if (!quote) return bubble;
    const images = quote.deleted ? [] : quote.images ?? [];
    const text = quote.deleted ? t("Mesazhi u fshi") : quote.body || (images.length ? null : t(quote.messageId ? "Mesazh pa tekst" : "Mesazhi nuk gjendet"));
    return (
      <div className={`chat-reply-group ${m.direction === "outbound" ? "outbound" : "inbound"}`}>
        <a className="chat-reply-context" href={quote.messageId ? `#message-${quote.messageId}` : undefined}>
          <small>{"↩\uFE0E"} {t(m.direction === "outbound" ? "Iu përgjigjët mesazhit" : quote.direction === "outbound" ? "Iu përgjigj mesazhit tuaj" : "Iu përgjigj mesazhit")}</small>
          {images.length > 0 && <span className="chat-reply-context-images">
            {images.map((src, i) => <Image key={i} src={src} width={120} height={160} unoptimized alt={t("Foto nga biseda")} referrerPolicy="no-referrer" />)}
          </span>}
          {text && <span className="chat-reply-context-text">{text}</span>}
        </a>
        {bubble}
      </div>
    );
  };
  const authorOf = (m: Message) => m.sent_via === "campaign" ? `${t("Fushatë")}: ${m.campaign_name || "—"}` : m.sent_via === "marketing_preference" ? t("Preferencat e ofertave")
    : m.source === "agent" ? t("Agjenti AI") : m.sent_via === "instagram_app" ? t("Dërguar nga Instagram") : m.sent_via === "whatsapp_app" ? t("Dërguar nga WhatsApp")
      : m.source === "staff" ? t("Ekipi") : null;
  const escalationOf = new Map((props.escalations ?? []).map((e) => [e.messageId, e]));
  // A link from Shëndeti (?message=…) opens the conversation on that message, loading earlier pages until it is shown.
  const [focusId, setFocusId] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<string | null>(null);
  const focusPages = useRef(0);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("message");
    if (id && /^[0-9a-f-]{36}$/i.test(id)) setFocusTarget(id);
  }, []);
  // Cleared messages leave nothing older to show either.
  const messages = props.messages.length ? [...(earlier?.messages ?? []).filter((m) => !latestIds.has(m.id)), ...props.messages] : [];
  const groups = timeGroups(messages.map((m) => m.created_at));
  const older = !props.messages.length ? null : earlier ? earlier.older : props.older ?? null;
  async function loadOlder() {
    if (!older || loadingOlder) return;
    setLoadingOlder(true);
    setOlderError(false);
    try {
      const res = await fetch(`/api/businesses/${props.businessId}/conversations/${props.conversationId}/history?before=${encodeURIComponent(older)}`);
      const json = (await res.json()) as { messages?: Message[]; older?: string | null };
      if (!res.ok || !Array.isArray(json.messages)) throw new Error("load");
      keepScroll.current = messageList.current ? messageList.current.scrollHeight - messageList.current.scrollTop : null;
      setEarlier((current) => ({ messages: [...json.messages!, ...(current?.messages ?? [])], older: json.older ?? null }));
    } catch {
      setOlderError(true);
    } finally {
      setLoadingOlder(false);
    }
  }
  const focusShown = focusTarget ? messages.some((m) => m.id === focusTarget) : false;
  useEffect(() => {
    if (!focusTarget) return;
    if (focusShown) {
      // After the list has scrolled (to its latest message, or back after an earlier page).
      const timer = setTimeout(() => {
        setFocusId(focusTarget);
        document.getElementById(`message-${focusTarget}`)?.scrollIntoView({ block: "center" });
        setFocusTarget(null);
      }, 60);
      return () => clearTimeout(timer);
    }
    if (loadingOlder) return;
    // Not among the messages read so far: one earlier page at a time, at most 20; otherwise the conversation stays as it is.
    if (older && !olderError && focusPages.current < 20) { focusPages.current++; void loadOlder(); }
    else setFocusTarget(null);
    // loadOlder is a new function each render; the effect follows the target, whether it is shown and the paging state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTarget, focusShown, loadingOlder, older, olderError]);
  useLayoutEffect(() => {
    const list = messageList.current;
    if (list && keepScroll.current !== null) {
      list.scrollTop = list.scrollHeight - keepScroll.current;
      keepScroll.current = null;
    }
  }, [earlier]);
  const lastMessageId = props.messages.at(-1)?.id;
  // The wait panel closes an answer's result once the Agent's message to the customer is here.
  const outboundIds = useMemo(() => props.messages.filter((m) => m.direction === "outbound").map((m) => m.id), [props.messages]);
  useEffect(() => {
    const list = messageList.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [lastMessageId]);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport || !/AgjentiNative\/2\.0/.test(navigator.userAgent)) return;
    const sync = () => {
      document.documentElement.style.setProperty(
        "--keyboard-inset",
        `${Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)}px`,
      );
    };
    sync();
    viewport.addEventListener("resize", sync);
    viewport.addEventListener("scroll", sync);
    return () => {
      viewport.removeEventListener("resize", sync);
      viewport.removeEventListener("scroll", sync);
      document.documentElement.style.removeProperty("--keyboard-inset");
    };
  }, []);
  const [text, setText] = useState("");
  /** A draft taken from a suggestion is being checked against the conversation before it is queued. */
  const [checking, setChecking] = useState(false);
  // The Agent's suggestion as ghost text in the message box, only for the newest message on screen.
  const inline = useInlineSuggestion({ businessId: props.businessId, conversationId: props.conversationId,
    latestMessageId: props.messages.at(-1)?.id ?? null, enabled: replyWindow !== "closed" });
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const outbox = useReplyOutbox(`/api/businesses/${props.businessId}/conversations/${props.conversationId}/messages`, `agjenti:reply:${props.userId}:${props.businessId}:${props.conversationId}`, () => router.refresh());
  // Sends not yet stored show their own progress; the receipt waits until they are.
  // A stored send is part of the thread (at its own time, maybe on an older page), never pending at the bottom.
  const pendingSends = outbox.operations.filter(o => !o.stored && !props.messages.some(m => m.transport_request_id === o.requestId));
  const receipt = pendingSends.length ? null : threadReceipt(messages);
  const reactions = useMessageReactions(`/api/businesses/${props.businessId}/conversations/${props.conversationId}/reactions`, `agjenti:reaction:${props.userId}:${props.businessId}:${props.conversationId}`);
  async function request(path: string, body?: object) {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/businesses/${props.businessId}/conversations/${props.conversationId}/${path}`,
        {
          method: "POST",
          ...(body
            ? {
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
              }
            : {}),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Veprimi dështoi.");
      // Accepted is not always completed (an order awaiting reconciliation).
      if (json.ok === false && json.error) setError(json.error);
      // Saved here but not sent to the website (e.g. a photo is missing): say why.
      else if (typeof json.notice === "string") setError(json.notice);
      if (path === "messages") setText("");
      if (path === "delete") {
        router.push(`/b/${props.slug}/inbox`);
        router.refresh();
        return;
      }
      router.refresh();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Lidhja dështoi. Provo përsëri.",
      );
    } finally {
      setPending(false);
    }
  }
  function confirmDelete() {
    if (
      !window.confirm(
        "Fshi këtë bisedë dhe të gjitha mesazhet e saj? Ky veprim nuk kthehet mbrapsht.",
      )
    ) {
      return;
    }
    void request("delete");
  }
  function confirmOrder() {
    if (!window.confirm(t("Dërgo porosinë që përgatiti agjenti? Kontrollo produktet dhe të dhënat te paneli i klientit. Ky veprim nuk kthehet mbrapsht."))) return;
    void request("orders");
  }
  function confirmClearMessages() {
    if (!window.confirm(
      "Pastro të gjitha mesazhet e dërguara dhe të marra në këtë bisedë nga Agjenti.app? Biseda, klienti dhe porositë ruhen. Mesazhet në Instagram/WhatsApp nuk fshihen. Ky veprim nuk kthehet mbrapsht.",
    )) return;
    void request("clear-messages");
  }
  return (
    <section className="panel chat-panel">
      <div className="chat-header">
        <Link
          href={`/b/${props.slug}/inbox`}
          className="chat-mobile-back"
          aria-label={t("Kthehu te bisedat")}
        >
          ‹
        </Link>
        <ParticipantAvatar name={props.customerName} src={props.customerAvatarUrl} />
        <Link
          href={`/b/${props.slug}/inbox/${props.conversationId}/customer`}
          className="chat-contact-link"
          aria-label={t("Hap detajet e klientit")}
        >
          <div>
            <h2 className="chat-contact-name">{props.customerName}
              {(props.channel === "instagram" || props.channel === "whatsapp") && <span className={`chat-contact-channel ${props.channel}`} role="img"
                aria-label={props.channel === "whatsapp" ? "WhatsApp" : "Instagram"} title={props.channel === "whatsapp" ? "WhatsApp" : "Instagram"}>
                <Icon name={props.channel} size={16} /></span>}
            </h2>
            <LocalizedStatusBadge status={props.status} />
          </div>
        </Link>
        <RowMenu
          label={t("Opsionet e bisedës")}
          title={props.customerName}
          triggerClassName="btn btn-ghost chat-options"
          items={[
            {
              group: t("Veprimet kryesore"),
              icon: props.status === "active" ? "Ⅱ" : "▶",
              label: props.status === "active" ? t("Pauzo Agjentin AI") : t("Rifillo Agjentin AI"),
              hint: props.status === "active" ? t("Përgjigju vetë; agjenti nuk shkruan.") : t("Agjenti u përgjigjet sërish automatikisht."),
              disabled: pending,
              onSelect: () => void request(props.status === "active" ? "pause" : "resume"),
            },
            ...(props.pendingOrder ? [{ group: t("Veprimet kryesore"), icon: "✓", label: t("Konfirmo porosinë"), hint: props.pendingOrderPhotos ? t("Zgjidh fotot për webin dhe dërgo porosinë.") : t("Kontrollo dhe dërgo porosinë që përgatiti agjenti."), badge: t("në pritje"), disabled: pending,
              ...(props.pendingOrderPhotos ? { href: `/b/${props.slug}/inbox/${props.conversationId}/customer#konfirmo-porosine` } : { onSelect: confirmOrder }) }] : []),
            ...(props.canOrder ? [{ group: t("Veprimet kryesore"), icon: "＋", label: t("Krijo porosi"), hint: t("Plotësohet vetë nga biseda."), href: `/b/${props.slug}/inbox/${props.conversationId}/customer#krijo-porosi` }] : []),
            ...(props.canBook ? [{ group: t("Veprimet kryesore"), icon: "◷", label: t("Cakto takim"), hint: t("Shërbimi, data dhe ora nga biseda."), href: `/b/${props.slug}/inbox/${props.conversationId}/customer#cakto-takim` }] : []),
            { group: t("Informacioni"), icon: "☺", label: t("Detajet e klientit"), hint: t("Kontakti, porositë dhe takimet."), href: `/b/${props.slug}/inbox/${props.conversationId}/customer` },
            { group: t("Menaxhimi i bisedës"), icon: "⌫", label: t("Pastro mesazhet"), hint: t("Fshin mesazhet; klienti dhe porositë ruhen."), danger: true, disabled: pending || !props.messages.length, onSelect: confirmClearMessages },
            { group: t("Menaxhimi i bisedës"), icon: "✕", label: t("Fshi bisedën"), hint: t("Heq bisedën përgjithmonë."), danger: true, disabled: pending, onSelect: confirmDelete },
          ]}
        />
        <Link
          href={`/b/${props.slug}/inbox`}
          className="btn btn-ghost chat-close"
          aria-label={t("Mbyll pamjen e bisedës")}
          title={t("Mbyll pamjen e bisedës")}
        >
          <span aria-hidden="true">×</span>
        </Link>
      </div>
      <div className="chat-messages" ref={messageList}>
        {reactions.error && <p role="alert">{t(reactions.error)} <button type="button" onClick={() => void reactions.refresh()}>{t("Rifresko")}</button></p>}
        {reactions.unresolved && !reactions.posting && <p role="status">{t("Reaction pret rakordim.")} <button type="button" onClick={() => void reactions.retryUnresolved()}>{t("Riprovo të njëjtën kërkesë")}</button></p>}
        {older && (
          <button type="button" className="btn btn-ghost chat-load-older" onClick={() => void loadOlder()} disabled={loadingOlder}>
            {loadingOlder ? t("Duke ngarkuar…") : olderError ? t("Provo përsëri") : t("Shiko mesazhet më të hershme")}
          </button>
        )}
        {messages.length ? (
          messages.map((m, index) => {
            const date = messageDate(m.created_at, t("sq-AL"));
            const next = messages[index + 1];
            // Who wrote it, once under the last message of a run; the customer is the other side of the thread.
            const author = authorOf(m);
            const runEnds = !next || Boolean(groups[index + 1]) || next.direction !== m.direction || authorOf(next) !== author;
            const note = [runEnds && author ? author : null, m.customer_edited_at && !m.customer_deleted_at ? t("ndryshuar") : null,
              showsInlineDelivery(m.direction, m.delivery_status) ? t(m.delivery_status!) : null].filter(Boolean).join(" · ");
            return <Fragment key={m.id}>
              {groups[index] && <div className="chat-date-separator"><time dateTime={m.created_at}>{groups[index] === "day" ? date.full : date.time}</time></div>}

            {withReply(m, <div
              id={`message-${m.id}`}
              className={`chat-message ${m.direction === "outbound" ? "outbound" : "inbound"}${escalationOf.has(m.id) ? " is-escalation" : ""}${focusId === m.id ? " is-focused" : ""}`}
            >
              {(() => { const escalation = escalationOf.get(m.id); return escalation && (
                <p className="chat-escalation" role="note">
                  {t("Këtu Agjenti kuptoi që klientit i duhet një person")}{escalationReasons[escalation.reason] ? ` · ${t(escalationReasons[escalation.reason])}` : ""}
                  {" · "}{t(escalation.handedOff ? "ia kaloi stafit" : "njoftoi stafin")}
                </p>
              ); })()}
              {m.referral && (
                <p className="chat-reply-quote" role="note">
                  <small>{t(m.referral.source === "ADS" ? "Erdhi nga një reklamë" : "Erdhi nga një lidhje")}</small>
                  {(m.referral.adTitle || m.referral.ref) && <span>{m.referral.adTitle || m.referral.ref}</span>}
                  {m.referral.adId && <a href={`https://adsmanager.facebook.com/adsmanager/manage/ads?selected_ad_ids=${m.referral.adId}`} target="_blank" rel="noopener noreferrer">
                    {t("Shiko reklamën në Ads Manager")} ↗</a>}
                </p>
              )}
              {(() => {
                const story = storyOf(m.reply_to);
                if (!story) return null;
                // The story's own link expires with it; the business's post it showed is read from Instagram (inbox-read).
                const own = m.shared_posts?.story;
                return <ChatMediaCard label={t("Iu përgjigj story-t tuaj")} url={own?.imageUrl ?? story.url} alt={t("Story")}
                  media={own ? { type: "story", caption: null, mediaId: null, permalink: own.permalink, embedUrl: null, mediaUrl: own.imageUrl ?? story.url } : null}
                  openLabel={t("Hap në Instagram")} unavailableLabel={t("Story nuk shihet më: Instagram e heq pas 24 orësh.")} />;
              })()}
              {m.body && <p>{m.body}</p>}
              {(m.message_transport_parts?.length ?? 0) > 1 && <details><summary>Pjesët e dërgimit</summary>{m.message_transport_parts?.slice().sort((a,b)=>a.part_index-b.part_index).map(p=><p key={p.id}>Pjesa {p.part_index+1}/{p.part_count}: {p.status}</p>)}</details>}
              {(Array.isArray(m.media) ? m.media : []).map(
                (attachment, index) => {
                  const url = attachment?.sourceUrl;
                  const found = sharedMediaFrom(attachment);
                  const own = m.shared_posts?.[index];
                  // The business's own post, read from Instagram: its photo and its link outlive the message's expiring link.
                  const shared = found && own ? { ...found, permalink: own.permalink ?? found.permalink, mediaUrl: own.imageUrl ?? found.mediaUrl } : found;
                  if (shared) {
                    return <ChatMediaCard key={index} label={t(shareLabels[shared.type] ?? "Shpërndau një postim")} url={null} media={shared} alt={t("Postim i shpërndarë")} openLabel={t("Hap në Instagram")} />;
                  }
                  // A voice message or video plays here, with what the agent heard when it transcribed it.
                  if (attachment.kind === "audio" || attachment.kind === "video") {
                    const playable = typeof url === "string" && url.startsWith("https://") ? url : null;
                    if (!playable && !attachment.transcript && !attachment.transcriptFailure) return null;
                    return <ChatVoice key={index} kind={attachment.kind} url={playable} transcript={attachment.transcript} failed={!!attachment.transcriptFailure}
                      labels={{ title: attachment.kind === "audio" ? t("🎤 Mesazh zanor") : t("🎬 Video"), open: t("Hap"),
                        expired: t("Nuk luhet më këtu: lidhja e Instagram-it ka skaduar."), notHeard: t("Nuk u dëgjua; Agjenti i kërkoi klientit ta shkruajë.") }} />;
                  }
                  if (typeof url !== "string" || !url.startsWith("https://"))
                    return null;
                  return (
                    <a
                      key={index}
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="chat-attachment"
                    >
                      {attachment.kind === "image" ||
                      attachment.kind === "sticker" ? (
                        <Image
                          src={url}
                          width={360}
                          height={260}
                          unoptimized
                          alt={attachment.caption || t("Foto nga biseda")}
                          className="rounded-lg object-contain"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <span>
                          {t("Hap")} {attachment.filename || t("bashkëngjitjen")} ↗
                        </span>
                      )}
                    </a>
                  );
                },
              )}
              {m.customer_deleted_at ? <p className="chat-message-deleted">{t("Klienti e fshiu këtë mesazh")}</p>
                : !m.body && !m.media?.length && <p className="chat-message-unsupported">{t("Instagram nuk e tregon përmbajtjen e këtij mesazhi. Shiheni në aplikacionin e Instagram-it.")}</p>}
              <time className="chat-message-when" dateTime={m.created_at}>{date.full}</time>
              <div className="chat-message-footer">
              {note && <small>{note}</small>}
              <MessageReactions messageId={m.id} channel={props.channel ?? "instagram"} eligible={m.direction === "inbound" && m.source === "customer" && Boolean(m.external_message_id) && !m.customer_deleted_at} parts={m.message_transport_parts} controller={reactions} />
              </div>
              {m.delivery_error && (
                <p className="text-danger text-xs mt-1">{t(m.delivery_error)}</p>
              )}
              {m.transport_request_id && outbox.operations.some(o => o.requestId === m.transport_request_id && o.canRetry) && <button type="button" onClick={()=>void outbox.retry(m.transport_request_id!)}>Provo përsëri të njëjtin dërgim</button>}
            </div>)}
            </Fragment>;
          })
        ) : (
          <p className="muted-copy text-center">{t("Biseda ende nuk ka mesazhe.")}</p>
        )}
        {receipt && <p className="chat-receipt">{t(receipt === "read" ? "Parë" : receipt === "delivered" ? "Dorëzuar" : "Dërguar")}</p>}
        {pendingSends.map(o => <div key={o.requestId} className="chat-message outbound"><p>{o.body}</p><small>{o.status === "prepared" || o.status === "queued" ? "Në radhë" : o.status === "sending" ? "Duke dërguar" : o.status === "sent" ? "Pranuar nga kanali" : o.status === "uncertain" ? "Dërgim i pakonfirmuar — mos e ridërgo" : "Dështoi"}</small>{o.error && <p role="alert">{o.error}</p>}{o.status === "failed" && !o.accepted && <button type="button" onClick={()=>outbox.retry(o.requestId)}>Provo përsëri</button>}</div>)}
        {props.status === "paused" && props.pauseReason && (
          <p className="chat-pause-note" role="status">
            {t(pauseReasonText[props.pauseReason])}{" "}
            <button type="button" disabled={pending} onClick={() => void request("resume")}>{t("Rifillo Agjentin AI")}</button>
          </p>
        )}
        {replyWindow !== "closed" && (
          <ReplySuggestionControl
            businessId={props.businessId}
            conversationId={props.conversationId}
            slug={props.slug}
            latestMessageId={props.messages.at(-1)?.id ?? null}
            draft={text}
            onDraft={setText}
            inline={inline}
          />
        )}
      </div>
      <ThreadOutbound.Provider value={outboundIds}>{props.waitPanel}</ThreadOutbound.Provider>
      <form
        className="chat-composer"
        onSubmit={(e) => {
          e.preventDefault();
          if (replyWindow === "closed" || !text.trim() || checking) return;
          const draft = text.trim();
          const send = () => { if (outbox.enqueue(draft)) { setText(""); inline.clearAccepted(); } };
          // A draft the owner wrote is queued at once. One taken from a suggestion is checked first against the
          // conversation as the server has it now; if it no longer answers it, the owner decides.
          if (!inline.accepted) return send();
          setChecking(true);
          void inline.stillCurrent().then((current) => {
            if (current || window.confirm(t("Biseda ka ndryshuar pas sugjerimit që pranove (mesazh i ri ose sugjerim më i ri). Dërgoje gjithsesi këtë tekst?"))) send();
          }).finally(() => setChecking(false));
        }}
      >
        {replyWindow === "human_agent" && <p className="muted-copy" role="status">{t("Pas 24 orëve lejohet vetëm përgjigje njerëzore për kërkesën e klientit, deri në 7 ditë. Kërkohet leja Human Agent nga Meta.")}</p>}
        {replyWindow === "closed" && <p className="muted-copy" role="status">{t("Afati i përgjigjes ka përfunduar. Klienti duhet të shkruajë përsëri.")}</p>}
        <div className="composer-box">
          <label className="sr-only" htmlFor="reply">
            {t("Shkruaj një mesazh")}</label>
          <InlineSuggestionField
            inline={inline}
            value={text}
            onValue={setText}
            textarea={{ id: "reply", placeholder: t("Shkruaj një mesazh…"), maxLength: props.channel === "whatsapp" ? 4096 : 20000 }}
          />
          <button
            className="composer-send"
            type="submit"
            aria-label={t("Dërgo")}
            title={t("Dërgo")}
            disabled={!text.trim() || replyWindow === "closed" || checking}
          >
            <Icon name="arrow" size={18} />
          </button>
        </div>
        {(error || outbox.error) && (
          <p role="alert" className="text-sm text-danger mt-3">
            {t(error || outbox.error)}
          </p>
        )}
      </form>
      {props.logs.length > 0 && <details className="chat-logs">
        <summary>{t("Aktiviteti i integrimit të biznesit")}</summary>
        <IntegrationActivity logs={props.logs} />
      </details>}
    </section>
  );
}
