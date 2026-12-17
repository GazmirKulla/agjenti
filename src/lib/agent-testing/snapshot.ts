// The configuration of one business, made safe to copy into a test environment. Pure: rows in, snapshot out.
// Every column of every copied table is classified here. An unclassified column or table stops the export, so a
// future migration cannot leak a new field silently.
// Patterns below recognise formats (email, phone, URL, card, key). They do not interpret what a text means, and
// they cannot recognise a person's name: free text therefore needs a person's approval, bound to the content hash.
import { createHash } from "node:crypto";

export type Row = Record<string, unknown>;
export type Rows = Record<string, Row[]>;
/** id: the row's own id · ref: id of a row in another copied table · value: no text a person writes ·
 * text / json: sanitised · flow: a process or step of the published graph · code: opaque identifier of an outside system, replaced · null: not copied, with the reason. */
type Column = "id" | "value" | "text" | "json" | "code" | "owner" | "flow" | { ref: string } | { refs: string } | { drop: string; to?: unknown };
type Table = { columns: Record<string, Column>; where?: (row: Row, rows: Rows) => boolean; key?: string[]; /** Rows whose age decides which of them the agent uses: copied oldest first. */ oldestFirst?: string };

const drop = (reason: string, to: unknown = undefined): Column => ({ drop: reason, to });
const time = drop("timestamp: set by the test database");
const business: Column = { ref: "businesses" };

