import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ inserts: [] as {table: string; row: Record<string, unknown>}[], user: vi.fn(), access: vi.fn(), rpc: vi.fn(), from: vi.fn(), reads: [] as {table: string; filters: [string,unknown][]}[], data: {} as Record<string, unknown>, fail: "" }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => ({ auth: {getUser:m.user}, rpc:m.rpc, from:m.from }) }));
vi.mock("@/lib/tenant/access", () => ({ requireBusinessAccess:m.access }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from:m.from }) }));
import { attentionFingerprint, loadAttention, recordAttentionFeedback, recordShown } from "./attention";
beforeEach(() => {
  vi.clearAllMocks(); m.reads=[]; m.inserts=[]; m.data={businesses:{attention_detectors:[],attention_detector_revision:0},business_users:{user_id:"owner"}}; m.fail="";
  m.user.mockResolvedValue({data:{user:{id:"owner"}},error:null});
  m.access.mockResolvedValue({business:{id:"tenant",slug:"canonical"}});
  m.rpc.mockResolvedValue({data:true,error:null});
  m.from.mockImplementation((table:string) => {
    const filters:[string,unknown][]=[];m.reads.push({table,filters});
    const result=()=>({data:table==="latest_attention_feedback" ? (m.data[table] as Record<string, unknown>[] ?? []).filter(row => filters.every(([key,value]) => !(key in row) || row[key] === value)) : m.data[table]??null,count:(m.data[`${table}#count`] as number|undefined)??0,error: m.fail===table ? {message:"unavailable"}:null});
    const q={insert:async(row:Record<string,unknown>)=>{m.inserts.push({table,row});return {error:m.fail===table?{message:"unavailable"}:null};},select:()=>q,eq:(key:string,value:unknown)=>{filters.push([key,value]);return q;},in:()=>q,is:()=>q,gt:()=>q,order:()=>q,limit:()=>q,or:()=>q,
      maybeSingle:async()=>result(),single:async()=>result(),then:(resolve:(r:unknown)=>unknown)=>Promise.resolve(result()).then(resolve)};
    return q;
  });
});
it("rejects missing sessions and foreign businesses before source reads", async () => {
  m.user.mockResolvedValue({data:{user:null},error:null});
  await expect(loadAttention("foreign")).rejects.toMatchObject({status:401});
  expect(m.from).not.toHaveBeenCalled();
  m.user.mockResolvedValue({data:{user:{id:"owner"}},error:null});m.access.mockResolvedValue(null);
  await expect(loadAttention("foreign")).rejects.toMatchObject({status:403});expect(m.from).not.toHaveBeenCalled();
});
it("tracks only the user's latest private plan and clears it when closed", async () => {
  m.data.assistant_conversations=[{id:"chat",title:"Shërbimi",plan_revision:3}];
  m.data.assistant_plan_snapshots={snapshot:{version:1,preview:{title:"Shto",fields:[]}}};
  const result=await loadAttention("alias");
  expect(result.items).toHaveLength(1);expect(result.items[0].conversationId).toBe("chat");
  expect(m.reads.find(r=>r.table==="assistant_conversations")?.filters).toEqual(expect.arrayContaining([["business_id","tenant"],["owner_user_id","owner"]]));
  expect(m.reads.find(r=>r.table==="assistant_plan_snapshots")?.filters).toContainEqual(["revision",3]);
  m.data.assistant_plan_snapshots={snapshot:{version:1,request:"",message:"Closed"}};
  expect((await loadAttention("alias")).items).toHaveLength(0);
});
it("reports unavailable sources rather than claiming there are no problems", async () => {
  m.fail="bookings";
  expect((await loadAttention("alias")).unavailable).toContain("Sinkronizimi i rezervimeve");
});
it("discards results if membership is revoked during the reads", async () => {
  m.rpc.mockResolvedValue({data:false,error:null});
  await expect(loadAttention("alias")).rejects.toMatchObject({status:403});
});

const syncItem = { title: "2 rezervime me gabim sinkronizimi", detail: "Rezervimet ekzistojnë. Kontrollo lidhjen dhe sinkronizimin; mos i krijo sërish." };
const withSyncErrors = () => { m.data["bookings#count"] = 2; };

it("hides an item the owner dismissed while it is unchanged, and shows it again once it changes", async () => {
  withSyncErrors();
  m.data.latest_attention_feedback = [{ source_id: "booking:sync", state: "dismissed", fingerprint: attentionFingerprint(syncItem), snoozed_until: null, created_at: "2026-12-04T10:00:00Z" }];
  expect((await loadAttention("alias")).items.map(item => item.id)).not.toContain("booking:sync");
  expect(m.reads.find(r => r.table === "latest_attention_feedback")?.filters).toEqual(expect.arrayContaining([["business_id", "tenant"], ["user_id", "owner"]]));
  m.data.latest_attention_feedback = [{ source_id: "booking:sync", state: "dismissed", fingerprint: attentionFingerprint({ ...syncItem, title: "1 rezervim me gabim sinkronizimi" }), snoozed_until: null, created_at: "2026-12-04T10:00:00Z" }];
  expect((await loadAttention("alias")).items.map(item => item.id)).toContain("booking:sync");
});

it("records the owner's choice with the kind and fingerprint read from the current evidence", async () => {
  withSyncErrors();
  await recordAttentionFeedback("alias", "booking:sync", { state: "dismissed", reason: "incorrect" });
  expect(m.inserts).toEqual([{ table: "business_attention_feedback", row: expect.objectContaining({ business_id: "tenant", user_id: "owner", source_id: "booking:sync",
    kind: "booking_sync", state: "dismissed", reason: "incorrect", fingerprint: attentionFingerprint(syncItem), snoozed_until: null }) }]);
  await recordAttentionFeedback("alias", "booking:sync", { state: "snoozed" });
  expect(Date.parse(String(m.inserts[1].row.snoozed_until))).toBeGreaterThan(Date.now() + 23 * 3600_000);
});

