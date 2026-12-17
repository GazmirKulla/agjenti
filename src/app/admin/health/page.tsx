import { detectorLabels } from "@/lib/business-assistant/attention-model";
import { DataChart } from "@/components/charts/data-chart";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeading } from "@/components/dashboard/ui";
import { getSessionUser, isPlatformAdmin } from "@/lib/tenant/access";
import { createServiceSupabase } from "@/lib/supabase/service";
import { loadAttention, loadAttentionFeedback, loadCapabilityHealth, loadRecentFailures, type CapabilityHealth } from "@/lib/tracking/health";
import { capabilityName, exitLabel, failureKind, failureKindLabels, groupOf, moduleLabels } from "@/lib/tracking/labels";
import { capabilities } from "@/lib/tracking/capabilities";
import type { AgentKind } from "@/lib/tracking/capabilities";
import { loadSuggestionOutcomes } from "@/lib/conversations/suggestion-outcomes-service";
import type { OutcomeSummary } from "@/lib/conversations/suggestion-outcomes";
import { HealthTabs } from "./tabs";
import s from "./health.module.css";

export const metadata = { title: "Shëndeti i Agjentit | Agjenti.app" };
const periods = [1, 7, 30] as const;
const agents: Record<AgentKind, { title: string; hint: string }> = {
  customer: { title: "Agjenti i klientëve", hint: "Bisedat me klientët në Instagram dhe WhatsApp" },
  assistant: { title: "Asistenti i biznesit", hint: "Kërkesat e pronarëve te paneli" },
  system: { title: "Platforma", hint: "Punët në sfond dhe integrimet: Instagram, WhatsApp, Google, POK" },
};
const noticeKinds: Record<string, string> = { ...detectorLabels, conversation: "Plan i pambyllur te Asistenti", operation_plan: "Plan me hapa", workflow: "Proces i papublikuar", agent_draft: "Udhëzime të pazbatuara",
  knowledge_review: "Rishikimi i njohurive", handoff: "Biseda te stafi", booking_sync: "Sinkronizimi i rezervimeve", knowledge_request: "Pyetje pa përgjigje" };
const num = (value: number) => value.toLocaleString("sq-AL");
const percent = (value: number | null) => value === null ? "—" : `${Math.round(value * 100)}%`;
const when = (value: string | null) => value ? new Intl.DateTimeFormat("sq-AL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Tirane" }).format(new Date(value)) : "asnjëherë";
const dayShort = (value: string) => new Intl.DateTimeFormat("sq-AL", { day: "numeric", month: "short", timeZone: "Europe/Tirane" }).format(new Date(`${value}T12:00:00Z`));

const Legend = ({ handoff = true }: { handoff?: boolean }) => <div className={s.legend} aria-label="Legjenda">
  <span><i className={`${s.swatch} ${s.success}`} />Shkoi mirë</span>
  <span><i className={`${s.swatch} ${s.failure}`} />Shkoi keq</span>
  {handoff && <span><i className={`${s.swatch} ${s.handoff}`} />Te stafi</span>}
  <span><i className={`${s.swatch} ${s.neutral}`} />Pa gjykim: mbaroi pa rezultat për t’u gjykuar (p.sh. pa përgjigje sepse përgjigjet automatike janë të fikura, ose një propozim që pret konfirmim)</span>
</div>;

/** Outcomes as one bar: each segment sized by its count, with the figures as hover text. */
function OutcomeBar({ item }: { item: Pick<CapabilityHealth, "success" | "failure" | "handoff" | "neutral"> }) {
  const parts = [["success", item.success, "Mirë"], ["failure", item.failure, "Keq"], ["handoff", item.handoff, "Te stafi"], ["neutral", item.neutral, "Pa gjykim"]] as const;
  const total = parts.reduce((sum, [, n]) => sum + n, 0);
  const text = parts.map(([, n, label]) => `${label} ${num(n)}`).join(" · ");
  return <div className={`${s.bar} ${total ? "" : s.barEmpty}`} title={total ? text : "Asnjë dalje"} role="img" aria-label={total ? text : "Asnjë dalje"}>
    {parts.filter(([, n]) => n > 0).map(([key, n]) => <i key={key} className={s[key]} style={{ flexGrow: n }} />)}
  </div>;
}