export const TABLES: Record<string, Table> = {
  businesses: { columns: {
    id: "id", name: "text", slug: drop("public address: the test business gets its own"), catalog_source: "value", auto_reply: "value", timezone: "value",
    created_at: time, updated_at: time, dashboard_profile: "json", allow_multiple_agents: "value", agent_collection_policy: "json", ai_reactions_enabled: "value",
    billing_user_id: drop("person: the synthetic owner"), model_tier: "value", item_kind: "value", item_plural: "text", item_singular: "text",
    instagram_username: drop("real account"), product_fields: "json", product_import_plans: drop("import history, not behaviour"), optional_customer_fields: "value",
    stock_settings: "json", selling: "json", agent_behavior: "json", logo_url: drop("remote file"), logo_source: drop("remote file"), logo_checked_at: drop("remote file"),
    public_profile: "json", public_profile_updated_at: time,
    attention_detectors: drop("background reading"), attention_detector_revision: drop("background reading"), attention_understanding: drop("background reading"),
    attention_auto_reading: drop("background reading"), attention_findings: drop("background reading"), proactive_actions: drop("background work"),
    action_continuations: drop("background work"), learning_reflection: drop("learning"), reference_context: "value", reference_vision: "value",
    message_corrections: "value", product_intro: "value", assistant_surfaces: drop("owner assistant"), assistant_analytics: drop("owner assistant"),
    // In production only: left by a removed feature. No migration creates it and no code names it.
    intelligence_profile: drop("removed feature, not read by the code"),
  } },
  ai_agents: { columns: { id: "id", business_id: business, name: "text", instructions: "text", is_active: "value", created_at: time, updated_at: time,
    communication: "json", configuration_revision: drop("counted by the database"), configuration_draft: drop("unpublished draft") } },
  knowledge_entries: { columns: { id: "id", business_id: business, title: "text", body: "text", intent_key: "value", workflow_step_keys: "value", is_active: "value",
    sort_order: "value", created_at: time, updated_at: time, format: "value", source: drop("provenance can name a conversation"), owner_edited_at: time, live_source: "json" } },
  booking_services: { columns: { id: "id", business_id: business, name: "text", duration_minutes: "value", buffer_minutes: "value", is_active: "value", created_at: time,
    description: "text", category: "text", price_amount: "value", currency: "value", price_mode: "value", booking_enabled: "value", hours: "json",
    knowledge_entry_id: { ref: "knowledge_entries" }, updated_at: time } },
  business_calendar_settings: { key: ["business_id"], columns: { business_id: business, timezone: "value", hours: "json", closed_dates: "json", confirmation_mode: "value",
    agent_booking_enabled: "value", updated_at: time } },
  catalogs: { columns: { id: "id", business_id: business, title: "text", source_type: "value", source_url: "text", storage_path: drop("stored file is not copied"),
    description: "text", index_metadata: drop("indexer internals", {}), metadata: drop("indexer internals", {}), ai_summary: "text", coverage: "text", use_when: "json",
    qualification_fields: "json", active: "value", index_status: "value", index_error: drop("indexer internals"), confirmed_at: "value", revision: "value",
    share_token: drop("secret link"), created_at: time, updated_at: time, last_indexed_at: time, agent_use: "value" } },
  catalog_sections: { columns: { id: "id", catalog_id: { ref: "catalogs" }, business_id: business, heading: "text", body: "text", page: "value", keywords: "json",
    embedding: "value", position: "value", context: "text", search_text: drop("generated column") } },
  payment_methods: { columns: { id: "id", business_id: business, kind: "value", label: "text", instructions: "text", is_active: "value", position: "value", created_at: time,
    updated_at: time, source: "value", external_id: "code" } },
  fulfillment_methods: { columns: { id: "id", business_id: business, kind: "value", label: "text", is_active: "value", position: "value", fee_mode: "value", flat_fee: "value",
    free_above: "value", eta: "text", notes: "text", customer_fields: "json", source: "value", created_at: time, updated_at: time, external_id: "code", fee_currency: "value", other_fees: "json", website_rates: "json" } },
  fulfillment_zones: { columns: { id: "id", method_id: { ref: "fulfillment_methods" }, business_id: business, label: "text", fee: "value", eta: "text", position: "value",
    is_fallback: "value", other_fees: "json", area: "text" } },
  fulfillment_method_payments: { key: ["method_id", "payment_method_id"], columns: { method_id: { ref: "fulfillment_methods" }, payment_method_id: { ref: "payment_methods" }, business_id: business } },
  products: { columns: { id: "id", business_id: business, name: "text", price_amount: "value", currency: "value", source: "value", external_id: "code", created_at: time,
    updated_at: time, description: "text", sku: "text", is_active: "value", image_url: "text", archived_at: "value", item_kind: "value", attributes: "json", availability: "value",
    price_mode: "value", price_max: "value", price_unit: "text", external_spec: "json", external_synced_at: "value", stock_mode: "value", stock_quantity: "value",
    agent_orders: "value", selling: "json", agent_order_review: drop("names the person who reviewed"), photos: "json", fulfillment_method_ids: { refs: "fulfillment_methods" }, other_prices: "json",
    intelligence_details: drop("removed feature, not read by the code"), stock_out_notified_at: drop("bookkeeping of the owner's out-of-stock notice, not behaviour") } },
  product_variants: { columns: { id: "id", business_id: business, product_id: { ref: "products" }, options: "json", sku: "text", price_amount: "value", is_active: "value",
    position: "value", created_at: time, updated_at: time, external_id: "code", stock_quantity: "value", other_prices: "json" } },
  business_action_settings: { key: ["business_id", "action_key"], columns: { business_id: business, action_key: "value", owner_allowed: "value", staff_allowed: "value",
    automation_allowed: "value", invitation_days: "value" } },
  business_automation_policies: { key: ["business_id"], columns: { business_id: business, local_orders: "value", revision: "value", authorized_by: "owner", updated_at: time } },
  // Only the version customers are served. Older versions and the draft are not what is being tested.
  visual_workflow_versions: { where: (row, rows) => (rows.visual_workflows ?? []).some(flow => flow.published_version_id === row.id),
    columns: { id: "id", business_id: business, graph: "json", created_by: "owner", created_at: time, automatic: "value" } },
  visual_workflows: { key: ["business_id"], columns: { business_id: business, draft: drop("unpublished draft: the published graph is used"), revision: "value",
    published_version_id: { ref: "visual_workflow_versions" }, enabled: "value", updated_by: "owner", updated_at: time } },
  // What the owner taught the agent. Only what it uses: switched on, and not tied to a process that is not published.
  agent_training_memories: { oldestFirst: "updated_at", where: (row, rows) => row.is_active === true && (!row.visual_flow_id || publishedFlows(rows).has(row.visual_flow_id)),
    columns: { id: "id", business_id: business, kind: "value", instruction: "text", customer_message: "text", desired_response: "text", visual_flow_id: "flow", visual_node_id: "flow",
      source: "value", is_active: "value", revision: drop("counted by the database"), created_by: "owner", updated_by: "owner", created_at: time, updated_at: time } },
};
const publishedFlows = (rows: Rows) => new Set((rows.visual_workflow_versions ?? []).filter(version => (rows.visual_workflows ?? []).some(flow => flow.published_version_id === version.id))
  .flatMap(version => ((version.graph as { flows?: { id?: unknown }[] } | null)?.flows ?? []).map(flow => flow.id as unknown)));

