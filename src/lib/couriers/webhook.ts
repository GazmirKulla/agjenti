import { createHmac, timingSafeEqual } from "node:crypto";
import type { ElitePostTrackingEntry } from "./elite-post";

/**
 * Elite Post's status notices: signed with HMAC-SHA256 of "<timestamp>.<body>" (or of the body alone), hex, in
 * X-Webhook-Signature (optionally "sha256="), with X-Webhook-Timestamp at most five minutes away. Only the notice's
 * structured fields are read: the tracking code, the status id and the courier's own label for it.
 */
const MAX_SKEW_MS = 5 * 60_000;

function timestampMs(header: string) {
  if (/^\d{9,13}$/.test(header)) return header.length <= 10 ? Number(header) * 1000 : Number(header);
  return Date.parse(header);
}

const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

export function verifyElitePostSignature(secret: string, timestamp: string, signature: string, body: string, now = Date.now()) {
  if (!timestamp || !signature) return false;
  const at = timestampMs(timestamp);
  if (!Number.isFinite(at) || Math.abs(now - at) > MAX_SKEW_MS) return false;
  const given = signature.trim().replace(/^sha256=/, "").trim().toLowerCase();
  const signed = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  const bodyOnly = createHmac("sha256", secret).update(body).digest("hex");
  return same(given, signed) || same(given, bodyOnly);
}

type StatusObject = { id?: unknown; label?: unknown; name?: unknown; status_reason?: unknown; reason?: unknown };
type Notice = { status?: unknown; status_id?: unknown; label?: unknown; event_type?: unknown; tracking_code?: unknown; updated_at?: unknown; response?: Notice };

const str = (value: unknown, max: number) => typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;

/** The tracking code and status entry of a package status notice; null for any other event or a notice without them. */
export function readElitePostNotice(raw: unknown, now = new Date()): { trackingCode: string; entry: ElitePostTrackingEntry } | null {
  if (!raw || typeof raw !== "object") return null;
  const notice = raw as Notice;
  const inner = notice.response && typeof notice.response === "object" ? notice.response : {};
  const event = str(inner.event_type, 80) ?? str(notice.event_type, 80);
  if (event && event !== "package_status_update") return null;
  const trackingCode = str(inner.tracking_code, 100) ?? str(notice.tracking_code, 100);
  if (!trackingCode) return null;
  const status = inner.status ?? notice.status;
  const object = status && typeof status === "object" ? status as StatusObject : null;
  const idOf = (value: unknown) => typeof value === "number" && Number.isInteger(value) ? value : null;
  const statusId = idOf(object?.id) ?? idOf(inner.status_id) ?? idOf(notice.status_id);
  const label = (typeof status === "string" ? str(status, 120) : str(object?.label, 120) ?? str(object?.name, 120)) ?? str(notice.label, 120);
  const notes = str(object?.status_reason, 500) ?? str(object?.reason, 500);
  if (statusId === null && !label) return null;
  const time = typeof inner.updated_at === "string" ? Date.parse(inner.updated_at) : typeof notice.updated_at === "string" ? Date.parse(notice.updated_at) : NaN;
  // A time from the future would hide later notices: the arrival time is used instead.
  const occurredAt = Number.isFinite(time) && time <= now.getTime() + MAX_SKEW_MS ? new Date(time) : now;
  return { trackingCode, entry: { statusId, label, notes, occurredAt: occurredAt.toISOString() } };
}