/** Stacked daily columns for one agent: good, bad and to staff; hover a day for its figures. */
function DailyChart({ days, value }: { days: string[]; value: (day: string, outcome: string) => number }) {
  return <DataChart data={{ title: "Rezultatet ditë pas dite", kind: "stacked",
    categories: days.map(day => ({ key: day, label: dayShort(day) })),
    series: ([{ key: "success", label: "Mirë", tone: "success" }, { key: "failure", label: "Keq", tone: "danger" }, { key: "handoff", label: "Te stafi", tone: "warning" }] as const)
      .map(series => ({ ...series, values: days.map(day => value(day, series.key)) })),
  }} />;
}

/**
 * Platform Admin: what the agents did and how it ended. Per agent a headline success rate, per day a chart,
 * per module the capabilities with their outcomes, reasons and example conversations; then the capabilities
 * that recorded nothing and the ones not tracked at all.
 */
/** One row of the suggestion outcomes: counts only, never message text. */
function SuggestionRow({ name, summary }: { name: string; summary: OutcomeSummary }) {
  const o = summary.outcomes, c = summary.channels;
  const app = c.instagram_app.exact + c.instagram_app.different + c.whatsapp_app.exact + c.whatsapp_app.different;
  return <tr><td>{name}</td>{[summary.total, o.exact, o.different, o.no_reply, o.window_open, o.interrupted, o.superseded, o.nothing_suggested, c.agjenti.exact + c.agjenti.different, app]
    .map((n, i) => <td key={i} className="text-center">{num(n)}</td>)}
    <td className="text-center">{summary.medianAfterMs === null ? "—" : `${num(Math.round(summary.medianAfterMs / 60_000))} min`}</td></tr>;
}