/** Tables that belong to a business and are never copied. A new one must be put here or in TABLES. */
export const NOT_COPIED: Record<string, string[]> = {
  "customers and their conversations": ["conversation_profiles", "conversation_referrals", "conversation_states", "conversations", "customer_message_changes", "customers",
    "message_reaction_operations", "message_reactions", "message_transport_parts", "message_transport_receipts", "messages", "reply_suggestions", "reference_readings", "workflow_inbound_queue",
    "process_event_receipts", "process_order_reviews", "product_interest_events"],
  "orders, bookings and stock history": ["booking_customer_messages", "bookings", "order_changes", "order_number_counters", "order_shipment_events", "order_shipments", "order_submissions",
    "orders", "stock_movements", "workflow_booking_changes", "workflow_booking_effects"],
  "accounts, credentials and outside connections": ["business_invitations", "business_member_invitations", "business_users", "courier_accounts", "google_calendar_connections",
    "instagram_connections", "integrations", "messaging_connections", "whatsapp_connections"],
  "billing, quotas and statistics": ["account_usage_alerts", "ai_budget_overrides", "ai_budget_reservations", "ai_usage_daily", "billing_payments", "business_billing", "business_usage",
    "capability_events", "message_allowance_reservations"],
  "learning and memory": ["agent_training_events", "business_learning_notes", "business_learning_runs", "conversation_training_messages",
    "conversation_training_sessions", "conversation_training_suggestions", "knowledge_request_continuations", "knowledge_request_conversations", "knowledge_requests"],
  "campaigns and notifications": ["marketing_campaign_recipients", "marketing_campaigns", "marketing_preference_events", "marketing_preferences", "marketing_settings",
    "mobile_notification_deliveries", "mobile_notification_events", "mobile_notification_preferences"],
  "owner assistant, audit trail and background work": ["action_executions", "agent_configuration_audit", "agent_configuration_requests", "agent_configuration_snapshots",
    "agent_configuration_versions", "agent_turns", "assistant_conversations", "assistant_visual_requests", "assistant_workflow_changes", "benchmark_failure_cases", "agent_test_snapshots", "agent_test_runs",
    "business_action_outcomes", "business_actions", "business_attention_episodes", "business_attention_events", "business_attention_feedback", "business_attention_finding_runs",
    "business_attention_findings", "business_attention_impressions", "business_attention_preferences", "business_attention_reading_claims", "business_attention_reading_feedback",
    "business_attention_understandings", "business_operation_plans", "business_operation_receipts", "fulfillment_revisions", "business_proposed_actions", "integration_logs", "knowledge_review_checks",
    "meta_data_deletion_requests", "visual_workflow_events"],
  "onboarding, discovery and import": ["business_discovery", "business_discovery_jobs", "business_intelligence", "business_intelligence_revisions", "business_intelligence_sources",
    "business_onboarding", "business_setup", "business_slug_aliases", "business_source_previews", "catalog_index_runs", "knowledge_live_reads", "product_import_receipts", "prospect_scans"],
};

