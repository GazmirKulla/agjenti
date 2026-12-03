import f from "./fulfillment-editor.module.css";
import { kindNames, WEBSITE_FEE, type FulfillmentConfig } from "@/lib/fulfillment/model";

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
