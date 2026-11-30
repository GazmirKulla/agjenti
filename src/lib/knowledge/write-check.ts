import { createServiceSupabase } from "@/lib/supabase/service";
import type { PreviewLine } from "@/lib/agent-configuration/service";
import { recordSystem } from "@/lib/tracking/system-events";
import { compareWithActiveKnowledge, type CurrentMatch } from "./proposal-compare";

/** At most this many knowledge texts are compared in one change; each is one model call, run together. */
export const WRITE_CHECK_LIMIT = 3;

export type WriteCheck = { status: "none" | "clean" | "overlap" | "conflict" | "unavailable"; lines: PreviewLine[]; checked: number; skipped: number };
type Compare = typeof compareWithActiveKnowledge;

const short = (text: string, max = 160) => { const t = text.trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };
const isUuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value);

/** What the owner sees for one match: where the two disagree, or that they speak of the same thing. */
export function matchLine(title: string, match: CurrentMatch): PreviewLine {
  return { label: `Kontrolli · “${short(title, 60)}”`, before: `“${short(match.title, 60)}”: ${short(match.body)}`,
    after: match.differs ? `Thotë ndryshe: ${match.difference || "të dyja flasin për të njëjtën gjë, por nuk përputhen"}` : "Flet për të njëjtën gjë: mund të jetë dyfishim" };
}

/**
 * Before the owner confirms a configuration change: every knowledge text it creates or rewrites (and keeps in use) is
 * compared by meaning with the active knowledge, the rest of the change left out. Matches become lines of the same
 * review; nothing is blocked and nothing changes. When the comparison cannot run, the owner is told it did not.
 */
export async function checkKnowledgeWrites(businessId: string, changes: Record<string, unknown>[], compare: Compare = compareWithActiveKnowledge): Promise<WriteCheck> {
  const touched = changes.flatMap(change => isUuid(change.id) ? [change.id] : []);
  const saves = changes.filter(change => change.type === "knowledge.save" && change.is_active !== false
    && typeof change.title === "string" && typeof change.body === "string") as { id: string; title: string; body: string; expected?: string }[];
  if (!saves.length) return { status: "none", lines: [], checked: 0, skipped: 0 };
  const db = createServiceSupabase();
  // An edit that keeps the same text (only switched on, or saved again) needs no comparison.
  const edited = saves.filter(save => save.expected).map(save => save.id);
  const { data: before, error } = edited.length
    ? await db.from("knowledge_entries").select("id,title,body").eq("business_id", businessId).in("id", edited)
    : { data: [] as { id: string; title: string; body: string }[], error: null };
  if (error) return unavailable(businessId, saves.length);
  const changed = saves.filter(save => { const was = before?.find(row => row.id === save.id); return !was || was.title !== save.title || was.body !== save.body; });
  if (!changed.length) return { status: "none", lines: [], checked: 0, skipped: 0 };
  const others = await db.from("knowledge_entries").select("id").eq("business_id", businessId).eq("is_active", true)
    .not("id", "in", `(${touched.join(",") || "00000000-0000-0000-0000-000000000000"})`).limit(1);
  if (others.error) return unavailable(businessId, changed.length);
  if (!others.data?.length) return record(businessId, { status: "clean", lines: [], checked: changed.length, skipped: 0 });
  const checked = changed.slice(0, WRITE_CHECK_LIMIT), skipped = changed.length - checked.length;
  let results: { title: string; current: CurrentMatch[] }[];
  try { results = await Promise.all(checked.map(async save => ({ title: save.title, current: (await compare(businessId, save, touched)).current }))); }
  catch { return unavailable(businessId, changed.length); }
  const lines = results.flatMap(result => result.current.map(match => matchLine(result.title, match)));
  const status = results.some(r => r.current.some(m => m.differs)) ? "conflict" : lines.length ? "overlap" : "clean";
  return record(businessId, { status, lines, checked: checked.length, skipped });
}

async function unavailable(businessId: string, count: number) {
  return record(businessId, { status: "unavailable", lines: [], checked: 0, skipped: count });
}
async function record(businessId: string, check: WriteCheck) {
  if (check.status === "conflict") await recordSystem("assistant.knowledge_check", "conflict", { businessId });
  else if (check.status === "overlap") await recordSystem("assistant.knowledge_check", "overlap", { businessId });
  else if (check.status === "clean") await recordSystem("assistant.knowledge_check", "clean", { businessId });
  else if (check.status === "unavailable") await recordSystem("assistant.knowledge_check", "unavailable", { businessId });
  return check;
}

/** The sentence under the review, for each outcome. */
export function writeCheckNotice(check: WriteCheck) {
  const more = check.skipped && check.status !== "unavailable" ? ` U kontrolluan ${check.checked} njohuritë e para; të tjerat do t’i kontrollojë rishikimi i përditshëm.` : "";
  if (check.status === "conflict") return `Kontrolli gjeti njohuri që thonë ndryshe. Agjenti do t’i lexojë të dyja: ndrysho njërën ose fik atë që nuk vlen më para ose pas konfirmimit.${more}`;
  if (check.status === "overlap") return `Kontrolli gjeti njohuri për të njëjtën gjë; mund t’i bashkosh te Rishiko dhe riorganizo.${more}`;
  if (check.status === "unavailable") return "Kontrolli për kundërthënie nuk u krye tani (AI nuk u përgjigj). Ndryshimi mund të konfirmohet; rishikimi i përditshëm do ta kontrollojë.";
  if (check.status === "clean") return `Kontrolli nuk gjeti njohuri që bien ndesh me këtë.${more}`;
  return "";
}