/** Not copied although the agent's behaviour depends on them: their presence is reported with the snapshot. */
export const AFFECTS_AGENT: Record<string, string> = {
  integrations: "website connection: addresses and secret; a simulator takes its place",
};

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const ONLY_UUID = new RegExp(`^${UUID.source}$`, "i");
const isUuid = (value: unknown): value is string => typeof value === "string" && ONLY_UUID.test(value);
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
/** Same source id, same test id in every snapshot (so hashes are comparable); the source id cannot be read back. */
const testId = (id: string) => {
  const h = sha(`agjenti-agent-test:v1:${id.toLowerCase()}`);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
export class SnapshotRefused extends Error {
  readonly code: string;
  readonly at: string[];
  constructor(code: string, at: string[]) { super(`${code}: ${at.join(", ")}`); this.code = code; this.at = at; }
}

// A key has no safe replacement: its presence in configuration is itself the finding.
const SECRETS = [
  /\b(?:sk|pk|rk)[-_](?:live|test|proj|svcacct|ant)?[-_]?[A-Za-z0-9_-]{20,}/, /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/, /\bEAA[A-Za-z0-9]{30,}/, /\bIGQ?[A-Za-z0-9_-]{40,}/,
  /\bAIza[A-Za-z0-9_-]{30,}/, /\bya29\.[A-Za-z0-9_-]{20,}/, /\bgh[pousr]_[A-Za-z0-9]{30,}/, /\bsbp?_[A-Za-z0-9]{30,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\bBearer\s+[A-Za-z0-9._-]{20,}/i,
];
// Digits alone do not prove a card: one barcode in ten passes the same checksum. The number is replaced, not refused.
const CARD = /(?<![\d.-])\d(?:[ -]?\d){12,18}(?![\d.-])/g;
const luhn = (value: string) => [...value.replace(/\D/g, "")].reverse().reduce((sum, d, i) => sum + (i % 2 ? (Number(d) * 2 > 9 ? Number(d) * 2 - 9 : Number(d) * 2) : Number(d)), 0) % 10 === 0;
const IBAN = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,3})?\b/g;
const LINK = /(?:\b[a-z][a-z0-9+.-]{1,20}:\/\/|\bwww\.)[^\s"'<>()\[\]{}\\]+/gi;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)+/gi;
// Starts with + or 0, as phone numbers are written; a price, a year or a measure does not.
const PHONE = /(?<![\w.,-])(?:\+|0)\d(?:[ ./()-]{0,2}\d){6,13}(?![\w-])/g;
// "09.30-17.30", "05.01.2027" and a stored timestamp have the digits of a phone number and are facts, not contacts.
const CLOCK = String.raw`(?:[01]?\d|2[0-3])[.:][0-5]\d`, DATE = String.raw`(?:0?[1-9]|[12]\d|3[01])[./-](?:0?[1-9]|1[0-2])[./-](?:19|20)\d\d`;
const WHEN = new RegExp(`^(?:${DATE}|${CLOCK})(?: ?[-/ ] ?(?:${DATE}|${CLOCK}))*$`);
const TIMESTAMP = /(\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d(?::?\d\d)?)?)/;
const replacePhones = (value: string, replace: (phone: string) => string) => value.split(TIMESTAMP)
  .map((part, i) => i % 2 ? part : part.replace(PHONE, match => WHEN.test(match) ? match : replace(match))).join("");
// Reserved names (RFC 2606): nothing can ever be sent to or fetched from them.
const SAFE_LINK = /^https:\/\/snapshot\.invalid\/\d+$/;
const SAFE_EMAIL = /^contact-\d+@snapshot\.invalid$/;
const SAFE_PHONE = /^\+000 \d{8}$/;
const SAFE_IBAN = "IBAN-TEST";

