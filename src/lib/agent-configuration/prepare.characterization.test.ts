import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
/**
 * Pins prepareConfiguration's exact output, for every kind of part and each refusal: the changes, the preview lines,
 * the summary, and every error's message and code. Written before the function was split into one step per kind;
 * the snapshot must not change when its structure does.
 */
type Row = Record<string, unknown>;
const m = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, failing: new Set<string>(), uuid: 0 }));
vi.mock("node:crypto", async original => ({ ...await original<typeof import("node:crypto")>(), randomUUID: () => `00000000-0000-4000-8000-${String(++m.uuid).padStart(12, "0")}` }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: (table: string) => {
  const filters: [string, unknown][] = [];
  const result = () => m.failing.has(table) ? { data: null, error: { message: "down" } }
    : { data: (m.tables[table] ?? []).filter(row => filters.every(([key, value]) => row[key] === value)), error: null };
  const q = { select: () => q, eq: (key: string, value: unknown) => { filters.push([key, value]); return q; }, order: () => q, limit: () => q,
    maybeSingle: async () => { const r = result(); return { data: r.data?.[0] ?? null, error: r.error }; },
    then: (ok: (r: unknown) => unknown) => Promise.resolve(result()).then(ok) };
  return q;
} }) }));
import { prepareConfiguration, type ConfigurationRequest } from "./service";

const business = "11111111-1111-4111-8111-111111111111";
const id = (n: number) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const knowledge = id(2), agent = id(3), service = id(4), memory = id(5), proposal = id(6), question = id(7), missing = id(9);
const stamp = "2026-11-24T09:00:00.123456+00:00";
const profile = { identity: { name: "Studio" }, contacts: {}, location: {}, hours: {} };

