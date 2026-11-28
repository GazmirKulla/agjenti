import { createServiceSupabase } from "@/lib/supabase/service";
import { knowledgeSourceLabel } from "@/lib/knowledge/context";
import { readProfile, sectionLabels, statedSections } from "@/lib/business-profile/model";
import { readAgentBehavior } from "@/lib/agents/behavior";
import { KnowsSearch, type KnowsRow } from "./knows-search";

const catalogKinds: Record<string, string> = { pdf: "Dokument PDF", text: "Tekst", website: "Website", url: "Link" };
const lessonKinds: Record<string, string> = { style: "Stili", example: "Shembull përgjigjeje", workflow: "Mësim për një hap" };
const escalation: Record<string, string> = { handoff: "kalon bisedën te stafi", notify: "njofton stafin dhe vazhdon", off: "nuk thërret stafin" };
const clip = (text: string | null | undefined, max = 400) => (text ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/**
 * Mëso Agjentin → Çfarë di Agjenti: everything the agent reads, each with its kind, where it comes from, whether it is
 * in use and where it is edited. Read from the modules themselves (prices, calendars and the profile at the moment of
 * the question); nothing is copied here. A customer's own memory stays with their conversation and is not listed.
 */
export async function AgentKnows({ slug, businessId, pending }: { slug: string; businessId: string; pending: string[] }) {
  const base = `/b/${encodeURIComponent(slug)}`;
  const db = createServiceSupabase();
  const [business, knowledge, products, services, agent, catalogs, lessons, calendar, google] = await Promise.all([
    db.from("businesses").select("public_profile,agent_behavior").eq("id", businessId).maybeSingle(),
    db.from("knowledge_entries").select("id,title,body,intent_key,is_active,source,owner_edited_at").eq("business_id", businessId).order("sort_order").limit(500),
    db.from("products").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("is_active", true).is("archived_at", null),
    db.from("booking_services").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("is_active", true),
    db.from("ai_agents").select("instructions").eq("business_id", businessId).eq("is_active", true).maybeSingle(),
    db.from("catalogs").select("id,title,source_type,source_url,description,active,index_status").eq("business_id", businessId).order("updated_at", { ascending: false }).limit(100),
    db.from("agent_training_memories").select("id,kind,instruction,customer_message,desired_response,is_active").eq("business_id", businessId).order("updated_at", { ascending: false }).limit(300),
    db.from("business_calendar_settings").select("agent_booking_enabled").eq("business_id", businessId).maybeSingle(),
    db.from("google_calendar_connections").select("connected").eq("business_id", businessId).maybeSingle(),
  ]);
  if (business.error || knowledge.error) return <p className="muted-copy" role="alert">Informacioni i Agjentit nuk u lexua. Rifresko faqen.</p>;
  const profile = readProfile(business.data?.public_profile);
  const sections = statedSections(profile);
  const behavior = readAgentBehavior(business.data?.agent_behavior);
  // The proposals still waiting are under Për shqyrtim, not here: the agent does not read them.
  // Services' own entries are shown under Shërbimet; an entry without a kind (NULL) is ordinary knowledge.
  const entries = (knowledge.data ?? []).filter(entry => entry.intent_key !== "service" && !pending.includes(entry.id));
  const rows: KnowsRow[] = [
    { key: "profile", icon: "store", type: "business", kind: "Biznesi", title: sections.length ? sections.map(section => sectionLabels[section]).join(" · ") : "Profili publik",
      source: "Profili i biznesit", text: [profile.identity?.description, profile.contacts?.phone, profile.contacts?.email, profile.location?.address].filter(Boolean).join(" "),
      used: sections.length > 0, href: `${base}/agents/business`, edit: sections.length ? "Ndrysho" : "Plotëso" },
    ...(products.count ?? 0) > 0 ? [{ key: "products", icon: "products", type: "catalog" as const, kind: "Produktet", title: `${products.count} ${products.count === 1 ? "produkt publik" : "produkte publike"}`,
      source: "Çmimet lexohen nga produkti në çastin e pyetjes", text: "", used: true, href: `${base}/products`, edit: "Hap" }] : [],
    ...(services.count ?? 0) > 0 ? [{ key: "services", icon: "calendar", type: "calendar" as const, kind: "Shërbimet", title: `${services.count} ${services.count === 1 ? "shërbim aktiv" : "shërbime aktive"}`,
      source: "Shërbimet", text: "", used: true, href: `${base}/services`, edit: "Hap" }] : [],
    ...!calendar.error && calendar.data ? [{ key: "calendar", icon: "calendar", type: "calendar" as const, kind: "Kalendari",
      title: calendar.data.agent_booking_enabled ? "Agjenti kontrollon oraret e lira dhe rezervon" : "Agjenti nuk rezervon vetë",
      source: google.data?.connected ? "Google Calendar i lidhur · kontrollohet në çastin e kërkesës" : "Kalendari i Agjentit · kontrollohet në çastin e kërkesës",
      text: "", used: Boolean(calendar.data.agent_booking_enabled), href: `${base}/agents/bookings`, edit: "Ndrysho" }] : [],
    ...(catalogs.data ?? []).map(catalog => ({ key: `catalog:${catalog.id}`, icon: catalog.source_type === "url" || catalog.source_type === "website" ? "link" : "file", type: "catalog" as const,
      kind: catalogKinds[catalog.source_type] ?? "Katalog", title: catalog.title, source: catalog.source_url ? catalog.source_url.replace(/^https?:\/\//i, "") : "Ngarkuar nga ti",
      text: clip(catalog.description), used: catalog.active, href: `${base}/catalogs/${catalog.id}`, edit: "Ndrysho",
      note: !catalog.active && catalog.index_status !== "ready" ? "Ende po përgatitet" : undefined })),
    { key: "rules", icon: "agents", type: "rule", kind: "Rregullat", title: "Si flet dhe udhëzimet e shkruara", source: agent.data?.instructions?.trim() ? "Udhëzimet e Agjentit" : "Pa udhëzime të shkruara",
      text: clip(agent.data?.instructions, 1000), used: Boolean(agent.data), href: `${base}/agents`, edit: "Ndrysho" },
    { key: "escalation", icon: "agents", type: "rule", kind: "Rregullat", title: `Kur klienti është i pakënaqur, Agjenti ${escalation[behavior.escalation] ?? escalation.handoff}`,
      source: "Si flet dhe kur thërret stafin", text: "", used: behavior.escalation !== "off", href: `${base}/agents`, edit: "Ndrysho" },
    ...(lessons.data ?? []).map(lesson => ({ key: `lesson:${lesson.id}`, icon: "chat", type: "lesson" as const, kind: lessonKinds[lesson.kind] ?? "Mësim",
      title: clip(lesson.kind === "example" ? lesson.customer_message || lesson.instruction : lesson.instruction, 120) || "Mësim pa titull", source: "Mësimet e Agjentit",
      text: clip([lesson.instruction, lesson.customer_message, lesson.desired_response].filter(Boolean).join(" ")), used: lesson.is_active, href: `${base}/agents/memory`, edit: "Ndrysho" })),
    ...entries.map(entry => ({ key: entry.id, icon: "knowledge", type: "knowledge" as const, kind: "Njohuri", title: entry.title, source: knowledgeSourceLabel(entry.source, entry.owner_edited_at),
      text: clip(entry.body), used: entry.is_active, href: `${base}/knowledge?entry=${entry.id}`, edit: "Ndrysho" })),
  ];
  return <section className="panel section-pad learn-knows" aria-labelledby="learn-knows-title">
    <header>
      <h2 id="learn-knows-title">Çfarë lexon Agjenti kur u përgjigjet klientëve</h2>
      <p className="muted-copy">Çmimet, kalendarët dhe të dhënat e biznesit lexohen nga vendi i tyre në çastin e pyetjes. Kujtesa për një klient mbetet te biseda dhe profili i tij.</p>
    </header>
    <KnowsSearch rows={rows} />
  </section>;
}