/** Outside links, which are replaced whole: a page address can hold "sk-" and a long name. */
const findSecret = (value: string) => { const text = value.replace(LINK, " "); return SECRETS.some(pattern => pattern.test(text)); };
const findCard = (value: string) => [...value.matchAll(CARD)].some(match => luhn(match[0]));
/** Without what this module itself wrote: about one random id in 400 has digits that pass for a card number. */
const withoutOwn = (value: string) => value.replace(UUID, "|").replace(/https:\/\/snapshot\.invalid\/\d+|contact-\d+@snapshot\.invalid|\+000 \d{8}|number-\d+/g, "|");
/** Replacements are numbered in order of appearance. A hash of a phone number could be reversed by trying them all. */
class Replacements {
  private readonly seen = new Map<string, number>();
  private number(kind: string, value: string) {
    const key = `${kind} ${value}`;
    if (!this.seen.has(key)) this.seen.set(key, this.seen.size + 1);
    return this.seen.get(key)!;
  }
  code(value: unknown) { return `test-${this.number("code", String(value))}`; }
  text(value: string): string {
    const text = value
      .replace(LINK, link => `https://snapshot.invalid/${this.number("link", link)}`)
      .replace(EMAIL, email => `contact-${this.number("email", email.toLowerCase())}@snapshot.invalid`)
      .replace(IBAN, SAFE_IBAN)
      .replace(CARD, digits => luhn(digits) ? `number-${this.number("card", digits.replace(/\D/g, ""))}` : digits);
    return replacePhones(text, phone => `+000 ${String(this.number("phone", phone.replace(/\D/g, ""))).padStart(8, "0")}`);
  }
}
const hasPersonalFormat = (value: string) => new Replacements().text(value) !== value;

/** Every string of a document, keys included. Numbers are not text: an embedding is not a phone number. */
function strings(node: unknown): string[] {
  if (typeof node === "string") return [node];
  if (Array.isArray(node)) return node.flatMap(strings);
  return node && typeof node === "object" ? Object.entries(node).flatMap(([key, child]) => [key, ...strings(child)]) : [];
}

/** The model each kind of AI work uses for this business now (src/lib/ai/model-choice.ts). */
export type Models = Record<"customer" | "assistant" | "utility", string>;
export type Snapshot = {
  version: 1; hash: string; businessId: string; tables: Rows;
  /** Absent in a copy made before the models were copied, or from a database without the panel. */
  models?: Models;
  /** Text a person wrote. Formats are sanitised; names and private facts can only be seen by a reader. */
  freeText: { at: string; text: string }[];
  /** What the test does not have, so a report can say so instead of blaming the agent. */
  omitted: { at: string; reason: string }[];
};
/** Placeholder for every person who owned or published something; the import puts the synthetic owner there. */
export const OWNER = "00000000-0000-4000-8000-00000000000a";

/** Key order in JSON columns is not meaningful and PostgreSQL does not keep it. */
export function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => [k, canonical(v)]));
  return value;
}
const rowKey = (table: string, row: Row) => (TABLES[table].key ?? ["id"]).map(column => String(row[column])).join("/");

