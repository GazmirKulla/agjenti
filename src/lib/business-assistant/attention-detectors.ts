import type { SupabaseClient } from "@supabase/supabase-js";
import { waitingLeadCriteria } from "@/lib/leads/model";
import { ATTENTION_LIMIT, detectorIds, detectorLabels, type AttentionItem, type Detector } from "./attention-model";

const HOUR = 3_600_000;
const moduleFor: Record<Detector, string> = { waiting_lead: "leads", unanswered_customer: "inbox", stalled_order: "orders" };
const prefix: Record<Detector, string> = { waiting_lead: "lead", unanswered_customer: "unanswered", stalled_order: "order" };
type Match = { id: string; since: string; number?: number };
type Result = { items: AttentionItem[]; count: number; retain: string[]; resolved: string[] };
export type DetectorRun = { kind: Detector; result?: Result; failed?: true };
export type EvidenceScope = {
  businessId: string; userId: string; slug: string; now?: number;
  /** Supplied only by the membership-checked service monitor, from its persisted checkpoint. */
  previous?: AttentionItem[];
};

function describe(kind: Detector, match: Match, base: string, now: number): AttentionItem {
  const order = kind === "stalled_order";
  const detail = kind === "waiting_lead" ? "Interesi është ende i ri pas afatit të ndjekjes."
    : order ? "Porosia pret prej më shumë se dy ditësh pa ndryshim."
    : "Mesazhi i fundit i klientit ende pret përgjigje brenda afatit 24-orësh.";
  return { id: prefix[kind] + ":" + match.id, kind, title: order ? "Porosia #" + match.number : detectorLabels[kind],
    detail, href: base + (order ? "/orders?order=" : "/inbox/") + encodeURIComponent(match.id),
    action: order ? "Hap porosinë" : "Hap bisedën", evidence: { objectId: match.id, since: match.since },
    severity: kind === "unanswered_customer" && Date.parse(match.since) + 24 * HOUR - now < 6 * HOUR ? "urgent" : "normal" };
}

/** Keyset pages never mistake PostgREST's response limit for the end of a tenant's evidence. */
async function pages<T extends { id: string }>(read: (after: string | undefined) => PromiseLike<{ data: T[] | null; error: unknown }>,
  consume: (rows: T[]) => void | Promise<void>) {
  let after: string | undefined;
  for (;;) {
    const { data, error } = await read(after);
    if (error || !data) throw Error("attention_read_failed");
    if (!data.length) return;
    await consume(data);
    after = data[data.length - 1].id;
    if (data.length < 100) return;
  }
}

// Matches the delivery predicate of inbox_row_signals. A queued or failed send is not a reply.
function qualifiesAsReply(message: {direction: string; source: string; delivery_status: string | null}) {
  return message.direction === "outbound" && (message.source === "agent" || message.source === "staff") &&
    (message.delivery_status === null || ["sent", "delivered", "read", "uncertain"].includes(message.delivery_status));
}

