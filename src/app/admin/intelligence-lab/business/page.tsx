import Link from "next/link";
import { PageHeading } from "@/components/dashboard/ui";
import { DAILY_USD, MAX_OWN_USD, latestSnapshot, listTests, runnerSeenAt, sameness } from "@/lib/agent-testing/store";
import { buildScenarios } from "@/lib/agent-testing/scenarios";
import { listMemberships } from "@/lib/tenant/access";
import { LabTabs } from "../tabs";
import { requireLabAdmin, when } from "../shared";
import { ROOT } from "../presentation";
import { panel } from "../visuals";
import { approveSnapshotAction, approveTestAction, cancelTestAction, readConfigurationAction, startTestAction } from "./actions";
import { BusinessPicker, KeepFresh, Submit } from "./client";
import { available } from "./flow";
import { SameAgent } from "./same-agent";
import { GROUP, GROUP_ORDER, OPEN, STATUS, errorText, good, textsByPlace, usd } from "./labels";
import s from "../lab.module.css";

export const metadata = { title: "Testimi i bizneseve | Intelligence Lab" };
const COPIED: [string, string][] = [["products", "Produkte"], ["product_variants", "Variante"], ["knowledge_entries", "Njohuri"], ["agent_training_memories", "Shembuj të mësuar"], ["booking_services", "Shërbime"], ["fulfillment_methods", "Mënyra dërgese"], ["fulfillment_zones", "Zona dërgese"], ["payment_methods", "Mënyra pagese"], ["catalogs", "Katalogë"]];

