import { createServiceSupabase } from "@/lib/supabase/service";
import { waitingLeadCriteria } from "@/lib/leads/model";
import { loadBusinessReport } from "@/lib/reports/service";
import { moduleDependencies, moduleRegistry } from "@/lib/dashboard/modules/registry";
import type { DashboardProfile, ModuleId } from "@/lib/dashboard/modules/types";
import { normalizeVisualDraft } from "@/lib/workflows/visual/model";
import { loadVisualVersion } from "@/lib/workflows/visual/store";
import { automaticStatus } from "@/lib/orchestration/automatic-process";
import { pendingReviewCount } from "@/lib/knowledge/pending-review";
import { homeModuleSplit } from "./modules";
import { RpcResult } from "@/lib/business-assistant/analytics/result";
import { COUNTED_ORDER_STATUSES } from "@/lib/business-assistant/analytics/catalog";
import { added, homeRange, periodDays, placedOrdersCard, type HomeCard, type HomeMessages, type HomeModuleLink, type HomePeriod } from "./model";

type Count = { count: number | null; error: unknown };
const n = (result: Count) => (result.error || result.count === null ? 0 : result.count);

/** Kreu: incoming messages, a card for each module that suits the business or
 * already holds its records (its count, what was added in the period and one
 * thing to act on, or the first step while it is empty), and every other
 * module as a link. Reads only; nothing is changed. */