/** `columns` is the source's real shape (table → column names), read together with the rows. */
export function buildSnapshot(businessId: string, source: Rows, columns: Record<string, string[]>, notCopied: Record<string, number> = {}, models?: Models): Snapshot {
  const refused = (code: string, at: string[]) => { if (at.length) throw new SnapshotRefused(code, [...new Set(at)].slice(0, 20)); };
  refused("unclassified_column", Object.entries(TABLES).flatMap(([table, spec]) => (columns[table] ?? []).filter(column => !(column in spec.columns)).map(column => `${table}.${column}`)));
  refused("missing_table", Object.keys(TABLES).filter(table => !columns[table]?.length));
  refused("unexpected_table", Object.keys(source).filter(table => !(table in TABLES)));
  if (source.businesses?.length !== 1 || source.businesses[0].id !== businessId) refused("business_not_unique", ["businesses"]);

  const rows: Rows = Object.fromEntries(Object.entries(TABLES).map(([table, spec]) => [table, (source[table] ?? []).filter(row => !spec.where || spec.where(row, source))]));
  // A row of another business in the input means the reader's filter is wrong: nothing of it may pass.
  refused("foreign_row", Object.entries(rows).flatMap(([table, list]) => list.filter(row => "business_id" in TABLES[table].columns && row.business_id !== businessId).map(() => table)));
  const ids = new Map(Object.entries(rows).flatMap(([table, list]) => list.filter(row => isUuid(row.id)).map(row => [row.id as string, table] as const)));

  const secrets: string[] = [], dangling: string[] = [], invalid: string[] = [];
  const freeText: Snapshot["freeText"] = [];
  const replacements = new Replacements();
  const omitted = new Map(Object.entries(AFFECTS_AGENT).filter(([table]) => notCopied[table]).map(([table, reason]) => [`${table} (${notCopied[table]})`, reason]));

  const ref = (value: unknown, table: string, at: string) => {
    if (value === null || value === undefined) return null;
    if (!isUuid(value) || ids.get(value) !== table) { dangling.push(at); return null; }
    return testId(value);
  };
  const text = (value: unknown, at: string) => {
    if (value === null || value === undefined) return null;
    if (typeof value !== "string") { invalid.push(at); return null; }
    if (findSecret(value)) { secrets.push(at); return null; }
    const clean = replacements.text(value);
    if (clean.trim()) freeText.push({ at, text: clean });
    return clean;
  };
  // Inside JSON an id may point to a copied row, or be defined by the document itself (a workflow's own nodes).
  // Any other id points to something the test does not have.
  const json = (value: unknown, at: string) => {
    const own = new Set<string>();
    const collect = (node: unknown): void => {
      if (Array.isArray(node)) node.forEach(collect);
      else if (node && typeof node === "object") for (const [key, child] of Object.entries(node)) { if (key === "id" && isUuid(child)) own.add(child); collect(child); }
    };
    collect(value);
    const string = (raw: string, where: string) => {
      if (ONLY_UUID.test(raw)) {
        if (!ids.has(raw) && !own.has(raw)) dangling.push(where);
        return testId(raw);
      }
      if (findSecret(raw)) { secrets.push(where); return ""; }
      // Ids embedded in a longer string (an edge named "<node>-next") keep matching the node they name.
      // Ids inside a link go with the link, which is replaced whole: they are a stored file's address, not a reference.
      const links = [...raw.matchAll(LINK)].map(match => [match.index, match.index + match[0].length]);
      let out = "", last = 0;
      for (const match of raw.matchAll(UUID)) {
        if (links.some(([start, end]) => match.index >= start && match.index < end)) continue;
        if (!ids.has(match[0]) && !own.has(match[0])) dangling.push(where);
        out += replacements.text(raw.slice(last, match.index)) + testId(match[0]);
        last = match.index + match[0].length;
      }
      out += replacements.text(raw.slice(last));
      if (/\s/.test(out)) freeText.push({ at: where, text: out });
      return out;
    };
    const walk = (node: unknown, where: string): unknown => typeof node === "string" ? string(node, where)
      : Array.isArray(node) ? node.map((child, i) => walk(child, `${where}[${i}]`))
      : node && typeof node === "object" ? Object.fromEntries(Object.entries(node).map(([key, child]) => [string(key, `${where}.{key}`), walk(child, `${where}.${key}`)]))
      : node;
    return walk(value, at);
  };

  const tables: Rows = {};
  for (const [table, spec] of Object.entries(TABLES)) {
    // Sorted first: the numbering must not depend on the order the database returned the rows in.
    const safe = (row: Row) => rowKey(table, row).replace(UUID, id => testId(id));
    const age = (row: Row) => spec.oldestFirst ? String(row[spec.oldestFirst] ?? "") : "";
    tables[table] = [...rows[table]].sort((a, b) => age(a).localeCompare(age(b)) || (safe(a) < safe(b) ? -1 : 1)).map(row => {
      const safeKey = safe(row);
      const out: Row = {};
      for (const [column, kind] of Object.entries(spec.columns)) {
        const value = row[column], at = `${table}/${safeKey}.${column}`;
        if (kind === "id") { if (isUuid(value)) out[column] = testId(value); else invalid.push(at); }
        else if (kind === "owner") out[column] = value == null ? null : OWNER;
        else if (kind === "text") out[column] = text(value, at);
        else if (kind === "json") out[column] = json(value ?? null, at);
        else if (kind === "flow") { if (value != null && (typeof value !== "string" || hasPersonalFormat(value))) invalid.push(at); else out[column] = isUuid(value) ? testId(value) : value ?? null; }
        else if (kind === "code") out[column] = value == null ? null : replacements.code(value);
        else if (kind === "value") {
          // Declared free of personal text; proven here, so a wrong classification is caught and not copied.
          if (strings(value).some(raw => hasPersonalFormat(raw) || findSecret(raw) || new RegExp(UUID.source, "i").test(raw))) invalid.push(at);
          else out[column] = value ?? null;
        }
        else if ("ref" in kind) out[column] = ref(value, kind.ref, at);
        else if ("refs" in kind) out[column] = Array.isArray(value) ? value.map((id, i) => ref(id, kind.refs, `${at}[${i}]`)) : null;
        else {
          if (kind.to !== undefined) out[column] = kind.to;
          if (kind !== time && value != null && JSON.stringify(value) !== "{}" && JSON.stringify(value) !== "[]" && value !== false) omitted.set(`${table}.${column}`, kind.drop);
        }
      }
      return out;
    });
  }
  refused("secret_found", secrets);
  refused("dangling_reference", dangling);
  refused("unsafe_value", invalid);

  const snapshot: Snapshot = { version: 1, hash: "", businessId: testId(businessId), tables, ...(models ? { models } : {}), freeText, omitted: [...omitted].map(([at, reason]) => ({ at, reason })) };
  verifySnapshot(snapshot, [...ids.keys()]);
  return { ...snapshot, hash: snapshotHash(snapshot) };
}