export default async function BusinessTestsPage({ searchParams }: { searchParams: Promise<{ business?: string; error?: string }> }) {
  const user = await requireLabAdmin();
  const [query, { businesses }] = await Promise.all([searchParams, listMemberships(user.id)]);
  const business = businesses.find(item => item.id === query.business);
  const loaded = await available(() => Promise.all([listTests(), runnerSeenAt(), business ? latestSnapshot(business.id) : null]));
  const heading = <><PageHeading eyebrow="Intelligence Lab" title="Testimi i bizneseve" description="Klientë të sajuar bisedojnë me agjentin e një biznesi, në një mjedis të ndarë. Asnjë klient, porosi ose mesazh i vërtetë nuk preket." /><LabTabs current="business" /></>;
  if (!loaded.ok) return <div className={s.page}>{heading}<div className={s.notice} role="status">
    {loaded.code === "not_installed" ? <><strong>Testimi nuk është instaluar ende në këtë bazë.</strong><small>Migrimi 20261223120000_agent_testing.sql pret miratimin për t’u aplikuar.</small></> : <><strong>Testet nuk u lexuan.</strong><small>Provo përsëri pas pak.</small></>}
  </div></div>;
  const [runs, seen, snapshot] = loaded.data;
  const online = Boolean(seen && Date.now() - Date.parse(seen) < 3 * 60_000) || runs.some(run => run.status === "running");
  const open = business && runs.find(run => run.businessId === business.id && OPEN.includes(run.status));
  const scenarios = snapshot?.approvedAt ? buildScenarios(snapshot.content) : [];
  const texts = snapshot ? textsByPlace(snapshot.content.freeText) : [];
  return <div className={s.page}>
    {heading}
    {runs.some(run => OPEN.includes(run.status)) && <KeepFresh />}
    {query.error && <div className={s.notice} role="alert"><strong>{errorText(query.error)}</strong></div>}
    <section className={panel}>
      <div className={s.sectionHead}><h2>Nis një test</h2><span className={`${s.status} ${online ? s.pass : s.none}`}>{online ? "Gati për test" : "Shërbimi i testimit nuk përgjigjet"}</span></div>
      <form className={s.filters} action={`${ROOT}/business`}>
        <label>Biznesi<BusinessPicker businesses={businesses.map(({ id, name }) => ({ id, name }))} current={business?.id} /></label>
        <noscript><button className="btn" type="submit">Hap</button></noscript>
      </form>
      {!online && <p className={s.muted}>Testi do të presë në radhë derisa të niset shërbimi “Agjenti Test” në server.</p>}
      {business && !snapshot && <form action={readConfigurationAction} className={s.form}>
        <input type="hidden" name="business" value={business.id} />
        <p className={s.muted}>Së pari lexohet konfigurimi i biznesit: produktet, njohuritë, dërgesa dhe udhëzimet. Pa klientë, biseda ose porosi.</p>
        <div><Submit primary busy="Po lexohet…">Lexo konfigurimin</Submit></div>
      </form>}
    </section>
    {business && snapshot && <section className={panel}>
      <div className={s.sectionHead}><div><h2>Kopja e konfigurimit</h2><p className={s.muted}>E lexuar {when(snapshot.createdAt)} · {snapshot.approvedAt ? `miratuar ${when(snapshot.approvedAt)}` : "pret miratimin tënd"}</p></div>
        <form action={readConfigurationAction}><input type="hidden" name="business" value={business.id} /><Submit busy="Po lexohet…">Lexo sërish</Submit></form></div>
      <p>{COPIED.filter(([table]) => snapshot.content.tables[table]?.length).map(([table, label]) => `${label}: ${snapshot.content.tables[table].length}`).join(" · ") || "Pa produkte ose njohuri"}</p>
      {!snapshot.approvedAt && <p className={s.muted}>Telefonat, emailet dhe adresat e internetit u zëvendësuan vetvetiu. Emrat e personave nuk njihen vetvetiu: shiko tekstet para se të miratosh. Gjatë testit ato i dërgohen modelit.</p>}
      <details className={s.disclosure} open={!snapshot.approvedAt}><summary>Tekstet e kopjuara ({snapshot.content.freeText.length})</summary>
        {texts.map(([place, items]) => <div key={place} className={s.evidence}><strong>{place}</strong>{items!.map((item, i) => <p key={`${item.at}-${i}`} style={{ whiteSpace: "pre-wrap", margin: 0 }}>{item.text}</p>)}</div>)}
      </details>
      <details className={s.disclosure}><summary>Çfarë nuk u kopjua ({snapshot.content.omitted.length})</summary><ul className={s.items}>{snapshot.content.omitted.map(item => <li key={item.at}><code>{item.at}</code> <span className={s.muted}>{item.reason}</span></li>)}</ul></details>
      {!snapshot.approvedAt && <form action={approveSnapshotAction}><input type="hidden" name="business" value={business.id} /><input type="hidden" name="snapshot" value={snapshot.id} /><input type="hidden" name="hash" value={snapshot.hash} /><Submit primary busy="Po ruhet…">Mirato dhe vazhdo</Submit></form>}
    </section>}
    {business && snapshot?.approvedAt && !open && <section className={panel}><h2>Bisedat e testit</h2>
      {scenarios.length ? <form action={startTestAction} className={s.form}>
        <input type="hidden" name="business" value={business.id} />
        <fieldset className={s.form}><legend className={s.muted}>Dalin nga konfigurimi i biznesit. Hiq ato që nuk të duhen.</legend>
          {GROUP_ORDER.map(group => { const items = scenarios.filter(item => item.group === group); return items.length > 0 && <div key={group}><h3>{GROUP[group]}</h3>
            {items.map(item => <label key={item.id} style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 36 }}><input type="checkbox" name="scenario" value={item.id} defaultChecked /><span>{item.title} <small className={s.muted}>{item.about}</small></span></label>)}</div>; })}</fieldset>
        <SameAgent same={sameness(snapshot.content)} />
        <label>Kufiri i kostos (USD)<input className="field" name="limit" type="number" min="0.1" max="5" step="0.1" defaultValue={MAX_OWN_USD} required /></label>
        <p className={s.muted}>Deri në {usd(MAX_OWN_USD)} për test dhe {usd(DAILY_USD)} në ditë niset menjëherë, me të dhënat e tanishme të biznesit. Mbi këto e miraton një administrator tjetër.</p>
        <div><Submit primary busy="Po niset…">Nise testin</Submit></div>
      </form> : <p className={s.muted}>Nga ky konfigurim nuk del asnjë bisedë: biznesi nuk ka produkt të shitshëm, shërbim ose njohuri aktive.</p>}
    </section>}
    <section className={panel}><h2>Testet</h2>
      {runs.length ? <ul className={s.items}>{runs.map(run => { const score = good(run); return <li key={run.id}>
        <div className={s.sectionHead}><div><strong><Link href={`${ROOT}/business/${run.id}`}>{run.business} · {when(run.createdAt)}</Link></strong>
          <p className={s.muted} style={{ margin: 0 }}>{STATUS[run.status]}{run.errorCode ? `. ${errorText(run.errorCode)}` : ""} · {score.done} nga {run.scenarioIds.length} biseda{score.done > 0 && ` · veprimi ${score.action}/${score.actionOf} · biseda ${score.conversation}/${score.conversationOf}`} · {run.costUsd === null ? `kufiri ${usd(run.maxCostUsd)}` : usd(run.costUsd)}</p></div>
          <div className={s.row}>
            {run.status === "awaiting_approval" && run.requestedBy !== user.id && <form action={approveTestAction}><input type="hidden" name="id" value={run.id} /><Submit busy="Po ruhet…">Mirato</Submit></form>}
            {OPEN.includes(run.status) && !run.cancelRequested && <form action={cancelTestAction}><input type="hidden" name="id" value={run.id} /><Submit busy="Po ndalet…">Ndalo</Submit></form>}
          </div></div></li>; })}</ul> : <p className={s.muted}>Ende asnjë test.</p>}
    </section>
  </div>;
}
