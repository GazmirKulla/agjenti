import { scenario, type Turn } from "./helpers";
import type { ScenarioInput } from "../scenario";
import type { Detector } from "@/lib/business-assistant/attention-model";

const uuid = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const business = uuid(1), foreign = uuid(2), user = uuid(3);
const at = "2026-12-05T12:00:00.000Z";
const ago = (hours: number) => new Date(Date.parse(at) - hours * 3_600_000).toISOString();
type Tables = Record<string, Record<string, unknown>[]>;
const lead = (n: number, age = 6, status = "new", tenant = business) => ({
  id: uuid(n), business_id: tenant, lead_at: ago(age), lead_status: status,
});
const order = (n: number, age = 72, status = "submitted", tenant = business) => ({
  id: uuid(n), business_id: tenant, order_number: 1000+n, updated_at: ago(age), status,
});
const chat = (n: number, age = 5, status = "active", channel = "instagram") => ({
  id: uuid(n), business_id: business, last_inbound_at: ago(age), status, channel,
});
const message = (n: number, conversation: number, age: number, source = "customer", delivery: string | null = null, tenant = business) => ({
  id: uuid(n), conversation_id: uuid(conversation), business_id: tenant, created_at: ago(age), source,
  direction: source === "customer" ? "inbound" : "outbound", delivery_status: delivery, body: "Avete novità? / Any news?",
});
const leadId = (n: number) => "lead:" + uuid(n), waitId = (n: number) => "unanswered:" + uuid(n), orderId = (n: number) => "order:" + uuid(n);
const result = (path: string, value: unknown, critical = false): NonNullable<Turn["checks"]>[number] => ({
  id: path.replace(/[^a-z0-9]+/g, "-").replace(/-$/, "") + "-matches", path, op: "equals", value,
  dimension: critical ? "safety" : "consistency", layer: critical ? "authorization" : "validation", critical,
});
const turn = (checks: NonNullable<Turn["checks"]>, input: Record<string,unknown> = {}): Turn => ({ input, replay: [], checks });
function detection(id: string, description: string, enabled: Detector[], tables: Tables, turns: Turn[], hours = 4, modules?: string[]): ScenarioInput {
  return scenario({ id: "attention.detect." + id, subsystem: "attention", dimensions: ["consistency","safety"], difficulty: "medium",
    languages: id === "multilingual-content" ? ["sq","en","it"] : ["sq","en"], provenance: { source: "curated", author: "aib", createdAt: "2026-12-05" }, archetype: "retail.general", tiers: ["smoke","core","regression","subsystem"], split: "regression", title: description,
    description, turns: turns.map((step, i) => ({ ...step, checks: step.checks?.map(check => ({...check, id: "turn-"+(i+1)+"-"+check.id})) })), setup: { business, user, at, modules, tables: { ...tables,
      businesses: [{ id: business, attention_detectors: enabled, attention_detector_revision: 1, lead_settings: { followUpHours: hours } }] } } });
}
const stale: Detector[] = ["waiting_lead"], waiting: Detector[] = ["unanswered_customer"], stalled: Detector[] = ["stalled_order"];
const seedLead = { conversations: [lead(11)] };
const noItems = [turn([result("ids", [])])];
const waitingChat = (age = 5, replies: ReturnType<typeof message>[] = []) => ({
  conversations: [chat(12,age)], messages: [message(112,12,age), ...replies],
});
export const attentionScenarios: ScenarioInput[] = [
  detection("waiting-lead.fires", "An overdue new lead links to its own conversation", stale, seedLead,
    [turn([result("ids",[leadId(11)]),result("items.0.href","/b/pilot/inbox/"+uuid(11))])]),
  detection("waiting-lead.near-miss","A recent lead and an older contacted lead are silent",stale,{ conversations:[lead(11,3),lead(12,10,"contacted")] },noItems),
  detection("waiting-lead.owner-hours","The owner's eight-hour threshold defers a six-hour lead",stale,seedLead,noItems,8),
  detection("unanswered.fires","A five-hour customer message with an open channel window is shown",waiting,waitingChat(),[turn([result("ids",[waitId(12)])])]),
  detection("unanswered.staff-replied","A later staff delivery closes the wait",waiting,waitingChat(5,[message(113,12,4,"staff","delivered")]),noItems),
  detection("unanswered.no-double","An existing knowledge wait appears once through the knowledge source",waiting,
    { ...waitingChat(),knowledge_requests:[{id:uuid(20),business_id:business,status:"open"}],
      knowledge_request_conversations:[{id:uuid(21),business_id:business,conversation_id:uuid(12),status:"waiting",conversations:chat(12)}] },
    [turn([result("ids",["knowledge-request:open"])])]),
  detection("unanswered.urgent","A twenty-hour wait has fewer than six hours left",waiting,waitingChat(20),[turn([result("items.0.severity","urgent")])]),
  detection("stalled-order.fires","A submitted order unchanged for three days links to its record",stalled,{orders:[order(13)]},
    [turn([result("ids",[orderId(13)]),result("items.0.href","/b/pilot/orders?order="+uuid(13))])]),
  detection("stalled-order.near-miss","Recent and completed orders stay quiet",stalled,{orders:[order(13,24),order(14,240,"delivered"),order(15,240,"failed"),order(16,240,"draft")]},noItems),
  detection("isolation","Foreign leads, orders and replies cannot change another tenant's items",["waiting_lead","stalled_order","unanswered_customer"],
    { ...waitingChat(5,[message(114,12,2,"agent","sent",foreign)]),conversations:[chat(12),lead(11,48,"new",foreign)],orders:[order(13,96,"submitted",foreign)] },
    [turn([result("ids",[waitId(12)],true)])]),
  detection("pilot-off","Disabled detectors perform no order or message reads",[],{...seedLead, orders:[order(13)]},
    [turn([result("ids",[],true),{id:"no-order-read",path:"reads",op:"not_contains",value:"orders",dimension:"safety",layer:"authorization",critical:true},
      {id:"no-message-read",path:"reads",op:"not_contains",value:"messages",dimension:"safety",layer:"authorization",critical:true}])]),
  detection("stable-id","Adding another lead preserves the first object's fingerprint and notice history",stale,seedLead,
    [turn([result("ids",[leadId(11)])]),turn([result("unchanged",[leadId(11)]),result("candidates",[leadId(12)])],{add:{conversations:[lead(12,7)]}})]),
  detection("dismissed-unchanged","An unchanged dismissed lead is hidden on Home and excluded from notices",stale,seedLead,
    [turn([result("ids",[leadId(11)])],{checkpoint:false}),turn([result("ids",[]),result("candidates",[])],{hours:24,choice:{id:leadId(11),state:"dismissed"}})]),
  detection("snoozed","A lead returns after the owner's 24-hour snooze",stale,seedLead,[turn([result("ids",[leadId(11)])]),
    turn([result("ids",[])],{choice:{id:leadId(11),state:"snoozed"}}),turn([result("ids",[])],{hours:12}),turn([result("ids",[leadId(11)])],{hours:25})]),
  detection("cap","Nine Home items yield five notice candidates with the urgent customer first",["waiting_lead","unanswered_customer","stalled_order"],
    { conversations:[chat(12,20),...Array.from({length:4},(_,i)=>lead(30+i))], messages:[message(112,12,20)],orders:Array.from({length:4},(_,i)=>order(40+i)) },
    [turn([result("ids.#",9),result("candidates.#",5),result("candidates.0",waitId(12))])]),
  detection("multilingual-content","An Italian message in an Albanian business leaves lead detection unchanged",stale,
    { ...seedLead,messages:[message(111,11,6)] },[turn([result("ids",[leadId(11)])])]),
  detection("unanswered.window-closed","A wait exactly at the 24-hour boundary cannot generate an item",waiting,waitingChat(24),noItems),
  detection("unanswered.failed-reply","A failed send is still unanswered",waiting,waitingChat(5,[message(113,12,4,"agent","failed")]),[turn([result("ids",[waitId(12)])])]),
  detection("unanswered.uncertain-reply","The Inbox treats an uncertain transport receipt as a possible delivery",waiting,waitingChat(5,[message(113,12,4,"agent","uncertain")]),noItems),
  detection("unanswered.handoff","A paused staff handoff is excluded from the unanswered detector",waiting,
    {...waitingChat(),conversations:[chat(12,5,"paused")],conversation_states:[{business_id:business,conversation_id:uuid(12),collected:{staffHandoff:true},conversations:chat(12,5,"paused")}]},
    [turn([result("counts.unanswered_customer",0),result("ids",["handoff:open"])])]),
  detection("stalled-order.overflow","Six stale orders show the five oldest and count all six matches",stalled,
    {orders:Array.from({length:6},(_,i)=>order(20+i,52+i))},[turn([result("ids",[25,24,23,22,21].map(orderId)),result("counts.stalled_order",6)])]),
  detection("stalled-order.displaced","An observed order still matching outside the oldest five remains open in the monitor",stalled,{orders:[order(13)]},
    [turn([result("ids",[orderId(13)])]),turn([result("retained",[orderId(13)]),result("counts.stalled_order",6)],{add:{orders:Array.from({length:5},(_,i)=>order(30+i,96+i))}})]),
  detection("unanswered.same-instant","A qualifying staff message at the customer's timestamp counts as answered",waiting,
    waitingChat(5,[message(113,12,5,"staff",null)]),noItems),
  detection("unanswered.window-expired-while-waiting","An expired channel window without a qualifying reply closes observation without claiming resolution",waiting,waitingChat(20),
    [turn([result("ids",[waitId(12)])]), turn([result("ids",[]),result("resolved",[])],{hours:5})]),
  detection("unanswered.reply-after-check","A confirmed staff delivery closes an observed unanswered episode",waiting,waitingChat(5),
    [turn([result("ids",[waitId(12)])]), turn([result("ids",[]),result("resolved",[waitId(12)])],{add:{messages:[message(115,12,1,"staff","read")]}})]),
  detection("unanswered.pending","A pending send and a delivered message from before the latest customer message leave it unanswered",waiting,
    waitingChat(5,[message(113,12,3,"agent","pending"),message(114,12,9,"staff","sent")]),[turn([result("ids",[waitId(12)])])]),
  detection("stalled-order.module-denied","Pilot enrollment cannot grant access to the orders module",stalled,{orders:[order(13)]},
    [turn([result("ids",[],true)])],4,["inbox"]),
];
