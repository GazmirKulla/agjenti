"use client";

import { useState, useTransition } from "react";
import { proposeFulfillment, saveFulfillment } from "@/lib/settings/fulfillment-actions";
import type { KnowledgeSource } from "@/lib/fulfillment/from-knowledge";
import { productCurrencyName } from "@/lib/products/currencies";
import { areaLabel, DELIVERY_FIELDS, originPlace, type DeliveryFieldKey, type FulfillmentConfig, type FulfillmentMethod, type PaymentMethod } from "@/lib/fulfillment/model";
import { deliveryAreas, placeLabel, type DeliveryArea } from "@/lib/places";
import { Icon } from "@/components/dashboard/icon";
import { SettingsCard } from "./card";
import f from "./fulfillment-editor.module.css";

const methodKinds: Record<FulfillmentMethod["kind"], string> = { courier: "Me korrier", pickup: "Marrje në dyqan", digital: "Dixhitale", onsite: "Në vend" };
const feeModes: Record<Exclude<FulfillmentMethod["feeMode"], "external">, string> = { none: "Pa tarifë", flat: "Tarifë fikse", location: "Sipas vendit të klientit", zone: "Sipas zonave me emër" };
/** A new "location" zone: one area's fee, named by the area. */
const areaZone = (area: DeliveryArea): FulfillmentMethod["zones"][number] => ({ id: crypto.randomUUID(), label: areaLabel(area), fee: 0, eta: null, isFallback: false, area });
const paymentKinds: Record<PaymentMethod["kind"], string> = { cash_on_delivery: "Cash në dorëzim", bank_transfer: "Transfertë bankare", pok: "POK", pay_on_pickup: "Paguan kur e merr" };
/** What the customer is told for each kind: only a transfer needs the account; the others take an optional note. */
const paymentNotes: Record<PaymentMethod["kind"], { label: string; placeholder: string }> = {
  bank_transfer: { label: "IBAN dhe udhëzimet e pagesës", placeholder: "p.sh. IBAN AL…, banka, emri i llogarisë" },
  pok: { label: "Udhëzimet për POK", placeholder: "p.sh. lidhja e pagesës dërgohet pas konfirmimit" },
  cash_on_delivery: { label: "Shënim (opsional)", placeholder: "p.sh. paguhet korrierit në dorëzim" },
  pay_on_pickup: { label: "Shënim (opsional)", placeholder: "p.sh. paguhet në dyqan kur e merr" },
};
const fieldNames: Record<DeliveryFieldKey, string> = { city: "Qyteti", address: "Adresa", zip: "Kodi postar", floor: "Kati / apartamenti", landmark: "Pika referuese", email: "Email-i", note: "Shënim për dërgesën", country: "Shteti" };
const amount = (value: string) => value.trim() === "" ? null : Number(value.replace(",", "."));

function newMethod(payments: PaymentMethod[]): FulfillmentMethod {
  return { id: crypto.randomUUID(), kind: "courier", label: "", isActive: true, feeMode: "flat", flatFee: 0, freeAbove: null, eta: null, notes: null,
    customerFields: [{ key: "city", required: true }, { key: "address", required: true }], zones: [], paymentIds: payments.map(p => p.id) };
}

/**
 * The whole Dorëzimi dhe pagesa card: the editor, with "Plotëso nga njohuritë" in the card's header. `currencies`: the
 * other currencies the business's products are priced in; each method then takes its own fees for them (no conversion).
 */
