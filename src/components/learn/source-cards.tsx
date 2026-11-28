import Link from "next/link";
import { Icon } from "@/components/dashboard/icon";
import { createServiceSupabase } from "@/lib/supabase/service";
import { loadLearningSettings, INSTAGRAM_MESSAGE_LIMIT } from "@/lib/conversation-learning/settings";
import { agentUseLabels, type AgentUse } from "@/lib/catalogs/model";
import { LinkSourceAdd } from "./link-source-add";

const day = (value: string) => new Intl.DateTimeFormat("sq-AL", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Tirane" }).format(new Date(value));

/**
 * Burimet → Lexo bisedat me klientët: the channels and periods the system can really read, said as they are (Meta's
 * limits included), and the way in to Mëso nga bisedat, which proposes lessons with personal data removed.
 */
export async function ConversationReach({ slug, businessId }: { slug: string; businessId: string }) {
  const db = createServiceSupabase();
  const [instagram, whatsapp, stored, settings] = await Promise.all([
    db.from("instagram_connections").select("username").eq("business_id", businessId).eq("status", "connected").maybeSingle(),
    db.from("whatsapp_connections").select("status").eq("business_id", businessId).maybeSingle(),
    db.from("conversations").select("channel,last_message_at,created_at").eq("business_id", businessId).order("created_at", { ascending: true }).limit(1),
    loadLearningSettings().then(result => result.settings).catch(() => null),
  ]);
  const { count } = await db.from("conversations").select("id", { count: "exact", head: true }).eq("business_id", businessId);
  const since = stored.data?.[0]?.created_at;
  const days = settings?.lookback_days ?? 90;
  const channels = [
    { key: "instagram", icon: "instagram", name: "Instagram", connected: Boolean(instagram.data),
      reach: instagram.data
        ? `Bisedat aktive në ${days} ditët e fundit${settings?.instagram_history === false ? "" : ", edhe nga para lidhjes"}; ${INSTAGRAM_MESSAGE_LIMIT} mesazhet e fundit të çdo bisede (kufi i Meta-s).`
        : "Pa llogari të lidhur. Mund të ngarkosh eksportin e Instagram-it: aty lexohet çdo periudhë që përmban." },
    { key: "whatsapp", icon: "whatsapp", name: "WhatsApp", connected: whatsapp.data?.status === "connected",
      reach: whatsapp.data?.status === "connected" ? "Vetëm bisedat që kanë kaluar nga Agjenti; Meta nuk jep historikun e mëparshëm." : "Nuk është i lidhur." },
  ];
  return <section className="panel section-pad learn-source" aria-labelledby="learn-conversations-title">
    <header className="learn-source-head">
      <span className="profile-group-icon" aria-hidden="true"><Icon name="chat" size={20} /></span>
      <div>
        <h2 id="learn-conversations-title">Lexo bisedat me klientët</h2>
        <p className="muted-copy">Nga bisedat e vërteta Agjenti propozon mësime për biznesin: pyetjet e shpeshta, faktet dhe si shkruan ti. Emrat, telefonat dhe email-et hiqen para leximit.</p>
      </div>
    </header>
    <ul className="learn-reach">
      {channels.map(channel => <li key={channel.key}>
        <Icon name={channel.icon} size={18} />
        <span><b>{channel.name}</b><small>{channel.reach}</small></span>
        <span className={`status-badge ${channel.connected ? "status-connected" : "status-paused"}`}>{channel.connected ? "I lidhur" : "Jo i lidhur"}</span>
      </li>)}
    </ul>
    <p className="muted-copy learn-reach-note">{count ? `Në Inbox ruhen ${count} biseda${since ? `, që nga ${day(since)}` : ""}.` : "Inbox-i nuk ka ende biseda të ruajtura."}</p>
    <div className="learn-source-actions">
      <Link className="btn btn-primary" href={`/b/${encodeURIComponent(slug)}/agents/training`}>Lexo bisedat</Link>
      {!instagram.data && <Link className="btn btn-ghost" href={`/b/${encodeURIComponent(slug)}/integrations`}>Lidh Instagram-in</Link>}
    </div>
  </section>;
}

/** Burimet → the approved links and documents, each with how the agent uses it, and adding a new one. */
export async function LinkSources({ slug, businessId, enabled }: { slug: string; businessId: string; enabled: boolean }) {
  const base = `/b/${encodeURIComponent(slug)}`;
  // "*": agent_use exists only after its migration; until then every link counts as both.
  const { data, error } = enabled
    ? await createServiceSupabase().from("catalogs").select("*").eq("business_id", businessId).order("updated_at", { ascending: false }).limit(50)
    : { data: [], error: null };
  return <section className="panel section-pad learn-source" aria-labelledby="learn-links-title">
    <header className="learn-source-head">
      <span className="profile-group-icon" aria-hidden="true"><Icon name="link" size={20} /></span>
      <div>
        <h2 id="learn-links-title">Shto website, faqe ose link</h2>
        <p className="muted-copy">Një faqe e politikave, një listë çmimesh, një katalog. Zgjidh nëse Agjenti e lexon, ia dërgon klientit kur lidhet me pyetjen, apo të dyja. E kontrollon para se të përdoret.</p>
      </div>
    </header>
    {!enabled ? <p className="muted-copy">Linket dhe dokumentet kërkojnë modulin Katalogët. <Link className="inline-link" href={`${base}/settings#modules`}>Ndize te Cilësimet</Link></p> : <>
      {error && <p className="muted-copy" role="alert">Linket nuk u lexuan. Rifresko faqen.</p>}
      {(data ?? []).length > 0 && <ul className="learn-reach">
        {(data ?? []).map(link => {
          const use = agentUseLabels[(link as { agent_use?: AgentUse }).agent_use ?? "both"] ?? agentUseLabels.both;
          return <li key={link.id}>
            <Icon name={link.source_url ? "link" : "file"} size={18} />
            <span><b>{link.title}</b><small>{use.label}{link.source_url ? ` · ${link.source_url.replace(/^https?:\/\//i, "")}` : ""}</small></span>
            <span className={`status-badge ${link.active ? "status-connected" : "status-paused"}`}>{link.active ? "Përdoret" : link.index_status === "ready" || link.index_status === "review" ? "Pret konfirmimin" : link.index_status === "failed" ? "Leximi dështoi" : "Po përgatitet"}</span>
            <Link className="btn btn-ghost" href={`${base}/catalogs/${link.id}?nga=agents/learn`}>Hap</Link>
          </li>;
        })}
      </ul>}
      <LinkSourceAdd slug={slug} />
    </>}
  </section>;
}
