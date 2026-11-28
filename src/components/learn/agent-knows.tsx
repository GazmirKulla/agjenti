import Link from "next/link";
import { Icon } from "@/components/dashboard/icon";
import { createServiceSupabase } from "@/lib/supabase/service";
import { knowledgeSourceLabel } from "@/lib/knowledge/context";
import { readProfile, sectionLabels, statedSections } from "@/lib/business-profile/model";

type Row = { key: string; icon: string; kind: string; title: string; source: string; used: boolean; href: string; edit: string };

/**
 * Mëso Agjentin → Çfarë di Agjenti: everything the agent reads, each with its kind, where it comes from, whether it is
 * in use and where it is edited. Read from the modules themselves; nothing is copied here.
 */
export async function AgentKnows({ slug, businessId, pending }: { slug: string; businessId: string; pending: string[] }) {
  const base = `/b/${encodeURIComponent(slug)}`;
  const db = createServiceSupabase();
  const [business, knowledge, products, services, agent] = await Promise.all([
    db.from("businesses").select("public_profile").eq("id", businessId).maybeSingle(),
    db.from("knowledge_entries").select("id,title,intent_key,is_active,source,owner_edited_at").eq("business_id", businessId).order("sort_order").limit(500),
    db.from("products").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("is_active", true).is("archived_at", null),
    db.from("booking_services").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("is_active", true),
    db.from("ai_agents").select("instructions").eq("business_id", businessId).eq("is_active", true).maybeSingle(),
  ]);
  if (business.error || knowledge.error) return <p className="muted-copy" role="alert">Informacioni i Agjentit nuk u lexua. Rifresko faqen.</p>;
  const profile = readProfile(business.data?.public_profile);
  const sections = statedSections(profile);
  // The proposals still waiting are under Për shqyrtim, not here: the agent does not read them.
  // Services' own entries are shown under Shërbimet; an entry without a kind (NULL) is ordinary knowledge.
  const entries = (knowledge.data ?? []).filter(entry => entry.intent_key !== "service" && !pending.includes(entry.id));
  const rows: Row[] = [
    { key: "profile", icon: "store", kind: "Biznesi", title: sections.length ? sections.map(section => sectionLabels[section]).join(" · ") : "Profili publik", source: "Profili i biznesit",
      used: sections.length > 0, href: `${base}/agents/business`, edit: sections.length ? "Ndrysho" : "Plotëso" },
    ...(products.count ?? 0) > 0 ? [{ key: "products", icon: "products", kind: "Katalogu", title: `${products.count} ${products.count === 1 ? "produkt publik" : "produkte publike"}`, source: "Produktet",
      used: true, href: `${base}/products`, edit: "Hap" }] : [],
    ...(services.count ?? 0) > 0 ? [{ key: "services", icon: "calendar", kind: "Shërbimet", title: `${services.count} ${services.count === 1 ? "shërbim aktiv" : "shërbime aktive"} · oraret lexohen nga kalendari kur klienti pyet`, source: "Shërbimet dhe kalendari",
      used: true, href: `${base}/services`, edit: "Hap" }] : [],
    { key: "rules", icon: "agents", kind: "Rregullat", title: "Si flet, kur thërret stafin dhe udhëzimet", source: agent.data?.instructions?.trim() ? "Udhëzimet e Agjentit" : "Pa udhëzime të shkruara",
      used: Boolean(agent.data), href: `${base}/agents`, edit: "Ndrysho" },
    ...entries.map(entry => ({ key: entry.id, icon: "knowledge", kind: "Njohuri", title: entry.title, source: knowledgeSourceLabel(entry.source, entry.owner_edited_at),
      used: entry.is_active, href: `${base}/knowledge?entry=${entry.id}`, edit: "Ndrysho" })),
  ];
  return <section className="panel section-pad learn-knows" aria-labelledby="learn-knows-title">
    <header>
      <h2 id="learn-knows-title">Çfarë lexon Agjenti kur u përgjigjet klientëve</h2>
      <p className="muted-copy">Çmimet, kalendarët dhe të dhënat e biznesit lexohen nga vendi i tyre në çastin e pyetjes. Kujtesa për një klient mbetet te biseda e tij.</p>
    </header>
    <ul className="learn-knows-list">
      {rows.map(row => <li key={row.key}>
        <span className="profile-group-icon" aria-hidden="true"><Icon name={row.icon} size={18} /></span>
        <div>
          <b>{row.title}</b>
          <small><span className="learn-kind">{row.kind}</span> · {row.source}</small>
        </div>
        <span className={`status-badge ${row.used ? "status-connected" : "status-paused"}`}>{row.used ? "Përdoret" : "Nuk përdoret"}</span>
        <Link className="btn btn-ghost" href={row.href}>{row.edit}</Link>
      </li>)}
    </ul>
  </section>;
}
