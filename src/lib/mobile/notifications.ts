import { recordSystem, stepFailure } from "@/lib/tracking/system-events";
import { createServiceSupabase } from "@/lib/supabase/service";
import { requireBusinessAccess } from "@/lib/tenant/access";
import { loadPauseReason, pauseReasonText, type PauseReason } from "@/lib/conversations/pause-reason";
type Db = ReturnType<typeof createServiceSupabase>;
type Delivery = {
  id: string;
  event_id: string;
  token: string;
  attempts: number;
  receipt_id: string | null;
};
type NotificationEvent = {
  id: string;
  user_id: string;
  business_id: string;
  conversation_id: string | null;
  subject_id: string | null;
  kind: string;
  topic: string | null;
  created_at: string;
};
type Business = { slug: string; timezone: string | null };
type Message = { title: string; body: string; data: Record<string, string> };
type ExpoReply = { status: string; id?: string; details?: { error?: string } };
/** A push the Expo service refused, named by Expo's own code so the failure can be found ("expo_invalid_credentials"). */
class PushError extends Error {
  constructor(readonly failure: string) { super(failure); }
}
const expoCode = (value: unknown) => typeof value === "string" && value
  ? `expo_${value.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase().replace(/[^a-z_]/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "").slice(0, 34)}`
  : null;
const httpCode = (status: number) => ({ 400: "expo_bad_request", 401: "expo_unauthorized", 403: "expo_forbidden", 404: "expo_not_found",
  413: "expo_too_large", 429: "expo_rate_limited" } as Record<number, string>)[status] ?? (status >= 500 ? "expo_server_error" : "expo_http_error");
/** A notification older than this is no longer news: it is dropped, never sent late. */
export const MAX_NOTIFICATION_AGE_MS = 6 * 3600_000;
/** Receipts are read this long after Expo accepted the push (Expo keeps them for a day). */
const RECEIPT_AFTER_MS = 15 * 60000;
async function expo(path: string, body: unknown) {
  const response = await fetch(`https://exp.host/--/api/v2/push/${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(process.env.EXPO_ACCESS_TOKEN
        ? { Authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` }
        : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const json = await response.json().catch(() => null) as { errors?: { code?: string }[] } | null;
  // Request-level refusals (credentials, project, size) come as `errors`, with or without an HTTP error status.
  if (!response.ok) throw new PushError(expoCode(json?.errors?.[0]?.code) ?? httpCode(response.status));
  if (Array.isArray(json?.errors) && json.errors.length) throw new PushError(expoCode(json.errors[0]?.code) ?? "expo_request_error");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Expo's reply shape differs per endpoint; read defensively below.
  return json as { data?: any };
}
/**
 * Notifications too old to be news are dropped together before the queue is claimed (20 at a time, oldest
 * first), so a backlog never delays a new one and never arrives at once on the phone.
 */
async function dropStaleDeliveries(db: Db) {
  const cutoff = new Date(Date.now() - MAX_NOTIFICATION_AGE_MS).toISOString();
  const { data: stale, error } = await db.from("mobile_notification_events").select("id,business_id").lt("created_at", cutoff)
    .order("created_at", { ascending: false }).limit(500);
  if (error || !stale?.length) return;
  const { data: dropped } = await db.from("mobile_notification_deliveries").update({ status: "failed" })
    .in("event_id", stale.map(e => e.id)).in("status", ["pending", "sending", "receipt"]).select("id,event_id");
  const business = new Map(stale.map(e => [e.id, e.business_id as string]));
  await Promise.all((dropped ?? []).map(d => recordSystem("system.mobile_push", "expired", { businessId: business.get(d.event_id) ?? null, ref: d.id })));
}