export const snapshotHash = (snapshot: Pick<Snapshot, "version" | "tables" | "models">) => sha(JSON.stringify(canonical({ version: snapshot.version, tables: snapshot.tables, ...(snapshot.models ? { models: snapshot.models } : {}) })));

/** Where the test still differs from the agent customers write to, for the person who starts it. Codes; the panel has the words. */
export type Difference = "website" | "documents" | "live_values" | "photos" | "history" | "models_unknown";
export function differences(snapshot: Pick<Snapshot, "tables" | "models" | "omitted">): Difference[] {
  const some = (table: string, test: (row: Row) => boolean) => (snapshot.tables[table] ?? []).some(test);
  return ["history", ...(snapshot.models ? [] : ["models_unknown" as const]), ...(snapshot.omitted.some(item => item.at.startsWith("integrations")) ? ["website" as const] : []),
    ...(snapshot.omitted.some(item => item.at === "catalogs.storage_path") ? ["documents" as const] : []), ...(some("knowledge_entries", row => row.live_source != null) ? ["live_values" as const] : []),
    ...(some("products", row => Boolean(row.image_url) || Array.isArray(row.photos) && row.photos.length > 0) ? ["photos" as const] : [])];
}

/** A second, independent look at the finished document: it does not trust how each column was classified. */
export function verifySnapshot(snapshot: Snapshot, sourceIds: string[] = []) {
  const all = strings([snapshot.tables, snapshot.freeText.map(item => item.text)]);
  const found: string[] = [];
  for (const [name, pattern, safe] of [["link", LINK, SAFE_LINK], ["email", EMAIL, SAFE_EMAIL], ["iban", IBAN, null]] as const)
    if (all.some(value => [...value.matchAll(pattern)].some(match => !safe?.test(match[0])))) found.push(name);
  if (all.some(value => replacePhones(value, phone => SAFE_PHONE.test(phone) ? phone : "") !== value)) found.push("phone");
  if (all.some(findSecret)) found.push("secret");
  if (all.some(value => findCard(withoutOwn(value)))) found.push("card");
  const lower = all.join("\n").toLowerCase();
  if (sourceIds.some(id => lower.includes(id.toLowerCase()))) found.push("source_id");
  if (found.length) throw new SnapshotRefused("sanitisation_unverified", found);
}

/** A reader approved exactly this content. Any change to the business's configuration needs a new reading. */
export function assertApproved(snapshot: Snapshot, approvedHash: string | null) {
  if (snapshotHash(snapshot) !== snapshot.hash) throw new SnapshotRefused("snapshot_altered", ["hash"]);
  if (snapshot.freeText.length && approvedHash !== snapshot.hash) throw new SnapshotRefused("snapshot_review_required", [`${snapshot.freeText.length} free-text fields`]);
}
