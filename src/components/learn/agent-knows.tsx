import { createServiceSupabase } from "@/lib/supabase/service";
import type { LiveSource } from "@/lib/knowledge/live-source-model";
import { knowledgeSourceLabel } from "@/lib/knowledge/context";
import { hoursText, readProfile, sectionLabels, statedSections, type BusinessProfile } from "@/lib/business-profile/model";
import { readAgentBehavior } from "@/lib/agents/behavior";
import { agentUseLabels, type AgentUse } from "@/lib/catalogs/model";
import { KnowsSearch, type KnowsRow } from "./knows-search";

const catalogKinds: Record<string, string> = { pdf: "Dokument PDF", text: "Tekst", website: "Website", url: "Link" };
const lessonKinds: Record<string, string> = { style: "Stili", example: "Shembull përgjigjeje", workflow: "Mësim për një hap" };
const escalation: Record<string, string> = { handoff: "kalon bisedën te stafi", notify: "njofton stafin dhe vazhdon", off: "nuk thërret stafin" };
const clip = (text: string | null | undefined, max = 400) => (text ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** What one profile section says, as the owner would read it. */
function sectionLines(profile: BusinessProfile, section: "identity" | "contacts" | "location" | "hours"): string[] {
  if (section === "identity") return [profile.identity?.description, profile.identity?.activity && `Veprimtaria: ${profile.identity.activity}`].filter(Boolean) as string[];
  if (section === "contacts") return [profile.contacts?.phone && `Telefoni: ${profile.contacts.phone}`, profile.contacts?.email && `Email: ${profile.contacts.email}`,
    profile.contacts?.website && `Website: ${profile.contacts.website}`, ...(profile.contacts?.socials ?? []).map(social => `${social.network}: ${social.url}`)].filter(Boolean) as string[];
  if (section === "location") return [profile.location?.address, profile.location?.directions].filter(Boolean) as string[];
  const hours = hoursText(profile.hours);
  return hours ? hours.split("\n").filter(Boolean) : [];
}

/**
 * Mëso Agjentin → Çfarë di Agjenti: everything the agent reads, each with its kind, where it comes from, whether it is
 * in use, and the item itself to open, edit or remove. Read from the modules themselves (prices, calendars and the
 * profile at the moment of the question); nothing is copied here. A customer's own memory stays with their conversation.
 */
export async function AgentKnows({ slug, businessId, pending, open }: { slug: string; businessId: string; pending: string[]; open?: string }) {
  const base = `/b/${encodeURIComponent(slug)}`;
  const db = createServiceSupabase();
  const [business, knowledge, products, services, agent, catalogs, lessons, calendar, google, liveReads] = await Promise.all([
    db.from("businesses").select("public_profile,agent_behavior").eq("id", businessId).maybeSingle(),
    db.from("knowledge_entries").select("id,title,body,format,intent_key,is_active,source,owner_edited_at,updated_at,live_source").eq("business_id", businessId).order("sort_order").limit(500),
    db.from("products").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("is_active", true).is("archived_at", null),
    db.from("booking_services").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("is_active", true),
    db.from("ai_agents").select("instructions").eq("business_id", businessId).eq("is_active", true).maybeSingle(),
    db.from("catalogs").select("*").eq("business_id", businessId).order("updated_at", { ascending: false }).limit(100),
    db.from("agent_training_memories").select("id,kind,instruction,customer_message,desired_response,is_active,revision").eq("business_id", businessId).order("updated_at", { ascending: false }).limit(300),
    db.from("business_calendar_settings").select("agent_booking_enabled").eq("business_id", businessId).maybeSingle(),
    db.from("google_calendar_connections").select("connected").eq("business_id", businessId).maybeSingle(),
    // The last read of each live source: shown with the entry, never as configuration.
    db.from("knowledge_live_reads").select("knowledge_entry_id,status,read_at,error_code,url").eq("business_id", businessId).limit(500),
  ]);
  if (business.error || knowledge.error) return <p className="muted-copy" role="alert">Informacioni i Agjentit nuk u lexua. Rifresko faqen.</p>;
  const profile = readProfile(business.data?.public_profile);
  const behavior = readAgentBehavior(business.data?.agent_behavior);
  // The proposals still waiting are under Për shqyrtim, not here: the agent does not read them.
  // Services' own entries are shown under Shërbimet; an entry without a kind (NULL) is ordinary knowledge.
  const entries = (knowledge.data ?? []).filter(entry => entry.intent_key !== "service" && !pending.includes(entry.id));
  const sections = statedSections(profile).filter(section => section !== "identity" || sectionLines(profile, "identity").length);
  const rows: KnowsRow[] = [
    ...sections.map(section => ({ key: `profile:${section}`, icon: section === "hours" ? "clock" : section === "location" ? "pin" : "store", type: "business" as const, kind: "Biznesi",
      title: sectionLabels[section], source: "Profili i biznesit", text: sectionLines(profile, section).join(" "), used: true,
      detail: { kind: "profile" as const, lines: sectionLines(profile, section), href: `${base}/agents/business#profile-${section}` } })),
    ...!sections.length ? [{ key: "profile", icon: "store", type: "business" as const, kind: "Biznesi", title: "Profili publik", source: "Profili i biznesit nuk thotë ende kontakte, adresë apo orar", text: "", used: false,
      detail: { kind: "link" as const, href: `${base}/agents/business`, label: "Plotëso profilin", note: "Kontaktet, adresa dhe orari që u jep Agjenti klientëve." } }] : [],
    ...(products.count ?? 0) > 0 ? [{ key: "products", icon: "products", type: "catalog" as const, kind: "Produktet", title: `${products.count} ${products.count === 1 ? "produkt publik" : "produkte publike"}`,
      source: "Çmimet lexohen nga produkti në çastin e pyetjes", text: "", used: true,
      detail: { kind: "link" as const, href: `${base}/products`, label: "Hap produktet", note: "Agjenti ofron produktet publike dhe merr porosi për to. Çmimet dhe stoku lexohen nga produkti." } }] : [],
    ...(services.count ?? 0) > 0 ? [{ key: "services", icon: "calendar", type: "calendar" as const, kind: "Shërbimet", title: `${services.count} ${services.count === 1 ? "shërbim aktiv" : "shërbime aktive"}`,
      source: "Shërbimet", text: "", used: true, detail: { kind: "link" as const, href: `${base}/services`, label: "Hap shërbimet", note: "Agjenti ofron shërbimet aktive." } }] : [],
    ...!calendar.error && calendar.data ? [{ key: "calendar", icon: "calendar", type: "calendar" as const, kind: "Kalendari",
      title: calendar.data.agent_booking_enabled ? "Agjenti kontrollon oraret e lira dhe rezervon" : "Agjenti nuk rezervon vetë",
      source: google.data?.connected ? "Google Calendar i lidhur · kontrollohet në çastin e kërkesës" : "Kalendari i Agjentit · kontrollohet në çastin e kërkesës", text: "", used: Boolean(calendar.data.agent_booking_enabled),
      detail: { kind: "link" as const, href: `${base}/agents/bookings`, label: "Ndrysho", note: "Disponueshmëria kontrollohet në kalendar në çastin e kërkesës." } }] : [],
    ...(catalogs.data ?? []).map(catalog => ({ key: `catalog:${catalog.id}`, icon: catalog.source_type === "url" || catalog.source_type === "website" ? "link" : "file", type: "catalog" as const,
      kind: catalogKinds[catalog.source_type] ?? "Katalog", title: catalog.title, source: catalog.source_url ? String(catalog.source_url).replace(/^https?:\/\//i, "") : "Ngarkuar nga ti",
      text: clip(catalog.description), used: Boolean(catalog.active), note: !catalog.active && catalog.index_status !== "ready" ? "Ende po përgatitet" : undefined,
      detail: { kind: "catalog" as const, id: catalog.id, url: catalog.source_url ?? null, description: catalog.description ?? "", use: (agentUseLabels[(catalog.agent_use ?? "both") as AgentUse] ?? agentUseLabels.both).label, href: `${base}/catalogs/${catalog.id}?nga=agents/learn#catalog-agent-use` } })),
    { key: "rules", icon: "agents", type: "rule", kind: "Rregullat", title: "Si flet dhe udhëzimet e shkruara", source: agent.data?.instructions?.trim() ? "Udhëzimet e Agjentit" : "Pa udhëzime të shkruara",
      text: clip(agent.data?.instructions, 1000), used: Boolean(agent.data),
      detail: { kind: "instructions" as const, text: agent.data?.instructions ?? "", href: `${base}/agents` } },
    { key: "escalation", icon: "agents", type: "rule", kind: "Rregullat", title: `Kur klienti është i pakënaqur, Agjenti ${escalation[behavior.escalation] ?? escalation.handoff}`,
      source: "Si flet dhe kur thërret stafin", text: "", used: behavior.escalation !== "off", detail: { kind: "escalation" as const, on: behavior.escalation !== "off", href: `${base}/agents` } },
    ...(lessons.data ?? []).map(lesson => ({ key: `lesson:${lesson.id}`, icon: "chat", type: "lesson" as const, kind: lessonKinds[lesson.kind] ?? "Mësim",
      title: clip(lesson.kind === "example" ? lesson.customer_message || lesson.instruction : lesson.instruction, 120) || "Mësim pa titull", source: "Mësimet e Agjentit",
      text: clip([lesson.instruction, lesson.customer_message, lesson.desired_response].filter(Boolean).join(" ")), used: lesson.is_active,
      detail: { kind: "lesson" as const, id: lesson.id, revision: lesson.revision, instruction: lesson.instruction ?? "", customer: lesson.customer_message ?? "", reply: lesson.desired_response ?? "", href: `${base}/agents/memory` } })),
    ...entries.map(entry => ({ key: entry.id, icon: "knowledge", type: "knowledge" as const, kind: "Njohuri", title: entry.title, source: knowledgeSourceLabel(entry.source, entry.owner_edited_at),
      text: clip(entry.body), used: entry.is_active,
      detail: { kind: "knowledge" as const, id: entry.id, title: entry.title, body: entry.body, format: entry.format ?? null, active: entry.is_active, updatedAt: entry.updated_at,
        evidence: typeof (entry.source as { evidence?: unknown } | null)?.evidence === "string" ? (entry.source as { evidence: string }).evidence : null,
        liveSource: (entry.live_source as LiveSource | null) ?? null,
        liveRead: (() => {
          const read = (liveReads.data ?? []).find(row => row.knowledge_entry_id === entry.id && row.url === (entry.live_source as LiveSource | null)?.url);
          return read ? { status: read.status as "pending" | "ok" | "failed", readAt: read.read_at as string | null, error: read.error_code as string | null } : null;
        })() } })),
  ];
  return <section className="panel section-pad learn-knows" aria-labelledby="learn-knows-title">
    <header>
      <h2 id="learn-knows-title">Çfarë lexon Agjenti kur u përgjigjet klientëve</h2>
      <p className="muted-copy">Hap një rresht për ta parë ose për të kaluar te cilësimi përkatës. Çmimet, kalendarët dhe të dhënat e biznesit lexohen nga vendi i tyre në çastin e pyetjes.</p>
    </header>
    <KnowsSearch slug={slug} rows={rows} open={open} />
  </section>;
}