const assistantBody: Record<string, string> = {
  backend_outcome: "Veprimi yt ka një rezultat të konfirmuar.",
  interrupted: "Një kërkesë ka nevojë për kontroll.",
  notice: "Njoftim për mesazhet e paketës.",
};
/** A pause staff caused themselves is not news to them; one with no stored cause cannot be told as the Agent's. */
const staffCaused: readonly PauseReason[] = ["staff_replied", "unrecorded"];
const formatAmount = (amount: unknown, currency: unknown) => {
  const value = Number(amount);
  if (!Number.isFinite(value)) return "";
  return `${value.toLocaleString("sq-AL", { maximumFractionDigits: 2 })}${typeof currency === "string" && currency ? ` ${currency}` : ""}`;
};
/** The booking's time on the business's clock (its own time zone), not the server's. */
export function bookingTime(startsAt: string, timezone: string | null) {
  const at = new Date(startsAt);
  if (Number.isNaN(at.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("sq-AL", { timeZone: timezone || "Europe/Tirane", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(at);
  } catch {
    return new Intl.DateTimeFormat("sq-AL", { timeZone: "Europe/Tirane", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(at);
  }
}

/**
 * The words and the tap target of one notification, read now from the business's own rows (only those of the event's
 * business). Null: nothing to tell any more (the order or booking is gone, the conversation was resumed or staff paused it).
 * The payload carries references only; the app still authorizes every read.
 */
export async function composeNotification(db: Db, event: NotificationEvent, business: Business): Promise<Message | null> {
  const base = { eventId: event.id, businessId: event.business_id, kind: event.kind };
  if (event.kind === "order") {
    const { data: order, error } = await db.from("orders").select("id,order_number,total_amount,currency")
      .eq("id", event.subject_id).eq("business_id", event.business_id).maybeSingle();
    if (error) throw new PushError("order_unread");
    if (!order) return null;
    const amount = formatAmount(order.total_amount, order.currency);
    return { title: "Porosi e re", body: [order.order_number ? `Porosia nr. ${order.order_number}` : "Një porosi e re", amount].filter(Boolean).join(" · "),
      data: { ...base, subjectId: order.id } };
  }
  if (event.kind === "booking") {
    const { data: booking, error } = await db.from("bookings").select("id,service_name,starts_at,status")
      .eq("id", event.subject_id).eq("business_id", event.business_id).maybeSingle();
    if (error) throw new PushError("booking_unread");
    if (!booking || !["pending", "confirmed"].includes(booking.status)) return null;
    const when = bookingTime(booking.starts_at, business.timezone);
    return { title: booking.status === "pending" ? "Rezervim i ri për t'u konfirmuar" : "Rezervim i ri",
      body: [booking.service_name, when].filter(Boolean).join(" · ") || "Një rezervim i ri", data: { ...base, subjectId: booking.id } };
  }
  if (event.kind === "handoff") {
    const { data: conversation, error } = await db.from("conversations").select("id,status,participant_display_name,participant_username")
      .eq("id", event.subject_id).eq("business_id", event.business_id).maybeSingle();
    if (error) throw new PushError("conversation_unread");
    if (!conversation || conversation.status !== "paused") return null;
    const reason = await loadPauseReason(db, event.business_id, conversation.id);
    if (!reason) throw new PushError("pause_reason_unread");
    if (staffCaused.includes(reason)) return null;
    const who = conversation.participant_display_name || conversation.participant_username;
    return { title: "Agjenti ka nevojë për stafin", body: who ? `${who}: ${pauseReasonText[reason]}` : pauseReasonText[reason],
      data: { ...base, conversationId: conversation.id, subjectId: conversation.id } };
  }
  const { data: conversation } = await db.from("assistant_conversations").select("id")
    .eq("id", event.conversation_id).eq("owner_user_id", event.user_id).is("deleted_at", null).maybeSingle();
  if (!conversation) return null;
  return { title: "Agjenti", body: assistantBody[event.kind] ?? "Asistenti ka një përgjigje për ty.",
    data: { ...base, conversationId: conversation.id } };
}

async function wanted(db: Db, event: NotificationEvent) {
  const { data, error } = await db.from("mobile_notification_preferences").select("enabled")
    .eq("user_id", event.user_id).eq("business_id", event.business_id).eq("topic", event.topic ?? "assistant").maybeSingle();
  if (error) throw new PushError("preferences_unread");
  return data?.enabled !== false;
}

const finish = (db: Db, id: string, status: "failed" | "sent") =>
  db.from("mobile_notification_deliveries").update({ status }).eq("id", id);

/** At-least-once delivery; notification IDs allow client deduplication. Never carries approval credentials. */
export async function deliverMobileNotifications() {
  const db = createServiceSupabase();
  await dropStaleDeliveries(db);
  const { data, error } = await db.rpc("claim_mobile_deliveries");
  if (error) throw Error("Notification queue unavailable");
  await Promise.all(
    ((data ?? []) as Delivery[]).map(async (delivery) => {
      let businessId: string | null = null;
      try {
        const { data: event } = await db.from("mobile_notification_events").select("*").eq("id", delivery.event_id).single() as { data: NotificationEvent | null };
        businessId = event?.business_id ?? null;
        // Old notifications (a queue that could not send for hours) are dropped instead of arriving all at once.
        if (event && Date.now() - Date.parse(event.created_at) > MAX_NOTIFICATION_AGE_MS) {
          await finish(db, delivery.id, "failed");
          await recordSystem("system.mobile_push", "expired", { businessId, ref: delivery.id });
          return;
        }
        let reply: ExpoReply | undefined;
        if (delivery.receipt_id) {
          const receipts = await expo("getReceipts", { ids: [delivery.receipt_id] });
          reply = receipts.data?.[delivery.receipt_id];
          if (!reply) {
            await db.from("mobile_notification_deliveries")
              .update({ status: delivery.attempts >= 8 ? "failed" : "receipt", next_attempt: new Date(Date.now() + RECEIPT_AFTER_MS).toISOString() })
              .eq("id", delivery.id);
            return;
          }
        } else {
          if (!event) {
            await finish(db, delivery.id, "failed");
            await recordSystem("system.mobile_push", "skipped", { businessId, ref: delivery.id, reason: "event_missing" });
            return;
          }
          // The device must still be this member's, and the member must still be in the business.
          const [{ data: device }, { data: business }] = await Promise.all([
            db.from("mobile_devices").select("user_id").eq("token", delivery.token).maybeSingle(),
            db.from("businesses").select("slug,timezone").eq("id", event.business_id).maybeSingle(),
          ]);
          const access = business && device?.user_id === event.user_id ? await requireBusinessAccess(event.user_id, business.slug) : null;
          if (!access || access.business.id !== event.business_id) {
            await finish(db, delivery.id, "failed");
            await recordSystem("system.mobile_push", "skipped", { businessId, ref: delivery.id, reason: "no_access" });
            return;
          }
          // The member's switch is read again here: turning a topic off also stops what was already queued.
          if (!(await wanted(db, event))) {
            await finish(db, delivery.id, "failed");
            await recordSystem("system.mobile_push", "muted", { businessId, ref: delivery.id, reason: event.topic ?? "assistant" });
            return;
          }
          const message = await composeNotification(db, event, business as Business);
          if (!message) {
            await finish(db, delivery.id, "failed");
            await recordSystem("system.mobile_push", "skipped", { businessId, ref: delivery.id, reason: `${event.kind}_not_needed` });
            return;
          }
          const response = await expo("send", [{
            to: delivery.token,
            title: message.title,
            body: message.body,
            sound: "default",
            priority: "high",
            channelId: "assistant",
            data: message.data,
          }]);
          reply = response.data?.[0];
        }
        if (reply?.details?.error === "DeviceNotRegistered") {
          // The app was removed or its token replaced: the device goes, with what was queued for it.
          await db.from("mobile_devices").delete().eq("token", delivery.token);
          await recordSystem("system.mobile_push", "device_removed", { businessId, ref: delivery.id });
          return;
        }
        if (reply?.status !== "ok") throw new PushError(expoCode(reply?.details?.error) ?? (reply ? "expo_ticket_error" : "expo_no_ticket"));
        if (!delivery.receipt_id && !reply.id) throw new PushError("expo_no_ticket_id");
        await db.from("mobile_notification_deliveries")
          .update({ status: delivery.receipt_id ? "sent" : "receipt", receipt_id: delivery.receipt_id || reply.id,
            next_attempt: new Date(Date.now() + RECEIPT_AFTER_MS).toISOString() })
          .eq("id", delivery.id);
        if (delivery.receipt_id) await recordSystem("system.mobile_push", "delivered", { businessId, ref: delivery.id });
      } catch (error) {
        await recordSystem("system.mobile_push", "step_failed", { businessId, ref: delivery.id, reason: stepFailure("system.mobile_push", delivery.receipt_id ? "receipt" : "send", error, delivery.id) });
        await db.from("mobile_notification_deliveries")
          .update({
            status: delivery.attempts >= 8 ? "failed" : delivery.receipt_id ? "receipt" : "pending",
            next_attempt: new Date(Date.now() + Math.min(3600, 30 * 2 ** delivery.attempts) * 1000).toISOString(),
          })
          .eq("id", delivery.id);
      }
    }),
  );
}
