import { assistantActions as actions, businessCapabilities } from "@/lib/registry/business-capabilities";
import { scheduledJobCapability, scheduledJobs } from "./scheduled-jobs";

export { scheduledJobCapability, scheduledJobs };

/**
 * Every capability the agents have, with its entry and its exits. Only these can be recorded
 * (recordCapabilityEvents rejects anything else), and the coverage test fails when a capability the code
 * offers has no entry here, or when a declared exit is never emitted by the file named in `emittedBy`.
 *
 * An exit's outcome says how it counts: success, failure, handoff (to staff), or neutral (nothing to judge,
 * e.g. the customer closed the request or a message needed no reply).
 */
export type Outcome = "success" | "failure" | "handoff" | "neutral";
export type AgentKind = "customer" | "assistant" | "system";
export type CapabilitySpec = {
  agent: AgentKind;
  module: string;
  label: string;
  /** The point recorded when the capability starts; null when it has none (a reply only ends). */
  entry: string | null;
  exits: Record<string, Outcome>;
  /** Source files that emit this capability's points (checked by the coverage test). */
  emittedBy: string[];
};

const processEvents = "src/lib/tracking/process-events.ts";
/** Ended by the daily job when a started process never reached an exit. */
const abandoned = { abandoned: "failure" } as const;