beforeAll(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-03T12:00:00Z")); });
afterAll(() => vi.useRealTimers());
beforeEach(() => {
  m.uuid = 0; m.failing = new Set();
  m.tables = {
    agent_configuration_snapshots: [{ business_id: business, revision: 7 }],
    knowledge_entries: [
      { id: knowledge, business_id: business, title: "Orari", body: "9–17", is_active: true, intent_key: null, updated_at: stamp, live_source: null },
      { id: id(8), business_id: business, title: "Shërbimi", body: "x", is_active: true, intent_key: "service", updated_at: stamp, live_source: null },
      { id: proposal, business_id: business, title: "Propozim", body: "Teksti" },
      { id: id(1), business_id: business, title: "Menuja", body: "Lexo faqen", is_active: true, intent_key: null, updated_at: stamp, live_source: { url: "https://example.com/menu", purpose: "Menuja e ditës", maxAgeMinutes: 60 } },
    ],
    ai_agents: [{ id: agent, business_id: business, name: "Agjenti", instructions: "Përgjigju shkurt.", communication: {}, is_active: true, updated_at: stamp, configuration_draft: { x: 1 } }],
    businesses: [{ id: business, agent_behavior: { voice: false, escalation: "notify" }, public_profile: profile, public_profile_updated_at: stamp }],
    booking_services: [{ id: service, business_id: business, name: "Konsulta", booking_enabled: true, updated_at: stamp }],
    business_calendar_settings: [{ business_id: business, agent_booking_enabled: false }],
    agent_training_memories: [{ id: memory, business_id: business, instruction: "Fol me ju", revision: 3, is_active: true }],
    knowledge_requests: [{ id: question, business_id: business, question: "A keni parkim?", status: "open" }],
    knowledge_request_conversations: [
      { id: "w1", business_id: business, request_id: question, status: "waiting", conversations: { last_inbound_at: "2026-12-03T10:00:00Z", channel: "instagram" } },
      { id: "w2", business_id: business, request_id: question, status: "waiting", conversations: { last_inbound_at: "2026-12-01T10:00:00Z", channel: "whatsapp" } },
      { id: "w3", business_id: business, request_id: question, status: "waiting", conversations: { last_inbound_at: "2026-12-03T11:00:00Z", channel: "panel" } },
    ],
  };
});

const run = async (requests: unknown, options?: { fence?: boolean }) => {
  try { return await prepareConfiguration(business, requests as ConfigurationRequest[], options); }
  catch (error) { return { error: (error as Error).message, code: (error as { code?: string }).code }; }
};
const live = { url: "https://example.com/menu", purpose: "Menuja e ditës", maxAgeMinutes: 60 };

const scenarios: [string, unknown, { fence?: boolean }?][] = [
  ["no parts", []], ["not a list", "x"], ["too many parts", Array.from({ length: 61 }, () => ({ type: "calendar.agent_booking", enabled: true }))],
  ["a part that is not an object", [null]], ["an unknown kind", [{ type: "orders.delete" }]], ["a kind named like an object property", [{ type: "constructor" }]],
  ["without the version fence", [{ type: "calendar.agent_booking", enabled: true }], { fence: false }],
  ["knowledge.save: update every field and a live source", [{ type: "knowledge.save", id: knowledge, title: "Orari i ri", body: "8–18", is_active: false, live_source: live }]],
  ["knowledge.save: same text, live source removed", [{ type: "knowledge.save", id: knowledge, title: "Orari", body: "9–17", live_source: null, expected: "2026-11-24T09:00:00.123456Z" }]],
  ["knowledge.save: new with id and live source", [{ type: "knowledge.save", newId: id(1), title: "Parkimi", body: "Po", is_active: false, intent_key: "parking", live_source: live }]],
  ["knowledge.save: same live source kept", [{ type: "knowledge.save", id: id(1), title: "Menuja", body: "Lexo faqen", live_source: { ...live } }]],
  ["knowledge.save: new without id", [{ type: "knowledge.save", title: "Parkimi", body: "Po", source: { kind: "assistant" } }]],
  ["knowledge.save: empty", [{ type: "knowledge.save", title: " ", body: "x" }]],
  ["knowledge.save: bad is_active", [{ type: "knowledge.save", title: "a", body: "b", is_active: "yes" }]],
  ["knowledge.save: service intent", [{ type: "knowledge.save", title: "a", body: "b", intent_key: "service" }]],
  ["knowledge.save: bad live source", [{ type: "knowledge.save", title: "a", body: "b", live_source: { url: "ftp://x", purpose: "" } }]],
  ["knowledge.save: existing service entry", [{ type: "knowledge.save", id: id(8), title: "a", body: "b" }]],
  ["knowledge.save: stale", [{ type: "knowledge.save", id: knowledge, title: "a", body: "b", expected: "2026-01-01T00:00:00Z" }]],
  ["knowledge.save: missing", [{ type: "knowledge.save", id: missing, title: "a", body: "b" }]],
  ["knowledge.save: bad new id", [{ type: "knowledge.save", newId: "x", title: "a", body: "b" }]],
  ["knowledge.active", [{ type: "knowledge.active", id: knowledge, is_active: false }]],
  ["knowledge.active: not boolean", [{ type: "knowledge.active", id: knowledge, is_active: 1 }]],
  ["knowledge.active: service", [{ type: "knowledge.active", id: id(8), is_active: false }]],
  ["knowledge.active: stale", [{ type: "knowledge.active", id: knowledge, is_active: false, expected: "2026-01-01T00:00:00Z" }]],
  ["knowledge.active: not an id", [{ type: "knowledge.active", id: "x", is_active: false }]],
  ["knowledge.delete", [{ type: "knowledge.delete", id: knowledge, expected: stamp }]],
  ["knowledge.delete: service", [{ type: "knowledge.delete", id: id(8) }]],
  ["knowledge.delete: stale", [{ type: "knowledge.delete", id: knowledge, expected: "2026-01-01T00:00:00Z" }]],
  ["agent.update: instructions and communication", [{ type: "agent.update", instructions: " Fol shqip. ", communication: { emoji: "none", tone: "formal" } }]],
  ["agent.update: by id, nothing changes", [{ type: "agent.update", id: agent }]],
  ["agent.update: empty instructions are allowed", [{ type: "agent.update", instructions: " " }]],
  ["agent.update: communication is a list", [{ type: "agent.update", communication: [] }]],
  ["agent.update: invalid communication value", [{ type: "agent.update", communication: { emoji: "many" } }]],
  ["agent.update: stale", [{ type: "agent.update", instructions: "x", expected: "2026-01-01T00:00:00Z" }]],
  ["agent.draft: apply", [{ type: "agent.draft", id: agent, action: "apply" }]],
  ["agent.draft: discard", [{ type: "agent.draft", id: agent, action: "discard", expected: stamp }]],
  ["agent.draft: bad action", [{ type: "agent.draft", id: agent, action: "keep" }]],
  ["agent.draft: stale", [{ type: "agent.draft", id: agent, action: "apply", expected: "2026-01-01T00:00:00Z" }]],
  ["behavior.set: every field", [{ type: "behavior.set", voice: true, escalation: "off", missingKnowledge: "acknowledge", orders: false }]],
  ["behavior.set: nothing", [{ type: "behavior.set" }]],
  ["behavior.set: bad voice", [{ type: "behavior.set", voice: "yes" }]],
  ["behavior.set: bad escalation", [{ type: "behavior.set", escalation: "call" }]],
  ["behavior.set: bad missing knowledge", [{ type: "behavior.set", missingKnowledge: "guess" }]],
  ["behavior.set: bad orders", [{ type: "behavior.set", orders: 1 }]],
  ["service.booking: off", [{ type: "service.booking", id: service, booking_enabled: false }]],
  ["service.booking: on", [{ type: "service.booking", id: service, booking_enabled: true, expected: stamp }]],
  ["service.booking: not boolean", [{ type: "service.booking", id: service, booking_enabled: "no" }]],
  ["service.booking: stale", [{ type: "service.booking", id: service, booking_enabled: false, expected: "2026-01-01T00:00:00Z" }]],
  ["calendar.agent_booking", [{ type: "calendar.agent_booking", enabled: true }]],
  ["calendar.agent_booking: not boolean", [{ type: "calendar.agent_booking", enabled: "x" }]],
  ["training.save: new example", [{ type: "training.save", kind: "example", instruction: " Përshëndet ", customerMessage: " Hi ", desiredResponse: " Përshëndetje ", receipt: "r" }]],
  ["training.save: new style", [{ type: "training.save", kind: "style", instruction: "Fol shkurt" }]],
  ["training.save: existing", [{ type: "training.save", id: memory, kind: "style", instruction: "Fol shkurt", revision: 3 }]],
  ["training.save: stale", [{ type: "training.save", id: memory, kind: "style", instruction: "Fol shkurt", revision: 2 }]],
  ["training.save: invalid", [{ type: "training.save", kind: "style", instruction: "" }]],
  ["training.active", [{ type: "training.active", id: memory, is_active: false, revision: 3 }]],
  ["training.active: not boolean", [{ type: "training.active", id: memory, is_active: "no" }]],
  ["training.active: stale", [{ type: "training.active", id: memory, is_active: false, revision: 1 }]],
  ["training.delete", [{ type: "training.delete", id: memory }]],
  ["proposal.decide: accept with edits", [{ type: "proposal.decide", id: proposal, decision: "accept", expected: stamp, title: "Ndryshuar", body: "Tekst i ri" }]],
  ["proposal.decide: reject", [{ type: "proposal.decide", id: proposal, decision: "reject", expected: stamp, title: "Ndryshuar" }]],
  ["proposal.decide: bad decision", [{ type: "proposal.decide", id: proposal, decision: "maybe", expected: stamp }]],
  ["proposal.decide: bad stamp", [{ type: "proposal.decide", id: proposal, decision: "accept", expected: "x" }]],
  ["knowledge_request.answer: business, with its knowledge", [{ type: "knowledge.save", newId: id(1), title: "Parkimi", body: "Po" }, { type: "knowledge_request.answer", id: question, scope: "business", answer: " Po ", knowledge: id(1) }]],
  ["knowledge_request.answer: business without its knowledge", [{ type: "knowledge_request.answer", id: question, scope: "business", answer: "Po", knowledge: id(1) }]],
  ["knowledge_request.answer: customer", [{ type: "knowledge_request.answer", id: question, scope: "customer", answer: "Po" }]],
  ["knowledge_request.answer: dismiss", [{ type: "knowledge_request.answer", id: question, scope: "dismiss" }]],
  ["knowledge_request.answer: bad scope", [{ type: "knowledge_request.answer", id: question, scope: "all" }]],
  ["knowledge_request.answer: empty answer", [{ type: "knowledge_request.answer", id: question, scope: "customer", answer: " " }]],
  ["profile.set: patch", [{ type: "profile.set", patch: { identity: { name: "Studio Filiz" }, other: 1 }, expected: stamp }]],
  ["profile.set: whole profile", [{ type: "profile.set", profile }]],
  ["profile.set: nothing", [{ type: "profile.set" }]],
  ["profile.set: stale", [{ type: "profile.set", profile, expected: "2026-01-01T00:00:00Z" }]],
  ["profile.set: invalid", [{ type: "profile.set", profile: { identity: "x" } }]],
  ["several parts in order", [{ type: "behavior.set", voice: true }, { type: "knowledge.delete", id: knowledge }, { type: "service.booking", id: service, booking_enabled: false },
    { type: "training.delete", id: memory }, { type: "agent.draft", id: agent, action: "discard" }, { type: "calendar.agent_booking", enabled: true }, { type: "knowledge.active", id: knowledge, is_active: false }]],
];

it.each(scenarios)("%s", async (_name, requests, options) => {
  expect(await run(requests, options)).toMatchSnapshot();
});

it("pins the reads that fail", async () => {
  const failures: Record<string, unknown> = {};
  for (const [table, requests] of [["agent_configuration_snapshots", [{ type: "calendar.agent_booking", enabled: true }]], ["knowledge_entries", [{ type: "knowledge.delete", id: knowledge }]],
    ["ai_agents", [{ type: "agent.update" }]], ["business_calendar_settings", [{ type: "calendar.agent_booking", enabled: true }]],
    ["knowledge_request_conversations", [{ type: "knowledge_request.answer", id: question, scope: "dismiss" }]], ["businesses", [{ type: "profile.set", profile }]]] as const) {
    m.failing = new Set([table]);
    failures[table] = await run(requests);
  }
  m.failing = new Set();
  m.tables.business_calendar_settings = [];
  failures.calendarMissing = await run([{ type: "calendar.agent_booking", enabled: true }]);
  m.tables.ai_agents = [];
  failures.noAgent = await run([{ type: "agent.update" }]);
  m.tables.ai_agents = [{ id: agent, business_id: business, name: "Agjenti", instructions: "x", communication: "broken", is_active: true, updated_at: stamp, configuration_draft: null }];
  failures.noDraft = await run([{ type: "agent.draft", id: agent, action: "apply" }]);
  failures.brokenCommunication = await run([{ type: "agent.update", instructions: "Fol shqip." }]);
  m.tables.knowledge_requests[0].status = "answered";
  failures.answered = await run([{ type: "knowledge_request.answer", id: question, scope: "dismiss" }]);
  m.tables.businesses = [{ id: business, agent_behavior: null }];
  failures.noBehavior = await run([{ type: "behavior.set", voice: false, orders: true }]);
  expect(failures).toMatchSnapshot();
});