async function unanswered(db: SupabaseClient, scope: EvidenceScope, before: string, now: number, accept: (match: Match) => void) {
  const from = new Date(now - 24 * HOUR).toISOString();
  await pages<{id: string; status: string; last_inbound_at: string}>(after => {
    let query = db.from("conversations").select("id,status,last_inbound_at").eq("business_id", scope.businessId)
      .in("channel", ["instagram", "whatsapp"]).in("status", ["active", "paused"])
      .gt("last_inbound_at", from).lt("last_inbound_at", before);
    if (after) query = query.gt("id", after);
    return query.order("id").limit(100);
  }, async chats => {
    const ids = chats.map(chat => chat.id);
    const blocked = new Set<string>();
    const inbound = new Map<string, number>(), reply = new Map<string, number>();
    const states = await db.from("conversation_states").select("conversation_id,collected").eq("business_id", scope.businessId).in("conversation_id", ids);
    if (states.error || !states.data) throw Error("attention_state_unavailable");
    const paused = new Set(chats.filter(chat => chat.status === "paused").map(chat => chat.id));
    for (const { conversation_id, collected } of states.data) {
      if (paused.has(conversation_id) && (collected?.staffHandoff === true ||
          (collected?.visual?.status === "handoff" && !collected.visual.advisory))) blocked.add(conversation_id);
    }
    await Promise.all([
      pages<{id: string; conversation_id: string}>(after => {
        let query = db.from("knowledge_request_conversations").select("id,conversation_id").eq("business_id", scope.businessId)
          .in("conversation_id", ids).eq("status","waiting");
        if (after) query = query.gt("id", after);
        return query.order("id").limit(100);
      }, rows => { for (const row of rows) blocked.add(row.conversation_id); }),
      pages<{id: string; conversation_id: string; created_at: string; direction: string; source: string; delivery_status: string | null}>(after => {
        let query = db.from("messages").select("id,conversation_id,created_at,direction,source,delivery_status")
          .eq("business_id", scope.businessId).in("conversation_id", ids).gt("created_at", from);
        if (after) query = query.gt("id", after);
        return query.order("id").limit(100);
      }, rows => {
        for (const m of rows) {
          // Same qualifying deliveries as inbox_row_signals, including pre-delivery-status messages.
          const times = m.direction === "inbound" && m.source === "customer" ? inbound
            : qualifiesAsReply(m) ? reply : null;
          if (times) times.set(m.conversation_id, Math.max(times.get(m.conversation_id) ?? 0, Date.parse(m.created_at)));
        }
      }),
    ]);
    for (const [id, at] of inbound) if (!blocked.has(id) && at < Date.parse(before) && at > (reply.get(id) ?? 0))
      accept({ id, since: new Date(at).toISOString() });
  });
}

/** Losing visibility, aging out of the channel window or changing a threshold cannot establish
 * resolution. Read the previously observed objects that left the detector to confirm a transition. */
async function confirmedResolutions(db: SupabaseClient, businessId: string, kind: Detector, missing: AttentionItem[]) {
  const resolved = new Set<string>();
  for (let offset = 0; offset < missing.length; offset += 100) {
    const batch = missing.slice(offset, offset + 100);
    const observed = new Map(batch.filter(item => item.evidence).map(item => [item.evidence!.objectId, item]));
    const ids = [...observed.keys()];
    if (!ids.length) continue;
    if (kind === "unanswered_customer") {
      const since = new Date(Math.min(...batch.filter(item => item.evidence).map(item => Date.parse(item.evidence!.since)))).toISOString();
      await pages<{id: string; conversation_id: string; created_at: string; direction: string; source: string; delivery_status: string | null}>(after => {
        let query = db.from("messages").select("id,conversation_id,created_at,direction,source,delivery_status")
          .eq("business_id", businessId).in("conversation_id", ids).eq("direction", "outbound")
          .in("source", ["staff","agent"]).gte("created_at", since);
        if (after) query = query.gt("id", after);
        return query.order("id").limit(100);
      }, rows => {
        for (const row of rows) {
          const item = observed.get(row.conversation_id);
          if (item?.evidence && qualifiesAsReply(row) && Date.parse(row.created_at) >= Date.parse(item.evidence.since)) resolved.add(item.id);
        }
      });
    } else {
      const result = kind === "waiting_lead"
        ? await db.from("conversations").select("id,lead_status").eq("business_id", businessId).in("id", ids)
        : await db.from("orders").select("id,status,updated_at").eq("business_id", businessId).in("id", ids);
      if (result.error || !result.data) throw Error("attention_resolution_unavailable");
      for (const row of result.data) {
        const item = observed.get(row.id);
        if (!item?.evidence) continue;
        const changed = "lead_status" in row ? ["contacted","won","lost"].includes(row.lead_status)
          : !["submitted","confirmed"].includes(row.status) || Date.parse(row.updated_at) > Date.parse(item.evidence.since);
        if (changed) resolved.add(item.id);
      }
    }
  }
  return [...resolved];
}