export const customerCapabilities = {
  "customer.reply": { agent: "customer", module: "inbox", label: "Përgjigjja te klienti", entry: null,
    exits: { sent: "success", no_reply: "success", ignored: "neutral", rejoined: "neutral", suspended: "neutral", failed: "failure", attempt_failed: "failure", recomposed: "neutral", answer_dropped: "neutral", claim_unsupported: "neutral", ask_uncovered: "neutral", condition_held: "neutral", approved_with_open_question: "neutral" },
    emittedBy: ["src/lib/conversations/workflow-queue.ts", "src/lib/orchestration/conversation.ts", "src/lib/conversations/workflow-reply.ts", "src/lib/agents/panel-chat/execute.ts"] },
  "customer.voice": { agent: "customer", module: "inbox", label: "Lexon mesazhet zanore dhe videot", entry: null,
    exits: { transcribed: "success", not_heard: "failure" }, emittedBy: ["src/lib/conversations/handle-inbound.ts"] },
  "customer.escalation": { agent: "customer", module: "inbox", label: "Kupton kur klientit i duhet një person", entry: null,
    exits: { handed_off: "handoff", notified: "handoff", notify_failed: "failure", agent_answers: "neutral" }, emittedBy: ["src/lib/conversations/handle-inbound.ts", "src/lib/conversations/workflow-queue.ts", "src/lib/orchestration/conversation.ts"] },
  "customer.knowledge_gap": { agent: "customer", module: "knowledge", label: "Pyetja që njohuritë nuk e përgjigjen, te pronari", entry: null,
    exits: { suspended: "handoff", still_waiting: "neutral", acknowledged: "handoff", handed_off: "handoff", partial: "neutral", refused: "failure", notify_failed: "failure", more_left_out: "neutral", stock_check_forwarded: "handoff", stock_check_not_forwarded: "failure" },
    emittedBy: ["src/lib/orchestration/knowledge-gap.ts", "src/lib/conversations/handle-inbound.ts", "src/lib/agents/panel-chat/execute.ts", "src/lib/orchestration/conversation.ts"] },
  "customer.knowledge_resume": { agent: "customer", module: "knowledge", label: "I shkruan klientit pasi pronari përgjigjet", entry: null,
    exits: { answered: "success", superseded: "neutral", answered_by_staff: "neutral", cancelled: "neutral", already_settled: "neutral",
      window_closed: "failure", link_missing: "failure", not_answered: "failure" },
    emittedBy: ["src/lib/conversations/knowledge-resume.ts"] },
  "customer.reply_suggestion": { agent: "customer", module: "inbox", label: "Sugjeron te pronari përgjigjen dhe veprimin e radhës", entry: null,
    exits: { suggested: "success", unanswered: "neutral", nothing_open: "neutral", failed: "failure" },
    emittedBy: ["src/lib/conversations/reply-suggestion.ts"] },
  // The composer asking for the suggestion by itself (auto-suggestion.ts): marked before the model is asked (ref = the
  // conversation's newest message, also what keeps it to once per state). Generated says nothing about the text (that is
  // customer.reply_suggestion's and the use below); invalidated: the conversation changed while it was prepared.
  "customer.reply_suggestion_auto": { agent: "customer", module: "inbox", label: "Përgatit vetë sugjerimin kur pronari hap bisedën", entry: "requested",
    exits: { generated: "success", invalidated: "neutral", budget_refused: "neutral", failed: "failure", ...abandoned },
    emittedBy: ["src/lib/conversations/auto-suggestion.ts"] },
  // The owner's use of a suggestion in the composer's ghost text. All neutral: accepting is not proof the text was right,
  // dismissing is not a verdict that it was wrong. Sent as suggested or edited is measured from the messages (suggestion-outcomes.ts).
  "customer.reply_suggestion_use": { agent: "customer", module: "inbox", label: "Pronari sheh, pranon ose largon sugjerimin në kutinë e mesazhit", entry: null,
    // auto_suppressed: the owner began writing (or left) before the automatic request was sent, so it never was.
    exits: { displayed: "neutral", accepted: "neutral", dismissed: "neutral", auto_suppressed: "neutral" },
    emittedBy: ["src/app/api/businesses/[id]/conversations/[conversationId]/suggestion/events/route.ts"] },
  "customer.live_source": { agent: "customer", module: "knowledge", label: "Jep vlerën e përditësuar nga burimi i njohurisë", entry: null,
    exits: { used: "success", stale_used: "neutral", unavailable: "failure" }, emittedBy: ["src/lib/orchestration/conversation.ts"] },
  "customer.references": { agent: "customer", module: "inbox", label: "Kupton çfarë tregon klienti (story, reklamë, post, mesazh i cituar)", entry: null,
    exits: { available: "success", unavailable: "neutral", candidate_held: "neutral" }, emittedBy: ["src/lib/conversations/turn-references.ts", "src/lib/orchestration/conversation.ts"] },
  "customer.visual_reference": { agent: "customer", module: "inbox", label: "Lexon figurën e asaj që tregon klienti", entry: null,
    exits: { read: "success", not_read: "failure" }, emittedBy: ["src/lib/conversations/reference-vision.ts"] },
  "customer.message_correction": { agent: "customer", module: "inbox", label: "Ndjek mesazhin që klienti e ndryshoi ose e fshiu", entry: null,
    exits: { queued: "neutral", applied: "success", ignored: "neutral", staff_notified: "handoff", failed: "failure" },
    emittedBy: ["src/lib/conversations/message-corrections.ts", "src/lib/conversations/handle-inbound.ts"] },
  "customer.product_interest": { agent: "customer", module: "products", label: "Regjistron produktet që Agjenti paraqiti, që klienti tregoi me id ose që nisi t’i porosisë", entry: null,
    exits: { recorded: "success", failed: "failure" }, emittedBy: ["src/lib/conversations/product-interest.ts", "src/lib/conversations/handle-inbound.ts"] },
  "customer.order": { agent: "customer", module: "orders", label: "Merr porosi me numër të përhershëm", entry: "started",
    exits: { registered: "success", collected: "success", closed: "neutral", blocked: "failure", failed: "failure", handed_off: "handoff", ...abandoned },
    emittedBy: [processEvents] },
  "customer.order_status": { agent: "customer", module: "orders", label: "Tregon statusin dhe numrin e porosisë", entry: "started",
    exits: { answered: "success", closed: "neutral", blocked: "failure", failed: "failure", handed_off: "handoff", ...abandoned },
    emittedBy: [processEvents] },
  "customer.understanding": { agent: "customer", module: "inbox", label: "Leximi i mesazhit që serveri e refuzoi", entry: null,
    exits: { refused: "failure", handed_off: "handoff", staff_start_left_out: "neutral", order_start_left_out: "neutral", value_left_out: "neutral", approval_after_correction: "neutral", staff_record_shown: "neutral", ask_left_out: "neutral" }, emittedBy: ["src/lib/orchestration/conversation.ts"] },
  "customer.training": { agent: "customer", module: "inbox", label: "Shembujt e trajnimit për përgjigjen", entry: null,
    exits: { unavailable: "failure" }, emittedBy: ["src/lib/orchestration/conversation.ts"] },
  "customer.availability": { agent: "customer", module: "bookings", label: "Kontrollon oraret e lira", entry: "started",
    exits: { available: "success", no_slots: "neutral", unverified: "failure", ...abandoned }, emittedBy: ["src/lib/orchestration/booking-domain.ts"] },
  "customer.booking": { agent: "customer", module: "bookings", label: "Rezervon", entry: "started",
    exits: { booked: "success", requested: "success", closed: "neutral", blocked: "failure", failed: "failure", handed_off: "handoff", ...abandoned },
    emittedBy: [processEvents] },
  "customer.booking_manage": { agent: "customer", module: "bookings", label: "Statusi, anulimi dhe zhvendosja e rezervimit nga klienti", entry: "started",
    exits: { answered: "success", cancelled: "success", moved: "success", no_booking: "neutral", closed: "neutral", blocked: "failure", failed: "failure", handed_off: "handoff", ...abandoned },
    emittedBy: [processEvents] },
  "customer.handoff": { agent: "customer", module: "inbox", label: "Ia kalon bisedën stafit", entry: "started",
    exits: { handed_off: "handoff", closed: "neutral", blocked: "failure", failed: "failure", ...abandoned },
    emittedBy: [processEvents] },
  "customer.business_action": { agent: "customer", module: "workflows", label: "Veprim i biznesit nga procesi i personalizuar", entry: "started",
    exits: { completed: "success", closed: "neutral", blocked: "failure", failed: "failure", handed_off: "handoff", ...abandoned },
    emittedBy: [processEvents] },
  "customer.custom_process": { agent: "customer", module: "workflows", label: "Procesi i personalizuar (pa veprim)", entry: "started",
    exits: { completed: "success", closed: "neutral", blocked: "failure", failed: "failure", handed_off: "handoff", ...abandoned },
    emittedBy: [processEvents] },
} as const satisfies Record<string, CapabilitySpec>;