export default async function AgentHealthPage({ searchParams }: { searchParams: Promise<{ days?: string; business?: string; outcome?: string }> }) {
  const user = await getSessionUser();
  if (!user || !(await isPlatformAdmin(user.id))) redirect("/auth/continue");
  const query = await searchParams;
  const failuresOnly = query.outcome === "failure";
  const days = periods.find(p => String(p) === query.days) ?? 7;
  const { data: businesses } = await createServiceSupabase().from("businesses").select("id,name,slug").order("name").limit(500);
  const business = businesses?.find(b => b.id === query.business) ?? null;
  const [report, failures, attention, pilot, suggestions] = await Promise.all([loadCapabilityHealth(days, business?.id ?? null), loadRecentFailures(days, business?.id ?? null), loadAttention(business?.id ?? null), loadAttentionFeedback(days, business?.id ?? null), loadSuggestionOutcomes(days, business?.id ?? null)]);
  const nameOf = new Map((businesses ?? []).map(b => [b.id, b.name]));
  const slugOf = new Map((businesses ?? []).map(b => [b.id, b.slug]));
  const link = (params: Record<string, string | undefined>) => `/admin/health?${new URLSearchParams(Object.entries({ days: String(days), business: business?.id, outcome: failuresOnly ? "failure" : undefined, ...params }).filter((e): e is [string, string] => Boolean(e[1])))}`;

  const heading = <PageHeading eyebrow="PLATFORMA" title="Shëndeti i Agjentit"
    description="Çfarë bënë agjentët, si përfundoi dhe pse. Vetëm bisedat reale, pa Chat Lab. Kërkesat që nisin dhe nuk vazhdojnë shënohen “të lëna në mes” pas 24 orësh." />;
  if (!report.available) return <div className={s.page}>{heading}<HealthTabs current="health" /><section className="panel section-pad"><p className="muted-copy">Regjistri i aftësive nuk u lexua. Kontrollo që migrimi 20261119140000_capability_events.sql është ekzekutuar.</p></section></div>;

  const sum = (items: CapabilityHealth[], key: "entries" | "success" | "failure" | "handoff" | "neutral" | "abandoned") => items.reduce((n, h) => n + h[key], 0);
  const allDays = [...new Set(report.daily.map(d => d.day))].sort();
  const dailyValue = (agent: AgentKind) => (d: string, outcome: string) => report.daily.filter(r => r.day === d && r.agent === agent && r.outcome === outcome).reduce((n, r) => n + r.events, 0);

  return <div className={s.page}>
    {heading}
    <HealthTabs current="health" />
    <section className={`panel section-pad ${s.filters}`}>
      <nav className={s.segments} aria-label="Periudha">
        {periods.map(p => <Link key={p} href={link({ days: String(p) })} aria-current={p === days ? "page" : undefined}>{p === 1 ? "24 orë" : `${p} ditë`}</Link>)}
      </nav>
      <nav className={`${s.segments} ${s.outcomeFilter}`} aria-label="Rezultati">
        <Link href={link({ outcome: undefined })} aria-current={!failuresOnly ? "page" : undefined}>Të gjitha</Link>
        <Link href={link({ outcome: "failure" })} aria-current={failuresOnly ? "page" : undefined}>Vetëm ato që shkuan keq</Link>
      </nav>
      <form action="/admin/health" className={s.filters}>
        <input type="hidden" name="days" value={days} />
        {failuresOnly && <input type="hidden" name="outcome" value="failure" />}
        <select className="field" name="business" defaultValue={business?.id ?? ""} aria-label="Biznesi">
          <option value="">Të gjitha bizneset</option>
          {(businesses ?? []).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <button className="btn btn-ghost" type="submit">Shfaq</button>
      </form>
    </section>

    {!failuresOnly && <><div className={s.agents}>
      {(["customer", "assistant", "system"] as const).map(agent => {
        const items = report.health.filter(h => h.agent === agent);
        const success = sum(items, "success"), failure = sum(items, "failure");
        return <section key={agent} className={`panel section-pad ${s.agent}`} aria-labelledby={`agent-${agent}`}>
          <div><h2 id={`agent-${agent}`}>{agents[agent].title}</h2><small className="muted-copy">{agents[agent].hint}</small></div>
          <div className={s.hero}><span className={s.heroValue}>{percent(success + failure ? success / (success + failure) : null)}</span><span className={s.heroLabel}>shkuan mirë, nga ato që mund të shkonin mirë ose keq</span></div>
          <OutcomeBar item={{ success, failure, handoff: sum(items, "handoff"), neutral: sum(items, "neutral") }} />
          <div className={s.counts}>
            <div className={s.count}><strong>{num(sum(items, "entries"))}</strong><span>Të nisura</span></div>
            <div className={s.count}><strong>{num(success)}</strong><span><i className={`${s.swatch} ${s.success}`} />Mirë</span></div>
            <div className={s.count}><strong>{num(failure)}</strong><span><i className={`${s.swatch} ${s.failure}`} />Keq</span></div>
            {agent === "customer" && <div className={s.count}><strong>{num(sum(items, "handoff"))}</strong><span><i className={`${s.swatch} ${s.handoff}`} />Te stafi</span></div>}
            {agent === "customer" && <div className={s.count}><strong>{num(sum(items, "abandoned"))}</strong><span>Të lëna në mes</span></div>}
          </div>
          {allDays.length > 0 && <><h3 className="font-semibold">Ditë pas dite</h3><DailyChart days={allDays} value={dailyValue(agent)} /></>}
        </section>;
      })}
    </div>
    <Legend /></>}
    {failuresOnly && <p className="muted-copy">Shfaqen vetëm aftësitë me dështime dhe shkaqet e dështimeve. Shifrat e çdo aftësie ruajnë kontekstin e plotë të periudhës.</p>}

    {(["customer", "assistant", "system"] as const).map(agent => {
      const items = report.health.filter(h => h.agent === agent && (!failuresOnly || h.failure > 0));
      const groups = [...new Set(items.map(h => groupOf(h.capability, h.module)))].sort((a, b) => (moduleLabels[a] ?? a).localeCompare(moduleLabels[b] ?? b));
      return <section key={agent} className="panel section-pad grid gap-3">
        <h2>{agents[agent].title}: aftësitë</h2>
        {!items.length && <p className="muted-copy">{failuresOnly ? "Asnjë dështim në këtë periudhë." : "Asnjë ngjarje në këtë periudhë."}</p>}
        {groups.map(group => {
          const rows = items.filter(h => groupOf(h.capability, h.module) === group).sort((a, b) => (b.success + b.failure + b.handoff + b.neutral) - (a.success + a.failure + a.handoff + a.neutral));
          return <div key={group} className={s.group}>
            <div className={s.groupTitle}><h3>{moduleLabels[group] ?? group}</h3><small>{rows.length} {rows.length === 1 ? "aftësi" : "aftësi"}</small></div>
            {rows.map(item => <div key={item.capability} className={s.row}>
              <div className={s.name}><strong>{capabilityName(item.capability, item.label)}</strong>
                <small>{num(item.entries)} të nisura · {num(item.success)} mirë · {num(item.failure)} keq{item.handoff ? ` · ${num(item.handoff)} te stafi` : ""}{item.neutral ? ` · ${num(item.neutral)} pa gjykim` : ""}</small></div>
              <OutcomeBar item={item} />
              <div className={s.rate}><strong>{percent(item.rate)}</strong>
                <small>{item.previousRate === null ? "pa krahasim" : item.rate === null ? `më parë ${percent(item.previousRate)}` : `${item.rate >= item.previousRate ? "▲" : "▼"} ${Math.abs(Math.round((item.rate - item.previousRate) * 100))} pikë`}</small></div>
              {item.reasons.length > 0 && <div className={s.reasons}>{item.reasons.filter(r => !failuresOnly || r.outcome === "failure").slice(0, 8).map(r => <span key={`${r.point}:${r.reason}`} className={`${s.reason} ${r.outcome === "neutral" ? s.reasonNeutral : ""}`}>
                {r.outcome === "neutral" && "Pa gjykim · "}
                {exitLabel(r.point, r.reason)} <strong>× {num(r.events)}</strong>
                {r.examples.map((e, i) => slugOf.get(e.businessId) ? <Link key={e.conversationId} href={`/b/${slugOf.get(e.businessId)}/inbox/${e.conversationId}${e.messageId ? `?message=${e.messageId}` : ""}`}>{e.messageId ? `mesazhi ${i + 1}` : `biseda ${i + 1}`}</Link> : null)}
              </span>)}</div>}
            </div>)}
          </div>;
        })}
      </section>;
    })}

    <section className="panel section-pad grid gap-3" aria-labelledby="attention">
      <h2 id="attention">Kërkon vëmendje tani · {attention.length}</h2>
      <p className="muted-copy">Lidhje që duken aktive, por nuk punojnë, punë në sfond që kanë ngecur më shumë se 30 minuta, dhe punë të planifikuara që nuk janë kryer në kohën e tyre.</p>
      {!attention.length ? <p>✓ Asgjë e ngecur dhe asnjë lidhje me gabim.</p> : <ul className={s.failures}>
        {attention.map((a, i) => <li key={i}>
          <span className={`${s.kind} ${a.kind === "connection" ? s.kind_external : s.kind_check}`}>{a.kind === "stuck" ? "E ngecur" : a.kind === "missed" ? "Nuk u krye" : "Lidhje"}</span>
          <div className={s.failureText}><strong>{a.title}</strong><small>{a.businessId ? nameOf.get(a.businessId) ?? "Biznes" : "Platforma"} · {a.detail}</small></div>
          {a.href && a.businessId && slugOf.get(a.businessId) ? <Link className="btn btn-ghost" href={`/b/${slugOf.get(a.businessId)}/${a.href}`}>Hap</Link> : <span />}
        </li>)}
      </ul>}
    </section>

    {!failuresOnly && <section className="panel section-pad grid gap-3" aria-labelledby="notice-feedback">
      <h2 id="notice-feedback">Punët për pronarët: si u pritën</h2>
      <p className="muted-copy">Zgjedhjet e pronarëve te “Për t’u ndjekur” në Kreu, sipas llojit. Hapja nuk tregon dobi: saktësia është “e dobishme” ÷ (“e dobishme” + “jo e saktë”). “U zgjidh” e shënon kontrolli ditor kur prova nuk e tregon më punën (vetëm për bizneset me ndjekje ditore).</p>
      {!pilot ? <p role="alert">Matjet nuk u ngarkuan.</p> : !pilot.feedback.length ? <p>Asnjë zgjedhje në këtë periudhë.</p> : <table className="w-full text-sm">
        <thead><tr><th className="text-left">Lloji</th><th>Hapur</th><th>E dobishme</th><th>Jo e saktë</th><th>Pa rëndësi</th><th>Shtyrë</th><th>U zgjidh</th><th>Saktësia</th></tr></thead>
        <tbody>{pilot.feedback.map(row => <tr key={row.kind}><td>{noticeKinds[row.kind] ?? row.kind}</td>
          {[row.acknowledged, row.useful, row.incorrect, row.notImportant, row.snoozed, row.resolved].map((n, i) => <td key={i} className="text-center">{num(n)}</td>)}
          <td className="text-center">{percent(row.useful + row.incorrect ? row.useful / (row.useful + row.incorrect) : null)}</td></tr>)}</tbody>
      </table>}
      {pilot?.detectors.length ? <div className="overflow-x-auto"><table className="w-full text-sm"><caption>Ndjekja pilot sipas llojit</caption>
        <thead><tr>{["Lloji","Shfaqje ditore","Jo të sakta / shfaqje","Raste të ndjekura","Pjesa e zgjidhur","Koha mediane"].map(label => <th key={label}>{label}</th>)}</tr></thead>
        <tbody>{pilot.detectors.map(row => <tr key={row.kind}><td>{noticeKinds[row.kind]}</td><td>{num(row.shown)}</td>
          <td>{percent(row.shown ? row.incorrect_shown / row.shown : null)}</td>
          <td>{num(row.observed)}</td><td>{percent(row.observed ? row.resolved / row.observed : null)}</td>
          <td>{row.median_hours === null ? "—" : num(Math.round(10 * row.median_hours) / 10) + " orë"}</td></tr>)}</tbody></table></div> : null}
      {pilot?.daily.length ? <details><summary>Njoftime ditore për pronar (UTC)</summary><table className="w-full text-sm">
        <thead><tr><th>Dita</th><th>Pronari</th><th>Njoftime</th></tr></thead><tbody>{pilot.daily.map(row =>
          <tr key={row.day + row.user_id}><td>{row.day}</td><td>{row.user_id}</td><td>{row.notices}</td></tr>)}</tbody></table></details> : null}
    </section>}

    {!failuresOnly && <section className="panel section-pad grid gap-3" aria-labelledby="suggestion-outcomes">
      <h2 id="suggestion-outcomes">Sugjerimet e Agjentit: çfarë ndodhi pas tyre</h2>
      <p className="muted-copy">Për çdo “Sugjerim nga Agjenti”, mesazhi i parë pas tij në atë bisedë, brenda 2 orëve ose deri te sugjerimi tjetër. “Njësoj” do të thotë që pronari dërgoi të njëjtin tekst; nuk tregon që sugjerimi ishte i saktë. “Tjetër” do të thotë që pronari shkroi diçka tjetër; nuk tregon ndryshim, refuzim apo gabim. Një mesazh i pronarit i llogaritet vetëm një sugjerimi.</p>
      {!suggestions.available ? <p role="alert">Matjet nuk u ngarkuan.</p> : !suggestions.summary.total ? <p>Asnjë sugjerim në këtë periudhë.</p> : <>
        {suggestions.truncated && <p role="status" className="muted-copy">U lexua vetëm një pjesë e periudhës: shifrat janë të paplota.</p>}
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead><tr>{["Biznesi", "Sugjerime", "Njësoj", "Tjetër", "Pa përgjigje", "Ende pa kaluar 2 orë", "Klienti ose Agjenti shkroi para pronarit", "Sugjerim i ri para përgjigjes", "Asgjë për të sugjeruar", "Nga Agjenti.app", "Nga Instagram/WhatsApp", "Koha mediane"].map(label => <th key={label}>{label}</th>)}</tr></thead>
          <tbody>{[{ businessId: "", summary: suggestions.summary }, ...suggestions.byBusiness].map(({ businessId, summary }) => <SuggestionRow key={businessId || "all"}
            name={businessId ? nameOf.get(businessId) ?? "Biznes" : "Të gjitha"} summary={summary} />)}</tbody>
        </table></div>
      </>}
    </section>}

    <section className="panel section-pad grid gap-3" aria-labelledby="failures">
      <h2 id="failures">Dështimet e fundit · {failures.length}</h2>
      <p className="muted-copy">Çdo dështim me shkakun e tij. “Gabim në kod” do të thotë diçka që kodi nuk e priste; “Shërbim i jashtëm” që Meta, POK, Google ose AI e refuzoi; “Kontroll” që serveri e ndaloi me qëllim. Hap një për të parë çfarë ndodhi.</p>
      {!failures.length ? <p>✓ Asnjë dështim në këtë periudhë.</p> : <ul className={s.failures}>
        {failures.map(f => <li key={f.id}>
          <span className={`${s.kind} ${s[`kind_${failureKind(f.reason)}`]}`}>{failureKindLabels[failureKind(f.reason)]}</span>
          <div className={s.failureText}><strong>{capabilityName(f.capability, capabilities[f.capability]?.label ?? f.capability)}</strong>
            <small>{exitLabel(f.point, f.reason)} · {f.businessId ? nameOf.get(f.businessId) ?? "Biznes" : "Platforma"} · {when(f.createdAt)}</small></div>
          <Link className="btn btn-ghost" href={`/admin/health/failure/${f.id}`}>Hap</Link>
        </li>)}
      </ul>}
    </section>

    {!failuresOnly && <><section className="panel section-pad grid gap-3">
      <h2>Pa të dhëna në këtë periudhë · {report.silent.length}</h2>
      <p className="muted-copy">Aftësi që ndiqen, por nuk regjistruan asnjë ngjarje. Mund të mos jenë përdorur, ose diçka i pengon. Hap një grup për t’i parë.</p>
      {(["customer", "assistant", "system"] as const).map(agent => {
        const silent = report.silent.filter(x => x.agent === agent);
        if (!silent.length) return null;
        const groups = [...new Set(silent.map(x => groupOf(x.capability, x.module)))].sort((a, b) => (moduleLabels[a] ?? a).localeCompare(moduleLabels[b] ?? b));
        return <div key={agent} className="grid gap-2"><h3 className="font-semibold">{agents[agent].title} · {silent.length}</h3>
          {groups.map(group => {
            const list = silent.filter(x => groupOf(x.capability, x.module) === group);
            return <details key={group} className={s.silentGroup}><summary>{moduleLabels[group] ?? group} · {list.length}</summary>
              <div className={s.chips}>{list.map(x => <span key={x.capability} className={s.chip} title={x.capability}>{capabilityName(x.capability, x.label)} · e fundit: {when(x.lastAt)}</span>)}</div>
            </details>;
          })}
        </div>;
      })}
    </section>

    <section className="panel section-pad grid gap-2">
      <h2>Pa ndjekje · {report.untracked.length}</h2>
      <p className="muted-copy">Aftësi që kodi i njeh, por që nuk regjistrojnë hyrje dhe dalje. Testi i mbulimit dështon kur shtohet një aftësi e re pa ndjekje, ndaj kjo listë duhet të mbetet bosh.</p>
      {report.untracked.length ? <div className={s.chips}>{report.untracked.map(u => <span key={u.capability} className={s.chip}>{capabilityName(u.capability, u.label)}</span>)}</div> : <p>✓ Të gjitha aftësitë ndiqen.</p>}
    </section></>}
  </div>;
}