async function detect(db: SupabaseClient, scope: EvidenceScope, kind: Detector, settings: unknown, now: number): Promise<Result> {
  const waiting = waitingLeadCriteria(settings, now);
  const previous = new Set((scope.previous ?? []).filter(item => item.kind === kind).map(item => item.id));
  const retain: string[] = [];
  const oldest: Match[] = [];
  let count = 0;
  function accept(match: Match) {
    count++;
    const id = prefix[kind] + ":" + match.id;
    if (previous.has(id)) retain.push(id);
    oldest.push(match);
    oldest.sort((a,b) => Date.parse(a.since) - Date.parse(b.since) || a.id.localeCompare(b.id));
    if (oldest.length > ATTENTION_LIMIT) oldest.pop();
  }
  if (kind === "unanswered_customer") await unanswered(db, scope, waiting.before, now, accept);
  else {
    const order = kind === "stalled_order";
    const query = () => order
      ? db.from("orders").select("id,updated_at,order_number", { count: "exact" }).eq("business_id", scope.businessId)
        .in("status", ["confirmed","submitted"]).lt("updated_at", new Date(now - 48 * HOUR).toISOString())
      : db.from("conversations").select("id,lead_at", { count: "exact" }).eq("business_id", scope.businessId)
        .eq("lead_status", waiting.status).lt("lead_at", waiting.before);
    const page = await query().order(order ? "updated_at" : "lead_at").order("id").limit(ATTENTION_LIMIT);
    if (page.error || !page.data || page.count === null) throw Error("attention_page_failed");
    count = page.count;
    for (const row of page.data) oldest.push("updated_at" in row
      ? { id: row.id, since: row.updated_at, number: row.order_number } : { id: row.id, since: row.lead_at });
    // Verify previously observed objects pushed off this page before inferring a resolution.
    if (count > oldest.length && previous.size) {
      const visible = new Set(oldest.map(row => row.id));
      const missing = (scope.previous ?? []).filter(item => item.kind === kind && item.evidence && !visible.has(item.evidence.objectId));
      for (let i = 0; i < missing.length; i += 100) {
        const rest = await query().in("id", missing.slice(i, i + 100).map(item => item.evidence!.objectId));
        if (rest.error || !rest.data) throw Error("attention_previous_unavailable");
        for (const match of rest.data) retain.push(prefix[kind] + ":" + match.id);
      }
    }
  }
  const items = oldest.map(match => describe(kind, match, "/b/" + encodeURIComponent(scope.slug), now));
  const present = new Set([...retain, ...items.map(item => item.id)]);
  const missing = (scope.previous ?? []).filter(item => item.kind === kind && !present.has(item.id));
  const resolved = await confirmedResolutions(db, scope.businessId, kind, missing);
  return { items, count, retain, resolved };
}

export async function readDetectors(db: SupabaseClient, scope: EvidenceScope) {
  const { data: business, error } = await db.from("businesses").select("attention_detectors,attention_detector_revision,lead_settings").eq("id", scope.businessId).maybeSingle();
  if (error || !business || !Array.isArray(business.attention_detectors) ||
      !Number.isSafeInteger(business.attention_detector_revision)) throw Error("attention_configuration_unavailable");
  const enabled = detectorIds.filter(kind => business.attention_detectors.includes(kind));
  const now = scope.now ?? Date.now();
  const runs: DetectorRun[] = [];
  for (const kind of enabled) {
    try {
      const permission = await db.rpc(scope.previous ? "business_module_allowed" : "current_user_module_allowed",
        { p_business: scope.businessId, p_module: moduleFor[kind] });
      if (permission.error || typeof permission.data !== "boolean") throw Error("attention_permission_unavailable");
      if (permission.data) runs.push({ kind, result: await detect(db, scope, kind, business.lead_settings, now) });
    } catch { runs.push({ kind, failed: true }); }
  }
  return { revision: business.attention_detector_revision as number, runs };
}