/** Which customer capability a process effect belongs to. A tool missing here is reported as untracked. */
export const processToolCapability: Record<string, keyof typeof customerCapabilities> = {
  "order.create": "customer.order",
  "orders.status": "customer.order_status",
  "booking.create": "customer.booking",
  "booking.mine": "customer.booking_manage",
  "booking.change": "customer.booking_manage",
  "business.provision": "customer.business_action",
};

// restricted: a business restriction refused the preparation before anything changed (failure-kind.ts): expected, neutral.
const assistantExits = { proposed: "neutral", answered: "neutral", clarified: "neutral", refused: "failure", failed: "failure", restricted: "neutral", executed: "success", execution_failed: "failure" } as const;
/** The registry's capabilities the Assistant can operate, in the registry's order. */
const operations = Object.fromEntries(Object.entries(businessCapabilities).filter(([, capability]) => "operation" in capability)) as Record<string, { title: string; module: string }>;
const assistantModule = (key: string) => operations[key]?.module ?? key.split(/[._]/)[0];
/** The Assistant's capabilities come from its own action and operation lists, so a new one is tracked by construction. */
export const assistantCapabilityIds = [
  // "assistant.operation" holds an operation whose key could not be read.
  ...actions.map(action => `assistant.${action}`),
  ...Object.keys(operations).map(key => `assistant.${key}`),
];
const assistantCapabilities: Record<string, CapabilitySpec> = Object.fromEntries(assistantCapabilityIds.map(id => {
  const key = id.slice("assistant.".length);
  return [id, { agent: "assistant", module: assistantModule(key), label: operations[key]?.title ?? key, entry: "requested", exits: assistantExits,
    emittedBy: ["src/lib/tracking/assistant-events.ts"] } satisfies CapabilitySpec];
}));

const systemEvents = "src/lib/tracking/system-events.ts";
const scheduledCapabilities: Record<string, CapabilitySpec> = Object.fromEntries(Object.entries(scheduledJobs).map(([job, label]) =>
  [scheduledJobCapability(job), { agent: "system", module: "jobs", label, entry: null, exits: { completed: "success", failed: "failure" },
    emittedBy: [`src/app/api/cron/${job}/route.ts`, systemEvents] } satisfies CapabilitySpec]));