it("refuses a choice for an item the business does not have now, and for another business", async () => {
  await expect(recordAttentionFeedback("alias", "booking:sync", { state: "useful" })).rejects.toMatchObject({ status: 409 });
  m.access.mockResolvedValue(null);
  await expect(recordAttentionFeedback("foreign", "booking:sync", { state: "useful" })).rejects.toMatchObject({ status: 403 });
  expect(m.inserts).toEqual([]);
});

// The daily check (SQL) and Kreu (TypeScript) must compute the same fingerprint, or a dismissed item comes back as a
// notice. The expected values were computed by Postgres in production on 4 Dec with the SQL expression below.
it("computes the same fingerprint as the SQL daily check", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  for (const [title, detail, postgres] of [
    ["2 rezervime me gabim sinkronizimi", "Rezervimet ekzistojnë. Kontrollo lidhjen dhe sinkronizimin; mos i krijo sërish.", "a0fe2f7fb501e133213671528459b72f"],
    ["Proces me ndryshime të papublikuara", "", "59c2303a6e0dffdb1ed176366409f0f5"],
    ["Pyetje “në thonjëza” — 😊", "rreshti 1\nrreshti 2", "522c206e692261d267733a2d083f9881"],
  ]) expect(attentionFingerprint({ title, detail })).toBe(postgres);
  // The latest definition of record_attention_check uses that expression for every item it fingerprints.
  const latest = readdirSync("supabase/migrations").filter(name => name.endsWith(".sql")).sort().reverse()
    .map(name => readFileSync(`supabase/migrations/${name}`, "utf8").replace(/--[^\n]*/g, "")).find(sql => sql.includes("function public.record_attention_check"))!;
  expect(latest).toContain("then md5(item->>'id')");
  expect(latest).toContain("public.attention_item_fingerprint(prior)=fp");
  expect(latest).toContain("fp:=public.attention_item_fingerprint(item)");
  expect(latest).toContain("public.attention_item_fingerprint(previous),'evidence'");
  const calls = latest.replace("md5(item->>'id')", "").split("md5(").length - 1;
  const canonical = [...latest.matchAll(/md5\(coalesce\((item|previous)->>'title', ''\) \|\| E'\\n' \|\| coalesce\(\1->>'detail', ''\)\)/g)].length;
  expect(calls).toBeGreaterThan(0);
  expect(canonical, "every md5( in record_attention_check is the fingerprint expression").toBe(calls);
});

it("Home sees a monitored recurrence after the SQL evidence resolved the original dismissal", async () => {
  withSyncErrors();
  const common = { business_id: "tenant", user_id: "owner", source_id: "booking:sync",
    fingerprint: attentionFingerprint(syncItem), snoozed_until: null };
  m.data.latest_attention_feedback = [
    { ...common, state: "resolved", origin: "evidence", created_at: "2026-12-04T12:00:00Z" },
    { ...common, state: "dismissed", origin: "owner", created_at: "2026-12-04T10:00:00Z" },
  ];
  expect((await loadAttention("alias")).items.map(item => item.id)).toContain("booking:sync");
});

it("keeps detector notice identity when the same object's title, detail, urgency or navigation changes", () => {
  const item = { id: "unanswered:17", kind: "unanswered_customer" as const, title: "Pa përgjigje", detail: "Pritje", href: "/inbox/17", action: "Hap" };
  expect(attentionFingerprint(item)).toBe(attentionFingerprint({ ...item, title: "Waiting customer", detail: "Waiting" }));
  expect(attentionFingerprint(item)).not.toBe(attentionFingerprint({ ...item, id: "unanswered:18" }));
});

it("keeps an unreadable detector configuration distinct from an empty allowlist", async () => {
  m.data.businesses = null;
  expect((await loadAttention("alias")).unavailable).toContain("Cilësimet e ndjekjes");
});

// A platform admin can open any business, but the pilot measures its members' choices (4 Dec: an admin's dismissal on a
// business they were not a member of was counted in the pilot metrics).
it("shows the list to a non-member admin but records no choice or impression of theirs", async () => {
  withSyncErrors();
  m.data.business_users = null;
  const snapshot = await loadAttention("alias");
  expect(snapshot.items.map(item => item.id)).toContain("booking:sync");
  expect(snapshot.canGiveFeedback).toBe(false);
  await expect(recordAttentionFeedback("alias", "booking:sync", { state: "dismissed", reason: "not_important" })).rejects.toMatchObject({ status: 403 });
  await recordShown("alias", ["booking:sync"], new Request("https://agjenti.test"));
  expect(m.inserts).toEqual([]);
  expect(m.reads.find(r => r.table === "business_users")?.filters).toEqual([["business_id", "tenant"], ["user_id", "owner"]]);
  m.data.business_users = { user_id: "owner" };
  expect((await loadAttention("alias")).canGiveFeedback).toBe(true);
});

it("does not treat an unreadable membership as either answer", async () => {
  withSyncErrors();
  m.fail = "business_users";
  await expect(loadAttention("alias")).rejects.toMatchObject({ status: 503 });
  await expect(recordAttentionFeedback("alias", "booking:sync", { state: "useful" })).rejects.toMatchObject({ status: 503 });
  expect(m.inserts).toEqual([]);
});