export function FulfillmentEditor({ slug, initial, card, currencies = [] }: { slug: string; initial: FulfillmentConfig; card: { id: string; icon: string; title: string; description: string }; currencies?: string[] }) {
  const [config, setConfig] = useState<FulfillmentConfig>(initial);
  // Fees by destination count from the business's city, set in its profile.
  const origin = originPlace(initial);
  const [status, setStatus] = useState<{ error?: string; success?: string }>({});
  const [pending, start] = useTransition();
  const setMethod = (id: string, patch: Partial<FulfillmentMethod>) => setConfig(c => ({ ...c, methods: c.methods.map(m => m.id === id ? { ...m, ...patch } : m) }));
  const setPayment = (id: string, patch: Partial<PaymentMethod>) => setConfig(c => ({ ...c, payments: c.payments.map(p => p.id === id ? { ...p, ...patch } : p) }));
  // A draft read from the knowledge: shown in the editor, saved only with Ruaj; its source texts may then be switched off.
  const [sources, setSources] = useState<(KnowledgeSource & { retire: boolean })[]>([]);
  const [draft, setDraft] = useState(0);
  const save = () => start(async () => {
    setStatus({});
    const result = await saveFulfillment(slug, JSON.stringify(config), sources.filter(x => x.retire).map(x => ({ id: x.id, stamp: x.stamp })));
    setStatus(result);
    if ("success" in result) setSources([]);
  });
  const propose = () => start(async () => {
    if ((config.methods.length || config.payments.length) && !window.confirm("Propozimi nga njohuritë zëvendëson atë që sheh këtu (ruhet vetëm me Ruaj). Vazhdo?")) return;
    setStatus({});
    const result = await proposeFulfillment(slug);
    if ("error" in result) return setStatus({ error: result.error });
    setConfig({ ...result.proposal.config, ...(initial.origin ? { origin: initial.origin } : {}) });
    setSources(result.proposal.sources.map(x => ({ ...x, retire: true })));
    setDraft(n => n + 1);
    setStatus({ success: "U plotësua nga njohuritë. Kontrolloje dhe shtyp Ruaj." });
  });

  const zoneSet = (m: FulfillmentMethod, id: string, patch: Partial<FulfillmentMethod["zones"][number]>) =>
    setMethod(m.id, { zones: m.zones.map(x => x.id === id ? { ...x, ...patch } : x) });
  // The method's own fees are in lek; other currencies have the owner's own amounts.
  const others = [...new Set([...currencies, ...config.methods.flatMap(m => [...Object.keys(m.otherFees ?? {}), ...m.zones.flatMap(z => Object.keys(z.otherFees ?? {}))])])]
    .filter(c => c !== "ALL").sort();
  const inLek = others.length ? ` (${productCurrencyName("ALL")})` : "";
  const setOther = (m: FulfillmentMethod, code: string, patch: { flatFee?: number | null; freeAbove?: number | null }) =>
    setMethod(m.id, { otherFees: { ...m.otherFees, [code]: { ...m.otherFees?.[code], ...patch } } });
  const setZoneOther = (m: FulfillmentMethod, zone: FulfillmentMethod["zones"][number], code: string, fee: number | null) => {
    const next = { ...zone.otherFees };
    if (fee === null) delete next[code]; else next[code] = fee;
    zoneSet(m, zone.id, { otherFees: next });
  };
  const zoneColumns = others.length ? { "--zone-currencies": others.map(() => "minmax(0, 1fr)").join(" ") } as React.CSSProperties : undefined;

  const fill = <button type="button" className="btn btn-ghost btn-small" disabled={pending} onClick={propose}
    title="Agjenti lexon njohuritë dhe propozon mënyrat, tarifat dhe pagesat që përshkruajnë. Asgjë nuk ruhet pa Ruaj.">
    <Icon name="spark" size={15} />{pending ? "Duke lexuar…" : "Plotëso nga njohuritë"}</button>;

  return <SettingsCard {...card} body action={fill}><div className={f.editor} key={draft}>

    <section className={f.group}>
      <h3><Icon name="billing" size={16} />Pagesat</h3>
      {config.payments.map(p => <div key={p.id} className={f.card}>
        <header className={f.cardHead}>
          <strong>{p.label || paymentKinds[p.kind]}</strong>
          <label className={f.switch}><span>Aktive</span><input className="switch-input" type="checkbox" checked={p.isActive} onChange={e => setPayment(p.id, { isActive: e.target.checked })}/></label>
          <button type="button" className="btn btn-ghost btn-small" onClick={() => setConfig(c => ({ payments: c.payments.filter(x => x.id !== p.id), methods: c.methods.map(m => ({ ...m, paymentIds: m.paymentIds.filter(id => id !== p.id) })) }))}>Hiq</button>
        </header>
        <div className={f.grid}>
          <label>Lloji<select className="field" value={p.kind} onChange={e => { const kind = e.target.value as PaymentMethod["kind"]; setPayment(p.id, { kind, ...(!p.label.trim() || p.label === paymentKinds[p.kind] ? { label: paymentKinds[kind] } : {}) }); }}>
            {Object.entries(paymentKinds).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label>Emri që sheh klienti<input className="field" value={p.label} maxLength={80} onChange={e => setPayment(p.id, { label: e.target.value })}/></label>
          <label className={f.wide}>{paymentNotes[p.kind].label}<input className="field" value={p.instructions ?? ""} maxLength={500} placeholder={paymentNotes[p.kind].placeholder} onChange={e => setPayment(p.id, { instructions: e.target.value || null })}/></label>
        </div>
      </div>)}
      <button type="button" className={`btn btn-ghost ${f.add}`} onClick={() => setConfig(c => ({ ...c, payments: [...c.payments, { id: crypto.randomUUID(), kind: "cash_on_delivery", label: "Cash në dorëzim", instructions: null, isActive: true }] }))}><Icon name="plus" size={15} />Shto pagesë</button>
    </section>

    <section className={f.group}>
      <h3><Icon name="car" size={16} />Mënyrat e dorëzimit</h3>
      {config.methods.map(m => <div key={m.id} className={f.card}>
        <header className={f.cardHead}>
          <strong>{m.label || "Mënyrë e re"}</strong>
          <label className={f.switch}><span>Aktive</span><input className="switch-input" type="checkbox" checked={m.isActive} onChange={e => setMethod(m.id, { isActive: e.target.checked })}/></label>
          <button type="button" className="btn btn-ghost btn-small" onClick={() => setConfig(c => ({ ...c, methods: c.methods.filter(x => x.id !== m.id) }))}>Hiq</button>
        </header>
        <div className={f.grid}>
          <label>Lloji<select className="field" value={m.kind} onChange={e => setMethod(m.id, { kind: e.target.value as FulfillmentMethod["kind"] })}>
            {Object.entries(methodKinds).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label>Emri që sheh klienti<input className="field" value={m.label} maxLength={80} placeholder="p.sh. Postë Elite" onChange={e => setMethod(m.id, { label: e.target.value })}/></label>
          <label>Tarifa<select className="field" value={m.feeMode} onChange={e => {
            const feeMode = e.target.value as FulfillmentMethod["feeMode"];
            // Zones belong to their mode: named zones and the areas of a fee by destination are not the same thing.
            const zones = feeMode === "location" ? m.zones.filter(z => z.area).length ? m.zones.filter(z => z.area) : [areaZone("local"), areaZone("domestic")]
              : feeMode === "zone" ? m.zones.filter(z => !z.area).length ? m.zones.filter(z => !z.area) : [{ id: crypto.randomUUID(), label: "", fee: 0, eta: null, isFallback: false }]
              : m.zones.filter(z => !z.area);
            // The fee follows the customer's city: it is asked, and required.
            const customerFields = feeMode === "location" ? [...m.customerFields.filter(x => x.key !== "city"), { key: "city" as const, required: true }] : m.customerFields;
            setMethod(m.id, { feeMode, flatFee: feeMode === "flat" ? m.flatFee ?? 0 : null, zones, customerFields });
          }}>{Object.entries(feeModes).filter(([k]) => k !== "zone" || m.feeMode === "zone").map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          {m.feeMode === "flat" && <label>Shuma{inLek}<input className="field" inputMode="decimal" defaultValue={m.flatFee ?? ""} onChange={e => setMethod(m.id, { flatFee: amount(e.target.value) })}/></label>}
          <label>Falas mbi ({others.length ? `${productCurrencyName("ALL")}, ` : ""}opsionale)<input className="field" inputMode="decimal" defaultValue={m.freeAbove ?? ""} onChange={e => setMethod(m.id, { freeAbove: amount(e.target.value) })}/></label>
          {m.feeMode !== "none" && others.map(code => <div key={code} className={f.currencyFees}>
            {m.feeMode === "flat" && <label>Shuma ({productCurrencyName(code)})<input className="field" inputMode="decimal" defaultValue={m.otherFees?.[code]?.flatFee ?? ""}
              placeholder="Pa tarifë: e vendos stafi" onChange={e => setOther(m, code, { flatFee: amount(e.target.value) })}/></label>}
            <label>Falas mbi ({productCurrencyName(code)}, opsionale)<input className="field" inputMode="decimal" defaultValue={m.otherFees?.[code]?.freeAbove ?? ""}
              onChange={e => setOther(m, code, { freeAbove: amount(e.target.value) })}/></label>
          </div>)}
          <label>Afati<input className="field" value={m.eta ?? ""} maxLength={120} placeholder="p.sh. 1–4 ditë pune" onChange={e => setMethod(m.id, { eta: e.target.value || null })}/></label>
        </div>
        {m.feeMode === "location" && <div className={f.zones}>
          <p className={f.hint}>{origin ? <>Dërgesat nisen nga <strong>{placeLabel(origin)}</strong>. Brenda qytetit përfshin fshatrat e bashkisë; një shtet tjetër ka një tarifë për të gjithë shtetin. Agjenti e gjen tarifën nga qyteti ose fshati i klientit.</>
            : <>Shto qytetin e biznesit te <a href={`/b/${slug}/agents/business`}>Profili → Vendndodhja</a>: tarifat llogariten prej tij.</>}{others.length ? " Një porosi në monedhë tjetër pa tarifë të vendosur nuk merr tarifë nga Agjenti: e vendos stafi." : ""}</p>
          <div className={`${f.zoneRow} ${f.zoneHead}`} style={zoneColumns} aria-hidden="true"><span>Ku shkon porosia</span><span>Tarifa{inLek}</span>
            {others.map(code => <span key={code}>{productCurrencyName(code)}</span>)}<span>Afati</span><span /><span /></div>
          {m.zones.map(z => <div key={z.id} className={f.zoneRow} style={zoneColumns}>
            <strong className={f.area}>{areaLabel(z.area!)}</strong>
            <input className="field" aria-label={`Tarifa${inLek}`} placeholder="Tarifa" inputMode="decimal" defaultValue={z.fee} onChange={e => zoneSet(m, z.id, { fee: amount(e.target.value) ?? 0 })}/>
            {others.map(code => <input key={code} className="field" aria-label={`Tarifa (${productCurrencyName(code)})`} placeholder={productCurrencyName(code)} inputMode="decimal"
              defaultValue={z.otherFees?.[code] ?? ""} onChange={e => setZoneOther(m, z, code, amount(e.target.value))}/>)}
            <input className="field" aria-label="Afati" value={z.eta ?? ""} maxLength={120} placeholder="Afati (opsional)" onChange={e => zoneSet(m, z.id, { eta: e.target.value || null })}/>
            <span />
            {z.area === "local" ? <span /> : <button type="button" className="btn btn-ghost btn-small" aria-label={`Hiq ${areaLabel(z.area!)}`} onClick={() => setMethod(m.id, { zones: m.zones.filter(x => x.id !== z.id) })}>×</button>}
          </div>)}
          {(() => {
            const missing = deliveryAreas(origin?.country ?? "AL").filter(a => !m.zones.some(z => z.area === a));
            return missing.length ? <label className={f.addArea}>Shto ku dërgon<select className="field" value="" onChange={e => e.target.value && setMethod(m.id, { zones: [...m.zones, areaZone(e.target.value as DeliveryArea)] })}>
              <option value="">Zgjidh…</option>{missing.map(a => <option key={a} value={a}>{areaLabel(a)}</option>)}</select></label> : null;
          })()}
        </div>}
        {m.feeMode === "zone" && <div className={f.zones}>
          <p className={f.hint}>Agjenti e lidh vendin që thotë klienti me një nga zonat. Shëno një zonë për «vendet e tjera».{others.length ? " Një porosi në monedhë tjetër pa tarifë të vendosur nuk merr tarifë nga Agjenti: e vendos stafi." : ""}</p>
          <div className={`${f.zoneRow} ${f.zoneHead}`} style={zoneColumns} aria-hidden="true"><span>Zona</span><span>Tarifa{inLek}</span>
            {others.map(code => <span key={code}>{productCurrencyName(code)}</span>)}<span>Afati</span><span>Vendet e tjera</span><span /></div>
          {m.zones.map(z => <div key={z.id} className={f.zoneRow} style={zoneColumns}>
            <input className="field" aria-label="Zona" value={z.label} maxLength={80} placeholder="p.sh. Tiranë" onChange={e => zoneSet(m, z.id, { label: e.target.value })}/>
            <input className="field" aria-label={`Tarifa${inLek}`} placeholder="Tarifa" inputMode="decimal" defaultValue={z.fee} onChange={e => zoneSet(m, z.id, { fee: amount(e.target.value) ?? 0 })}/>
            {others.map(code => <input key={code} className="field" aria-label={`Tarifa (${productCurrencyName(code)})`} placeholder={productCurrencyName(code)} inputMode="decimal"
              defaultValue={z.otherFees?.[code] ?? ""} onChange={e => setZoneOther(m, z, code, amount(e.target.value))}/>)}
            <input className="field" aria-label="Afati" value={z.eta ?? ""} maxLength={120} placeholder="Afati (opsional)" onChange={e => zoneSet(m, z.id, { eta: e.target.value || null })}/>
            <label className={f.fallback}><input type="radio" name={`fallback-${m.id}`} checked={z.isFallback} onChange={() => setMethod(m.id, { zones: m.zones.map(x => ({ ...x, isFallback: x.id === z.id })) })}/>
              <span className={f.mobileOnly}>Vendet e tjera</span></label>
            <button type="button" className="btn btn-ghost btn-small" aria-label={`Hiq zonën ${z.label}`} onClick={() => setMethod(m.id, { zones: m.zones.filter(x => x.id !== z.id) })}>×</button>
          </div>)}
          <button type="button" className={`btn btn-ghost btn-small ${f.add}`} onClick={() => setMethod(m.id, { zones: [...m.zones, { id: crypto.randomUUID(), label: "", fee: 0, eta: null, isFallback: false }] })}>＋ Shto zonë</button>
        </div>}
        <fieldset className={f.options}><legend>Çfarë i kërkohet klientit</legend>
          {DELIVERY_FIELDS.map(key => {
            const chosen = m.customerFields.find(x => x.key === key);
            return <div key={key} className={`${f.option} ${chosen ? f.on : ""}`}>
              <label><input type="checkbox" checked={!!chosen} onChange={e => setMethod(m.id, { customerFields: e.target.checked
                ? [...m.customerFields, { key, required: true }] : m.customerFields.filter(x => x.key !== key) })}/><span>{fieldNames[key]}</span></label>
              {chosen && <label className={f.required}><input type="checkbox" checked={chosen.required}
                onChange={e => setMethod(m.id, { customerFields: m.customerFields.map(x => x.key === key ? { ...x, required: e.target.checked } : x) })}/>e detyrueshme</label>}
            </div>;
          })}
        </fieldset>
        <fieldset className={f.options}><legend>Pagesat që pranon</legend>
          {config.payments.length ? config.payments.map(p => <label key={p.id} className={`${f.option} ${m.paymentIds.includes(p.id) ? f.on : ""}`}><input type="checkbox" checked={m.paymentIds.includes(p.id)}
            onChange={e => setMethod(m.id, { paymentIds: e.target.checked ? [...m.paymentIds, p.id] : m.paymentIds.filter(id => id !== p.id) })}/><span>{p.label || paymentKinds[p.kind]}</span></label>)
            : <span className={f.hint}>Shto fillimisht një pagesë më sipër.</span>}
        </fieldset>
        <label className={f.label}>Shënime për klientin (opsionale)<input className="field" value={m.notes ?? ""} maxLength={500} onChange={e => setMethod(m.id, { notes: e.target.value || null })}/></label>
      </div>)}
      <button type="button" className={`btn btn-ghost ${f.add}`} onClick={() => setConfig(c => ({ ...c, methods: [...c.methods, newMethod(c.payments)] }))}><Icon name="plus" size={15} />Shto mënyrë dorëzimi</button>
    </section>

    <div className={f.actions}>
      <button type="button" className="btn btn-primary" disabled={pending} onClick={save}><Icon name="check" size={15} />{pending ? "Duke ruajtur…" : "Ruaj"}</button>
      {status.error && <p role="alert" className={f.error}>{status.error}</p>}
      {status.success && <p role="status" className={f.success}>{status.success}</p>}
    </div>
  </div></SettingsCard>;
}
