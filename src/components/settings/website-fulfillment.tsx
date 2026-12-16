import f from "./fulfillment-editor.module.css";
import Link from "next/link";
import { forWebsiteOrders, kindNames, WEBSITE_FEE, type FulfillmentConfig, type WebsiteRate } from "@/lib/fulfillment/model";

const countryNames = (() => { try { return new Intl.DisplayNames(["sq"], { type: "region" }); } catch { return null; } })();
/** One fee the website declared, as the owner reads it: "Tiranë, Shqipëri: 200 ALL · 2 EUR". */
function rateLine(rate: WebsiteRate) {
  const place = rate.country === "*" ? "Kudo tjetër" : rate.country === "EUROPE" ? "Evropë"
    : [rate.city, countryNames?.of(rate.country) ?? rate.country].filter(Boolean).join(", ");
  return `${place}: ${Object.entries(rate.prices).map(([code, fee]) => `${fee} ${code}`).join(" · ")}`;
}

/** The delivery and payment the business website declares (contract 2.1): shown, never edited here. */
export function WebsiteFulfillment({ config }: { config: FulfillmentConfig }) {
  return <div className={f.editor}>
    <p className={f.hint}>Këto mënyra vijnë nga webi i biznesit. Tarifën e llogarit webi për çdo porosi para se klienti ta konfirmojë. Ndryshoji te webi; sinkronizimi i katalogut i përditëson këtu.</p>
    <div className={f.group}>
      <h3>Mënyrat e dorëzimit</h3>
      {config.methods.map(m => <div key={m.id} className={f.card}>
        <strong>{m.label}</strong>
        <span className={f.hint}>{kindNames[m.kind]}{m.feeMode === WEBSITE_FEE ? " · tarifa nga webi" : ""}{m.eta ? ` · ${m.eta}` : ""}</span>
        {m.notes ? <span className={f.hint}>{m.notes}</span> : null}
        {m.websiteRates?.length ? <span className={f.hint}>Tarifat që Agjenti i tregon klientit: {m.websiteRates.map(rateLine).join("; ")}</span> : null}
        <span className={f.hint}>Pagesa: {m.paymentIds.map(id => config.payments.find(p => p.id === id)?.label).filter(Boolean).join(", ") || "—"}</span>
      </div>)}
    </div>
    {config.payments.length ? <div className={f.group}>
      <h3>Pagesat</h3>
      {config.payments.map(p => <div key={p.id} className={f.card}>
        <strong>{p.label}</strong>
        {p.instructions ? <span className={f.hint}>{p.instructions}</span> : null}
      </div>)}
    </div> : null}
  </div>;
}

/**
 * While the business's orders go to its website, the website delivers them: what it declares is shown, and the
 * Agent's own methods (kept from before) are listed as not used. The editor opens again when the orders stay here.
 */
export function OrdersOnWebsite({ website, config, slug }: { website: string; config: FulfillmentConfig; slug: string }) {
  const declared = forWebsiteOrders(config);
  const unused = config.methods.filter(m => !m.externalId);
  return <div className={f.editor}>
    <p className={f.hint}>Porositë i dërgohen webit të biznesit (<strong>{website}</strong>). Dorëzimin, tarifën, pagesën dhe dërgesën me postë i menaxhon webi. Këto cilësime hapen këtu kur porositë mbeten te Agjenti (pa adresë porosish te <Link className="inline-link" href={`/b/${slug}/products?detail=website`}>Lidhja me webin</Link>).</p>
    {declared.methods.length ? <WebsiteFulfillment config={declared} /> : <p className={f.hint}>Webi nuk deklaron mënyra dorëzimi: Agjenti pyet emrin, telefonin, qytetin dhe adresën, dhe webi vendos si dorëzohet porosia.</p>}
    {unused.length ? <div className={f.group}>
      <h3>Mënyrat e Agjentit që nuk përdoren</h3>
      <p className={f.hint}>U vendosën para lidhjes me webin. Agjenti nuk i ofron, sepse porositë i merr webi; ruhen për kur porositë të mbeten te Agjenti.</p>
      {unused.map(m => <div key={m.id} className={f.card}><strong>{m.label}</strong><span className={f.hint}>{kindNames[m.kind]}</span></div>)}
    </div> : null}
  </div>;
}