/** Platform work behind the agents: background jobs of one business and integrations with other services. */
export const systemCapabilities: Record<string, CapabilitySpec> = {
  ...Object.fromEntries([
    ["system.attention_unanswered_customer", "Klient pa përgjigje"],
    ["system.attention_stalled_order", "Porosi pa ndryshim"],
  ].map(([id,label]) => [id, { agent: "system", module: "jobs", label, entry: null,
    exits: { found: "success", clean: "success", failed: "failure" }, emittedBy: ["src/lib/business-assistant/attention-monitor.ts"] } satisfies CapabilitySpec])),
  "system.attention_pilot": { agent: "system", module: "jobs", label: "Ndryshim i ndjekjes pilot", entry: null,
    exits: { enabled: "success", disabled: "success" }, emittedBy: ["supabase/migrations/20261205190000_proactive_attention.sql"] },
  "system.attention_auto_reading": { agent: "system", module: "jobs", label: "Leximi automatik i rasteve (radha për biznes)", entry: null,
    exits: { completed: "success", configured: "success", failed: "failure" },
    emittedBy: ["src/lib/business-assistant/attention-auto-reading.ts", "supabase/migrations/20261209120000_attention_auto_reading.sql"] },
  "system.attention_findings": { agent: "system", module: "jobs", label: "Zbulimet javore (radha për biznes)", entry: null,
    exits: { completed: "success", configured: "success", failed: "failure" },
    emittedBy: ["src/lib/business-assistant/attention-findings-service.ts", "supabase/migrations/20261210120000_attention_findings.sql"] },
  "system.proactive_actions": { agent: "system", module: "jobs", label: "Ndryshim i përgatitjes së veprimeve (faza 4)", entry: null,
    exits: { configured: "success" }, emittedBy: ["supabase/migrations/20261213120000_proactive_actions.sql"] },
  "system.action_outcome": { agent: "system", module: "jobs", label: "Matja e rezultatit të një veprimi të kryer (faza 5)", entry: null,
    exits: { improved: "success", no_change: "neutral", pending: "neutral", inconclusive: "neutral", execution_uncertain: "failure", not_measurable: "neutral" },
    emittedBy: ["src/lib/business-assistant/action-outcomes-service.ts", "src/lib/business-assistant/action-outcomes.ts"] },
  "system.learning_features": { agent: "system", module: "jobs", label: "Ndryshim i vazhdimit të veprimeve ose i reflektimit (faza 6)", entry: null,
    exits: { configured: "success" }, emittedBy: ["supabase/migrations/20261215120000_learning_adaptation.sql"] },
  "system.action_continuation": { agent: "system", module: "jobs", label: "Vazhdimi i një rekomandimi pasi pronari u përgjigj si njohuri (faza 6)", entry: null,
    exits: { resumed: "success", concluded: "neutral", retrying: "failure", failed: "failure", stale: "neutral", finish_failed: "failure" },
    emittedBy: ["src/lib/business-assistant/action-continuations-service.ts"] },
  "system.learning_reflection": { agent: "system", module: "jobs", label: "Reflektimi javor mbi përvojën e biznesit (faza 6)", entry: null,
    exits: { done: "success", skipped: "neutral", failed: "failure", stale: "neutral", notes_dropped: "neutral" },
    emittedBy: ["src/lib/business-assistant/learning-service.ts"] },
  "system.transport_wake": { agent: "system", module: "jobs", label: "Vazhdimi i dërgimeve pa klient të hapur", entry: null,
    exits: { scheduled: "success", waiting: "neutral", expired: "neutral", failed: "failure" }, emittedBy: ["src/lib/conversations/continue.ts"] },
  "system.panel_chat": { agent: "system", module: "jobs", label: "Biseda reale në ChatLab (përpunimi i mesazhit)", entry: null,
    exits: { retrying: "failure" }, emittedBy: ["src/lib/agents/panel-chat/execute.ts"] },
  "system.live_source": { agent: "system", module: "integrations", label: "Leximi i burimeve të gjalla të njohurive (faqe publike)", entry: null,
    exits: { read: "success", found: "success", not_found: "neutral", failed: "failure" }, emittedBy: ["src/lib/knowledge/live-source.ts"] },
  "system.product_photo": { agent: "system", module: "integrations", label: "Ruajtja e fotove të produkteve nga jashtë (Instagram, website, CSV)", entry: null,
    exits: { stored: "success", kept_original: "failure" }, emittedBy: ["src/lib/products/photo-copy.ts"] },
  "system.realtime": { agent: "system", module: "integrations", label: "Njoftimet realtime", entry: null,
    exits: { failed: "failure" }, emittedBy: ["supabase/migrations/20261123120000_realtime_invalidations.sql"] },
  "system.discovery": { agent: "system", module: "jobs", label: "Analiza e biznesit (Instagram, website)", entry: null,
    exits: { completed: "success", step_failed: "failure" }, emittedBy: ["src/lib/discovery/queue.ts", systemEvents] },
  "system.training": { agent: "system", module: "jobs", label: "Importi dhe analiza e bisedave", entry: null,
    exits: { completed: "success", step_failed: "failure" }, emittedBy: ["src/lib/conversation-training/job.ts", systemEvents] },
  "system.knowledge_review": { agent: "system", module: "jobs", label: "Rishikimi periodik i njohurive të Agjentit", entry: null,
    exits: { found: "success", clean: "success", partial: "success", failed: "failure" }, emittedBy: ["src/app/api/cron/knowledge-review/route.ts"] },
  "system.source_refresh": { agent: "system", module: "jobs", label: "Rifreskimi i burimeve të një biznesi", entry: null,
    exits: { queued: "success", failed: "failure" }, emittedBy: ["src/app/api/cron/source-refresh/route.ts"] },
  "system.instagram_referral": { agent: "system", module: "integrations", label: "Ruajtja e reklamës ose lidhjes nga erdhi klienti (Instagram)", entry: null,
    exits: { stored: "success", not_stored: "neutral", failed: "failure" }, emittedBy: ["src/lib/conversations/referrals.ts"] },
  "system.instagram_media": { agent: "system", module: "integrations", label: "Leximi i story-ve dhe postimeve të biznesit (Instagram)", entry: null,
    exits: { read: "success", not_readable: "neutral", unavailable: "failure" }, emittedBy: ["src/lib/conversations/turn-references.ts", "src/lib/conversations/shared-posts.ts"] },
  "system.reference_features": { agent: "system", module: "jobs", label: "Ndryshim i referencave, figurave, korrigjimeve ose prezantimit të parë", entry: null,
    exits: { configured: "success" }, emittedBy: ["supabase/migrations/20261216120000_instagram_references.sql"] },
  "system.assistant_features": { agent: "system", module: "jobs", label: "Ndryshim i pamjeve të Asistentit (raporti i përbërë)", entry: null,
    exits: { configured: "success" }, emittedBy: ["supabase/migrations/20261217120000_assistant_surfaces.sql"] },
  "system.instagram_connect": { agent: "system", module: "integrations", label: "Lidhja me Instagram", entry: null,
    exits: { connected: "success", webhook_failed: "failure", profile_incomplete: "failure", failed: "failure" }, emittedBy: ["src/app/api/instagram/oauth/callback/route.ts"] },
  "system.instagram_token": { agent: "system", module: "integrations", label: "Token-i i Instagram (rifreskimi dhe vlefshmëria)", entry: null,
    exits: { refreshed: "success", refresh_failed: "failure", token_rejected: "failure" }, emittedBy: ["src/app/api/cron/refresh-instagram-tokens/route.ts", "src/lib/instagram/token-health.ts"] },
  "system.whatsapp_connect": { agent: "system", module: "integrations", label: "Lidhja me WhatsApp", entry: null,
    exits: { connected: "success", failed: "failure" }, emittedBy: ["src/app/api/businesses/[id]/whatsapp/connect/route.ts"] },
  "system.google_connect": { agent: "system", module: "integrations", label: "Lidhja me Google Calendar", entry: null,
    exits: { connected: "success", failed: "failure" }, emittedBy: ["src/app/api/calendar/google/callback/route.ts"] },
  "system.google_sync": { agent: "system", module: "integrations", label: "Rezervimi në Google Calendar", entry: null,
    exits: { synced: "success", failed: "failure" }, emittedBy: ["src/lib/calendar/google.ts"] },
  "system.database_privileges": { agent: "system", module: "jobs", label: "Të drejtat e databazës (asgjë e hapur përtej serverit)", entry: null,
    exits: { clean: "success", drift: "failure", unreadable: "failure" }, emittedBy: ["src/lib/tracking/database-privileges.ts"] },
  "system.pok_payment": { agent: "system", module: "integrations", label: "Pagesa me POK", entry: null,
    exits: { checkout_opened: "success", checkout_failed: "failure", paid: "success", payment_failed: "failure", left_unpaid: "neutral" }, emittedBy: ["src/lib/billing/payments.ts"] },
  "system.live_assistant": { agent: "system", module: "integrations", label: "Asistenti i drejtpërdrejtë: lidhja, folësit, linku i partnerit dhe fotot (OpenAI)", entry: null,
    exits: { connected: "success", failed: "failure", speakers_failed: "failure", shared: "success", share_failed: "failure", photo_added: "success", photo_failed: "failure" },
    emittedBy: ["src/app/api/live-assistant/session/route.ts", "src/app/api/live-assistant/speakers/route.ts", "src/app/api/live-assistant/shared/route.ts", "src/app/api/live-assistant/shared/[token]/photos/[photo]/route.ts"] },
  "system.order_dispatch": { agent: "system", module: "integrations", label: "Dërgimi i porosisë te webi i biznesit", entry: null,
    exits: { accepted: "success", rejected: "failure", unverified: "failure", local_only: "neutral" }, emittedBy: ["src/lib/integrations/zana.ts"] },
  "system.order_removed": { agent: "system", module: "integrations", label: "Porosia e fshirë në webin e biznesit (njoftimi dhe verifikimi)", entry: null,
    exits: { removed: "success", still_on_website: "neutral", unknown_order: "neutral", unread: "failure", failed: "failure" }, emittedBy: ["src/app/api/integrations/[businessId]/order-status/route.ts"] },
  "system.order_sync": { agent: "system", module: "integrations", label: "Porosia e ndryshuar në webin e biznesit (artikujt, shumat, dërgesa, shënimi)", entry: null,
    exits: { synced: "success", unchanged: "neutral", stale: "neutral", busy: "neutral", moved: "neutral", unknown_order: "neutral", not_offered: "neutral",
      removed: "neutral", unread: "failure", failed: "failure" }, emittedBy: ["src/lib/orders/website-sync.ts", "src/app/api/businesses/[id]/orders/sync/route.ts"] },
  "system.courier_shipment": { agent: "system", module: "integrations", label: "Dërgesa te korrieri i biznesit (Elite Post, Express 24)", entry: null,
    exits: { created: "success", refused: "failure", uncertain: "failure", canceled: "neutral", tracked: "success", tracking_failed: "failure" }, emittedBy: ["src/lib/couriers/shipments.ts"] },
  "system.fulfillment_quote": { agent: "system", module: "integrations", label: "Tarifa e dorëzimit nga webi i biznesit", entry: null,
    exits: { quoted: "success", failed: "failure" }, emittedBy: ["src/lib/integrations/zana.ts"] },
  "system.website_fulfillment": { agent: "system", module: "integrations", label: "Dorëzimi dhe pagesat e deklaruara nga webi i biznesit", entry: null,
    exits: { synced: "success", removed: "neutral", invalid: "failure", failed: "failure" }, emittedBy: ["src/lib/products/linked-sync.ts"] },
  "system.website_discounts": { agent: "system", module: "integrations", label: "Uljet që pranon webi i biznesit", entry: null,
    exits: { declared: "success", not_declared: "neutral", failed: "failure" }, emittedBy: ["src/lib/products/linked-sync.ts"] },
  "system.catalog_index": { agent: "system", module: "jobs", label: "Analiza e një katalogu", entry: null,
    exits: { completed: "success", step_failed: "failure" }, emittedBy: ["src/app/api/catalogs/[id]/index/route.ts", systemEvents] },
  "system.prospect_scan": { agent: "system", module: "jobs", label: "Leximi i profilit të një klienti", entry: null,
    exits: { read: "success", not_found: "neutral", failed: "failure" }, emittedBy: ["src/lib/prospects/instagram-scan.ts"] },
  "system.account_deletion": { agent: "system", module: "jobs", label: "Fshirja e një llogarie", entry: null,
    exits: { completed: "success", step_failed: "failure" }, emittedBy: ["src/lib/account/deletion.ts"] },
  "system.booking_message": { agent: "system", module: "integrations", label: "Mesazhi për klientin për rezervimin (kujtesë ose vendim i stafit)", entry: null,
    exits: { sent: "success", skipped_window: "neutral", failed: "failure" }, emittedBy: ["src/lib/calendar/notices.ts"] },
  "system.ai_budget": { agent: "system", module: "jobs", label: "Buxheti ditor i modelit (rezervimi i një thirrjeje që nuk u mbyll)", entry: null,
    exits: { not_closed: "failure" }, emittedBy: ["src/lib/ai/budget.ts"] },
  "system.mobile_push": { agent: "system", module: "integrations", label: "Njoftimi në celular (porosi, rezervim, bisedë për stafin, Asistenti)", entry: null,
    exits: { delivered: "success", expired: "neutral", muted: "neutral", skipped: "neutral", device_removed: "neutral", step_failed: "failure" }, emittedBy: ["src/lib/mobile/notifications.ts"] },
  "system.agent_test": { agent: "system", module: "jobs", label: "Testimi i agjentit të një biznesi (kopja, radha dhe rezultatet)", entry: null,
    exits: { completed: "success", step_failed: "failure" }, emittedBy: ["src/lib/agent-testing/store.ts", systemEvents] },
  ...scheduledCapabilities,
};

