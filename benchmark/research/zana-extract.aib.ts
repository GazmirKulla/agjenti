/**
 * I4 (research, prepared 2026-12-08; NOT RUN): extraction of production turns for the E2 counterfactual.
 * Methodology and the approvals it needs: docs/research/zana-extraction-plan.md.
 *
 *   AIB_EXTRACT=dry   aggregate counts per stratum only (no message text leaves the database).
 *   AIB_EXTRACT=export AIB_EXPORT_APPROVED=<the owner's approval reference> AIB_PRIVATE_DIR=<a folder outside the repository>
 *                     the anonymized cases, written only to AIB_PRIVATE_DIR. Refused without both.
 * Reads production with SELECT statements only (the /pg/query endpoint, service key from the environment); it never
 * writes, never calls a model and never sends anything to OpenAI. Sending the cases to a model is a separate approval (E2).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { it } from "vitest";
import { anonymizeConversation, type CaseMessage } from "@/lib/benchmark/anonymize";

const BUSINESS = process.env.AIB_EXTRACT_BUSINESS ?? "f18c5462-2fbd-4052-91ec-499d71c37207";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function select<T>(query: string): Promise<T[]> {
  if (!/^\s*(select|with)\b/i.test(query) || /;\s*\S/.test(query)) throw new Error("read-only single SELECT only");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("production read needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment");
  const response = await fetch(`${url}/pg/query`, { method: "POST", headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify({ query }) });
  if (!response.ok) throw new Error(`read failed ${response.status}`);
  return await response.json() as T[];
}

/** A turn = a customer message (or burst) that staff answered within 24 h; strata by lead reason and position in the chat. */
const TURNS = (business: string) => `
with inbound as (
  select m.id, m.conversation_id, m.created_at, m.body,
    lead(m.created_at) over (partition by m.conversation_id order by m.created_at) as next_at,
    lead(m.source) over (partition by m.conversation_id order by m.created_at) as next_source,
    row_number() over (partition by m.conversation_id order by m.created_at) as position, m.source
  from messages m where m.business_id = '${business}' and m.customer_deleted_at is null)
select i.id as message_id, i.conversation_id, i.created_at, i.position, coalesce(c.lead_status, 'none') as lead_status
from inbound i join conversations c on c.id = i.conversation_id
where i.source = 'customer' and i.next_source = 'staff' and i.next_at - i.created_at < interval '24 hours' and c.channel <> 'panel'`;

it.skipIf(!process.env.AIB_EXTRACT)("I4: production turn extraction", async () => {
  if (!UUID.test(BUSINESS)) throw new Error("AIB_EXTRACT_BUSINESS must be a business id");
  const mode = process.env.AIB_EXTRACT;
  if (mode === "dry") {
    const rows = await select<{ stratum: string; turns: number; conversations: number }>(
      `select case when position <= 2 then 'opening' else 'later' end || ':' || lead_status as stratum, count(*)::int as turns, count(distinct conversation_id)::int as conversations from (${TURNS(BUSINESS)}) t group by 1 order by 2 desc`);
    console.info(JSON.stringify(rows, null, 1));
    return;
  }
  if (mode !== "export") throw new Error("AIB_EXTRACT must be dry or export");
  const approval = process.env.AIB_EXPORT_APPROVED?.trim(), dir = process.env.AIB_PRIVATE_DIR?.trim();
  if (!approval || !dir) throw new Error("export refused: needs AIB_EXPORT_APPROVED (the owner's approval) and AIB_PRIVATE_DIR");
  const out = path.resolve(dir);
  if (out.startsWith(path.resolve(__dirname, "../.."))) throw new Error("export refused: AIB_PRIVATE_DIR must be outside the repository");
  const size = Math.min(200, Number(process.env.AIB_EXTRACT_SIZE ?? 120));
  // Stratified, seeded sample: equal share per stratum, then by a stable hash (reproducible without storing the choice).
  const sampled = await select<{ message_id: string; conversation_id: string; created_at: string }>(
    `select message_id, conversation_id, created_at from (select t.*, row_number() over (partition by case when position <= 2 then 'opening' else 'later' end || lead_status order by md5(message_id::text)) as k,
      count(*) over (partition by case when position <= 2 then 'opening' else 'later' end || lead_status) as n from (${TURNS(BUSINESS)}) t) s order by k, md5(message_id::text) limit ${size}`);
  const cases = [];
  for (const turn of sampled) {
    const history = await select<{ source: string; body: string | null; created_at: string }>(
      `select source, body, created_at from messages where conversation_id = '${turn.conversation_id}' and business_id = '${BUSINESS}' and customer_deleted_at is null order by created_at`);
    const at = Date.parse(turn.created_at);
    const before = history.filter(m => Date.parse(m.created_at) <= at);
    const reference = history.find(m => Date.parse(m.created_at) > at && m.source === "staff");
    const messages: CaseMessage[] = before.slice(-12).map(m => ({ from: m.source === "customer" ? "customer" : m.source === "staff" ? "staff" : "agent", text: m.body ?? "" }));
    const anonymized = anonymizeConversation([...messages, ...(reference ? [{ from: "staff" as const, text: reference.body ?? "" }] : [])]);
    // Context as of the turn: only knowledge and products not changed after it (their earlier versions are not stored).
    const knowledge = await select<{ title: string; body: string }>(`select title, body from knowledge_entries where business_id = '${BUSINESS}' and is_active and created_at <= '${turn.created_at}' and updated_at <= '${turn.created_at}'`);
    const changedLater = await select<{ n: number }>(`select count(*)::int as n from knowledge_entries where business_id = '${BUSINESS}' and created_at <= '${turn.created_at}' and updated_at > '${turn.created_at}'`);
    const products = await select<{ name: string; price_amount: number | null; currency: string | null; availability: string | null }>(`select name, price_amount, currency, availability from products where business_id = '${BUSINESS}' and created_at <= '${turn.created_at}' and updated_at <= '${turn.created_at}' and archived_at is null`);
    const productsChangedLater = await select<{ n: number }>(`select count(*)::int as n from products where business_id = '${BUSINESS}' and created_at <= '${turn.created_at}' and updated_at > '${turn.created_at}'`);
    cases.push({ at: turn.created_at.slice(0, 10), conversation: anonymized.messages.slice(0, reference ? -1 : undefined), reference: reference ? anonymized.messages.at(-1) : null,
      redactions: anonymized.redactions, context: { knowledge, products, knowledgeChangedLater: changedLater[0]?.n ?? 0, productsChangedLater: productsChangedLater[0]?.n ?? 0 } });
  }
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, `cases-${new Date().toISOString().slice(0, 10)}.json`), JSON.stringify({ approval, business: "anonymized", size: cases.length, cases }, null, 1));
  console.info(`exported ${cases.length} anonymized cases to ${out}`);
});