export async function loadHomeModules(
  business: { id: string; slug: string },
  profile: Pick<DashboardProfile, "source" | "signals" | "enabledModules" | "hiddenModules">,
  period: HomePeriod,
  { userId, now = new Date() }: { userId: string; now?: Date },
) {
  const db = createServiceSupabase();
  const id = business.id;
  const base = `/b/${encodeURIComponent(business.slug)}`;
  const count = (table: string) => db.from(table).select("id", { count: "exact", head: true }).eq("business_id", id);
  const [{ data: settings }, { data: usedModules }, leadsRecorded, provision] = await Promise.all([
    db.from("businesses").select("timezone,lead_settings").eq("id", id).maybeSingle(),
    db.rpc("business_used_modules", { p_business: id }),
    // business_used_modules does not cover leads yet: a conversation that is (or was) a lead.
    count("conversations").not("lead_status", "is", null).limit(1),
    // Creating businesses for clients is a partner capability: only those who have it see invitations.
    db.rpc("can_execute_business_action", { p_business: id, p_user: userId, p_action: "business.provision", p_automated: false }),
  ]);
  const used = new Set<string>(Array.isArray(usedModules) ? usedModules : []);
  if (n(leadsRecorded)) used.add("leads");
  const split = homeModuleSplit(profile, used);
  const range = homeRange(period, settings?.timezone || "Europe/Tirane", now);
  const on = (module: ModuleId) => split.highlighted.includes(module);
  const since = (table: string) => count(table).gte("created_at", range.from);

  const messages = async (): Promise<HomeMessages> => {
    const days = Math.max(7, periodDays(period));
    const [inbound, replies, handoffs, report] = await Promise.all([
      since("messages").eq("direction", "inbound").eq("source", "customer"),
      since("messages").eq("direction", "outbound").eq("source", "agent"),
      // Conversations staff took over and that are still with them.
      db.from("conversation_states").select("conversation_id,conversations!inner(id)", { count: "exact", head: true })
        .eq("business_id", id).eq("conversations.business_id", id).eq("conversations.status", "paused")
        .or("collected->>staffHandoff.eq.true,and(collected->visual->>status.eq.handoff,or(collected->visual->>advisory.is.null,collected->visual->>advisory.eq.false))"),
      loadBusinessReport(id, days).catch(() => null),
    ]);
    return { inbound: n(inbound), agentReplies: n(replies), handoffs: n(handoffs),
      days: (report?.days ?? []).slice(-days).map((day) => ({ day: day.day, value: day.inbound })) };
  };

  const cards: Promise<HomeCard | null>[] = [];
  if (on("products")) cards.push((async () => {
    const live = () => count("products").is("archived_at", null).eq("item_kind", "product");
    const [total, fresh, priceless] = await Promise.all([live(), live().gte("created_at", range.from), live().is("price_amount", null)]);
    return { id: "products", label: "Produktet", icon: moduleRegistry.products.icon, href: `${base}/products`, value: n(total), caption: "produkte",
      detail: added(n(fresh), "të reja"), detailTone: "up",
      attention: n(priceless) ? { text: `${n(priceless)} pa çmim`, href: `${base}/products`, tone: "warning" } : undefined,
      empty: n(total) ? undefined : { text: "Agjenti u përgjigjet klientëve me produktet që shton këtu.",
        actions: [{ label: "Shto produkt", href: `${base}/products/new` }, { label: "Importo CSV", href: `${base}/products/new?method=csv` }] } };
  })());
  if (on("services")) cards.push((async () => {
    const [total, fresh, priceless] = await Promise.all([
      count("booking_services").eq("is_active", true),
      count("booking_services").eq("is_active", true).gte("created_at", range.from),
      count("booking_services").eq("is_active", true).is("price_amount", null).neq("price_mode", "request"),
    ]);
    return { id: "services", label: "Shërbimet", icon: moduleRegistry.services.icon, href: `${base}/services`, value: n(total), caption: "shërbime aktive",
      detail: added(n(fresh), "të reja"), detailTone: "up",
      attention: n(priceless) ? { text: `${n(priceless)} pa çmim`, href: `${base}/services`, tone: "warning" } : undefined,
      empty: n(total) ? undefined : { text: "Shto shërbimet që ofron, me çmimin dhe kohëzgjatjen.",
        actions: [{ label: "Shto shërbim", href: `${base}/services` }] } };
  })());
  if (on("orders")) cards.push((async () => {
    // Orders placed and their value per currency, from the shared SQL (no row limit); failed and awaiting
    // reconciliation stay an operational count of their own ("kërkojnë kontroll").
    const [read, problems] = await Promise.all([
      settings?.timezone ? db.rpc("assistant_analytics", { p_business: id, p_metric: "orders.value", p_from: range.from, p_to: range.tomorrowFrom,
        p_timezone: settings.timezone, p_group: null, p_filters: {}, p_sort: null, p_limit: 1 }) : null,
      count("orders").in("status", ["failed", "pending_reconciliation"]),
    ]);
    const parsed = read && !read.error ? RpcResult.safeParse(read.data) : null;
    const placed = parsed?.success ? placedOrdersCard(parsed.data)
      : { count: n(await count("orders").in("status", [...COUNTED_ORDER_STATUSES]).gte("created_at", range.from)), value: "" };
    return { id: "orders", label: "Porositë", icon: moduleRegistry.orders.icon, href: `${base}/orders`, value: placed.count, caption: "porosi të bëra në periudhë",
      detail: placed.value ? `vlera ${placed.value}` : undefined,
      attention: n(problems) ? { text: `${n(problems)} kërkojnë kontroll`, href: `${base}/orders`, tone: "danger" } : undefined,
      empty: used.has("orders") ? undefined : { text: "Porositë krijohen nga bisedat me klientët ose shtohen nga ti.",
        actions: [{ label: "Hap porositë", href: `${base}/orders` }] } };
  })());
  if (on("bookings")) cards.push((async () => {
    const booked = () => count("bookings").neq("status", "cancelled");
    const [today, tomorrow, unconfirmed] = await Promise.all([
      booked().gte("starts_at", range.todayFrom).lt("starts_at", range.tomorrowFrom),
      booked().gte("starts_at", range.tomorrowFrom).lt("starts_at", range.dayAfterFrom),
      count("bookings").eq("status", "pending").gte("starts_at", now.toISOString()),
    ]);
    return { id: "bookings", label: "Rezervimet", icon: moduleRegistry.bookings.icon, href: `${base}/bookings`, value: n(today), caption: "sot",
      detail: `${n(tomorrow)} nesër`,
      attention: n(unconfirmed) ? { text: `${n(unconfirmed)} pa konfirmuar`, href: `${base}/bookings`, tone: "warning" } : undefined,
      empty: used.has("bookings") ? undefined : { text: "Klientët rezervojnë në bisedë sipas shërbimeve dhe orarit tënd.",
        actions: [{ label: "Cakto orarin", href: `${base}/bookings?tab=settings` }] } };
  })());
  // Leads are the conversations whose customer showed buying interest (conversations.lead_status).
  if (on("leads")) cards.push((async () => {
    const waitingCriteria = waitingLeadCriteria(settings?.lead_settings, now.getTime());
    const open = () => count("conversations").in("lead_status", ["new", "contacted"]);
    const [total, fresh, waiting] = await Promise.all([
      open(), open().gte("lead_at", range.from),
      count("conversations").eq("lead_status", waitingCriteria.status).lt("lead_at", waitingCriteria.before),
    ]);
    return { id: "leads", label: "Të interesuar", icon: moduleRegistry.leads.icon, href: `${base}/inbox?lead=open`, value: n(total), caption: "biseda",
      detail: added(n(fresh), "të reja"), detailTone: "up",
      attention: n(waiting) ? { text: `${n(waiting)} presin përgjigje`, href: `${base}/inbox?lead=waiting`, tone: "warning" } : undefined,
      empty: n(total) ? undefined : { text: "Këtu dalin bisedat ku klienti tregoi interes, por ende nuk bleu.",
        actions: [{ label: "Hap bisedat", href: `${base}/inbox` }] } };
  })());
  if (on("customers")) cards.push((async () => {
    const [total, fresh] = await Promise.all([count("customers").is("archived_at", null), since("customers").is("archived_at", null)]);
    return { id: "customers", label: "Klientët", icon: moduleRegistry.customers.icon, href: `${base}/customers`, value: n(total), caption: "gjithsej",
      detail: added(n(fresh), "të rinj"), detailTone: "up",
      empty: n(total) ? undefined : { text: "Klientët shtohen vetë nga bisedat; mund t'i shtosh edhe ti.",
        actions: [{ label: "Hap klientët", href: `${base}/customers` }] } };
  })());
  if (on("knowledge")) cards.push((async () => {
    const [total, proposed] = await Promise.all([
      count("knowledge_entries").eq("is_active", true),
      pendingReviewCount(db, id).catch(() => 0),
    ]);
    return { id: "knowledge", label: "Njohuritë", icon: moduleRegistry.knowledge.icon, href: `${base}/knowledge`, value: n(total), caption: "aktive",
      attention: proposed ? { text: `${proposed} për konfirmim`, href: `${base}/knowledge`, tone: "warning" } : undefined,
      empty: n(total) || proposed ? undefined : { text: "Agjenti përgjigjet vetëm me atë që di: politikat, oraret, pyetjet e shpeshta.",
        actions: [{ label: "Shto njohuri", href: `${base}/knowledge` }] } };
  })());
  if (on("catalogs")) cards.push((async () => {
    const [total, failed] = await Promise.all([count("catalogs").eq("active", true), count("catalogs").eq("index_status", "failed")]);
    return { id: "catalogs", label: "Katalogët", icon: moduleRegistry.catalogs.icon, href: `${base}/catalogs`, value: n(total), caption: "aktivë",
      attention: n(failed) ? { text: `${n(failed)} me gabim`, href: `${base}/catalogs`, tone: "danger" } : undefined,
      empty: n(total) ? undefined : { text: "Ngarko katalogë ose dokumente që Agjenti t'i përdorë në përgjigje.",
        actions: [{ label: "Ngarko katalog", href: `${base}/catalogs` }] } };
  })());

  // The hours card belongs to Rezervimet: the calendar has no menu entry of its own.
  if (on("bookings")) cards.push((async () => {
    const [{ data: calendar, error }, { data: google }] = await Promise.all([
      db.from("business_calendar_settings").select("hours,agent_booking_enabled").eq("business_id", id).maybeSingle(),
      db.from("google_calendar_connections").select("connected").eq("business_id", id).maybeSingle(),
    ]);
    if (error) throw error;
    const days = new Set((Array.isArray(calendar?.hours) ? calendar.hours : []).map((slot: { day?: unknown }) => slot?.day)).size;
    return { id: "calendar", label: "Orari i rezervimeve", icon: moduleRegistry.calendar.icon, href: `${base}/bookings?tab=settings`, value: days, caption: "ditë pune në javë",
      detail: google?.connected ? "Google Calendar i lidhur" : undefined,
      attention: calendar && !calendar.agent_booking_enabled ? { text: "Agjenti nuk rezervon vetë", href: `${base}/agents/bookings`, tone: "warning" } : undefined,
      empty: calendar ? undefined : { text: "Cakto ditët dhe orët kur pranon rezervime.", actions: [{ label: "Cakto orarin", href: `${base}/bookings?tab=settings` }] } };
  })());
  if (on("workflows")) cards.push((async () => {
    const [{ data: row, error }, linear] = await Promise.all([
      db.from("visual_workflows").select("draft,published_version_id,enabled").eq("business_id", id).maybeSingle(),
      // Earlier linear workflows still serve products that are bound to them.
      count("workflows"),
    ]);
    if (error) throw error;
    const draft = row ? normalizeVisualDraft(row.draft) : null;
    const published = row?.published_version_id ? (await loadVisualVersion(id, row.published_version_id))?.graph ?? null : null;
    const drafted = draft?.version === 2 ? draft.flows.map((flow) => flow.id) : [];
    const live = published?.version === 2 ? published.flows.map((flow) => flow.id) : [];
    const visual = new Set([...drafted, ...live]).size;
    const total = visual + n(linear);
    const unpublished = drafted.filter((flowId) => !live.includes(flowId)).length;
    const active = row?.enabled ? live.length : 0;
    return { id: "workflows", label: "Procesi i Agjentit", icon: moduleRegistry.workflows.icon, href: `${base}/workflows`, value: total, caption: "rrjedha",
      detail: visual ? (active ? `${active} aktive` : "asnjë aktive") : undefined,
      attention: unpublished ? { text: `${unpublished} të papublikuara`, href: `${base}/workflows`, tone: "warning" } : undefined,
      empty: total ? undefined : await automaticEmpty(id, `${base}/agents/process`) };
  })());
  if (provision.data === true) cards.push((async () => {
    const invitations = () => db.from("business_invitations").select("id", { count: "exact", head: true }).eq("source_business_id", id);
    const nowIso = now.toISOString();
    const [waiting, accepted, expired, ever] = await Promise.all([
      invitations().eq("status", "pending").gt("expires_at", nowIso),
      invitations().eq("status", "accepted").gte("accepted_at", range.from),
      invitations().eq("status", "pending").lte("expires_at", nowIso),
      invitations().limit(1),
    ]);
    const href = `${base}/settings/actions`;
    return { id: "invitations", label: "Ftesat", icon: "customers", href, value: n(waiting), caption: "në pritje",
      detail: added(n(accepted), "të pranuara"), detailTone: "up",
      attention: n(expired) ? { text: `${n(expired)} të skaduara`, href, tone: "warning" } : undefined,
      empty: n(ever) ? undefined : { text: "Përgatit një biznes për një klient dhe dërgoji ftesën e pronësisë me email.",
        actions: [{ label: "Krijo biznes për klient", href }] } };
  })());

  const link = (id: ModuleId): HomeModuleLink => ({
    id, label: moduleRegistry[id].label, description: moduleRegistry[id].description, icon: moduleRegistry[id].icon,
    href: `${base}/${moduleRegistry[id].path}`,
    requires: [...(moduleDependencies[id].requires ?? []), ...(moduleDependencies[id].requiresAny ?? [])].map((dep) => moduleRegistry[dep].label),
  });

  const [inbox, ...rest] = await Promise.all([
    profile.enabledModules.includes("inbox") ? messages().catch(() => null) : Promise.resolve(null),
    ...cards.map((card) => card.catch(() => null)),
  ]);
  // Module order; invitations, which are not a module, come last.
  const order = (card: HomeCard) => { const at = split.highlighted.indexOf(card.id as ModuleId); return at < 0 ? split.highlighted.length : at; };
  return {
    period, messages: inbox,
    cards: rest.filter((card): card is HomeCard => !!card).sort((a, b) => order(a) - order(b)),
    others: split.others.map(link),
  };
}

/** Without a process of the owner's, the agent works with its automatic one: say what it does now, or what is missing. */
async function automaticEmpty(businessId: string, href: string) {
  const status = await automaticStatus(businessId);
  const missing = status?.readiness.find((r) => !r.ready);
  const text = !status ? "Procesi i Agjentit nuk u verifikua. Hap faqen për ta parë."
    : status.active ? "Agjenti ndjek procesin e zakonshëm, pa e vizatuar ti. Një proces i posaçëm është opsional."
    : `Agjenti ende nuk merr porosi apo rezervime. ${missing?.reason ?? ""}`.trim();
  return { text, actions: [{ label: "Shiko çfarë bën Agjenti", href }] };
}