export type CustomerCapability = keyof typeof customerCapabilities;
export const capabilities: Record<string, CapabilitySpec> = {
  "assistant.conversation_title": { agent: "assistant", module: "assistant", label: "Titulli nga konteksti i bisedës", entry: null,
    exits: { stored: "success", deferred: "neutral", failed: "failure" }, emittedBy: ["src/lib/conversations/semantic-title.ts", "src/lib/business-assistant/persistence.ts", "src/lib/conversations/workflow-queue.ts", "src/lib/agents/panel-chat/execute.ts"] }, ...customerCapabilities, ...assistantCapabilities, ...systemCapabilities,
  "assistant.report_chart": { agent: "assistant", module: "assistant", label: "Grafiku i porosive sipas ditëve", entry: "requested",
    exits: { stored: "success", store_failed: "failure", read_failed: "failure" }, emittedBy: ["src/lib/tracking/assistant-events.ts", "src/lib/business-assistant/report-chart.ts"] },
  "assistant.knowledge_check": { agent: "assistant", module: "knowledge", label: "Kontrolli i njohurisë para konfirmimit", entry: null,
    exits: { conflict: "success", overlap: "success", clean: "success", unavailable: "failure" }, emittedBy: ["src/lib/knowledge/write-check.ts"] },
  "assistant.reader": { agent: "assistant", module: "assistant", label: "Leximi i një burimi nga Asistenti (ndjekje, zbulime, mësime, porosi)", entry: null,
    exits: { read: "success", empty: "success", switched_off: "neutral", module_off: "neutral", not_found: "neutral", repeated: "neutral", limit: "neutral",
      denied: "failure", unavailable: "failure", not_recorded: "neutral", invalid: "neutral" }, emittedBy: ["src/lib/business-assistant/readers.ts", "src/lib/business-assistant/service.ts"] },
  // Step 1b: one analytics query (ref: the metric key; durationMs: the database read; reason: the refusal code). Never values.
  "assistant.analytics": { agent: "assistant", module: "assistant", label: "Një llogaritje analitike e Asistentit (metrika, periudha, krahasimi)", entry: null,
    exits: { read: "success", not_recorded: "neutral", module_off: "neutral", switched_off: "neutral", not_found: "neutral", invalid: "neutral",
      denied: "failure", unavailable: "failure" }, emittedBy: ["src/lib/business-assistant/analytics/executor.ts", "src/lib/business-assistant/readers.ts"] },
  "assistant.interaction": { agent: "assistant", module: "assistant", label: "Ndryshimi i periudhës, krahasimit ose kufirit në një përgjigje të kompozuar (vetëm lexim)", entry: null,
    exits: { read: "success", empty: "success", invalid: "neutral", off: "neutral", denied: "failure", switched_off: "neutral", module_off: "neutral", not_found: "neutral",
      unavailable: "failure", not_recorded: "neutral", view: "success" }, emittedBy: ["src/app/api/business-assistant/interaction/route.ts", "src/lib/business-assistant/interaction-view.ts"] },
  "assistant.operation_form": { agent: "assistant", module: "assistant", label: "Formular ose zbatim llogaritjeje i përgatitur si veprim për konfirmim (pa ndryshim para konfirmimit)", entry: null,
    exits: { offered: "success", prepared: "success", off: "neutral", invalid: "neutral", stale: "neutral", denied: "failure" },
    emittedBy: ["src/lib/business-assistant/service.ts", "src/app/api/business-assistant/operation/route.ts"] },
  "assistant.presentation": { agent: "assistant", module: "assistant", label: "Kompozimi i përgjigjes së Asistentit me metrika, grafikë ose tabela nga të dhënat e lexuara", entry: null,
    exits: { composed: "success", declined: "neutral", rejected: "failure" }, emittedBy: ["src/lib/business-assistant/service.ts"] },
  "assistant.planning": { agent: "assistant", module: "assistant", label: "Planifikimi i një kërkese te Asistenti, nga fillimi te përgjigja", entry: null,
    // refused: a business restriction stopped the request before anything changed (a module not in the package, a catalog
    // managed outside, a permission): expected, so neutral. gave_up keeps model contract, provider and infrastructure failures.
    // partial_from_readings: the planner gave up after reading and the owner got only what was read (P0-3), still a failure.
    exits: { answered: "success", gave_up: "failure", refused: "neutral", partial_from_readings: "failure" }, emittedBy: ["src/lib/business-assistant/service.ts"] },
  "assistant.turn": { agent: "assistant", module: "assistant", label: "Kërkesa e pronarit te Asistenti që u ndërpre", entry: null,
    exits: { interrupted: "failure", read_failed: "failure", refused: "neutral" }, emittedBy: ["src/lib/business-assistant/persistence.ts", "src/lib/business-assistant/failure-kind.ts"] },
  "assistant.stream": { agent: "assistant", module: "assistant", label: "Përgjigjja e Asistentit me hapat e punës (stream), deri te fundi i saj", entry: null,
    // The stream's own delivery, not the turn: a failed turn is judged by its own capabilities, and a disconnect is the owner
    // leaving (or the proxy cutting; the server cannot tell), so neither counts as a failure here. Read `disconnected` as a share.
    exits: { completed: "success", failed: "neutral", disconnected: "neutral" },
    emittedBy: ["src/app/api/business-assistant/route.ts", "src/lib/business-assistant/stream-response.ts"] },
  "assistant.read_data": { agent: "assistant", module: "assistant", label: "Të dhëna të lexuara para përgjigjes dhe seksioni shtesë i përgjigjes së ruajtur", entry: null,
    // Progressive Verified Data, Stage 1 (read-data.ts). sectioned / not_sectioned: the stored answer's supplementary section
    // (any transport; reason: bound, sectioned and not-retained counts, the bytes added, why units were left out). streamed:
    // one streamed request's transport counts (built, invalid, enqueued on the response, refused) and the reply's
    // dispositions, with its end; durationMs is the first enqueued unit, server time, never browser receipt.
    // Stage 2a (ASSISTANT_STREAM_DATA_READERS adds follow_up, order_detail): the same points; a follow-up or order unit is
    // one dataset; a read left out by an eligibility rule (evidence budget, standing) adds ":sk:<n>" before the end, only
    // when there were any, so a Stage 1 reason is unchanged.
    exits: { sectioned: "success", not_sectioned: "neutral", streamed: "neutral" },
    emittedBy: ["src/lib/business-assistant/service.ts", "src/app/api/business-assistant/route.ts"] },
  "assistant.configuration_review": { agent: "assistant", module: "assistant", label: "Kontrolli i pavarur para një ndryshimi konfigurimi", entry: null,
    exits: { passed: "success", clarified: "neutral", failed: "failure" }, emittedBy: ["src/lib/business-assistant/configuration-review.ts"] },
  "assistant.attention_understanding": { agent: "assistant", module: "assistant", label: "Kuptimi i një rasti te Aktiviteti me kërkesë të pronarit", entry: null,
    exits: { action_recommended: "success", no_action_needed: "success", insufficient_evidence: "neutral", unsupported_action: "success", reused: "neutral", failed: "failure" },
    emittedBy: ["src/lib/business-assistant/attention-understanding-service.ts"] },
  "assistant.attention_auto_reading": { agent: "assistant", module: "assistant", label: "Kuptimi automatik i një rasti te Aktiviteti (pa kërkesë të pronarit)", entry: null,
    exits: { action_recommended: "success", no_action_needed: "success", insufficient_evidence: "neutral", unsupported_action: "success", failed: "failure" },
    emittedBy: ["src/lib/business-assistant/attention-understanding-service.ts"] },
  "assistant.attention_findings": { agent: "assistant", module: "assistant", label: "Zbulimet javore nga bisedat e klientëve (lexim, verifikim, ruajtje)", entry: null,
    exits: { findings: "success", none: "success", unobserved: "neutral", failed: "failure" },
    emittedBy: ["src/lib/business-assistant/attention-findings-service.ts"] },
  "assistant.proactive_actions": { agent: "assistant", module: "assistant", label: "Përgatitja e një veprimi nga një rekomandim, miratimi dhe ekzekutimi i tij (faza 4)", entry: null,
    exits: { proposed: "success", no_action: "success", not_supported: "success", insufficient_evidence: "neutral", unchanged: "neutral", invalid: "failure", not_preparable: "failure",
      failed: "failure", rejected: "success", changed: "neutral", executed: "success", uncertain: "failure", asked_owner: "neutral" },
    emittedBy: ["src/lib/business-assistant/proactive-actions-service.ts"] },
  "assistant.learning_notes": { agent: "assistant", module: "assistant", label: "Vendimi i pronarit për një shënim të reflektimit (faza 6)", entry: null,
    exits: { accepted: "success", dismissed: "success", unchanged: "neutral", not_preparable: "failure" },
    emittedBy: ["src/lib/business-assistant/learning-service.ts"] },
  "assistant.message_blocks": { agent: "assistant", module: "assistant", label: "Ruajtja e tekstit të formatuar, kartave, tabelave dhe grafikëve në bisedë",
    entry: "prepared", exits: { stored: "success", store_failed: "failure" }, emittedBy: ["src/lib/tracking/assistant-events.ts"] },
};

/** The outcome a point counts as, or null when the capability does not declare it. */
export function outcomeOf(capability: string, point: string): Outcome | "entry" | null {
  const spec = capabilities[capability];
  if (!spec) return null;
  if (point === spec.entry) return "entry";
  return (spec.exits as Record<string, Outcome>)[point] ?? null;
}
