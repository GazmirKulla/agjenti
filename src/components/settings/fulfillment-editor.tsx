"use client";

import { useState, useTransition } from "react";
import { proposeFulfillment, saveFulfillment } from "@/lib/settings/fulfillment-actions";
import type { KnowledgeSource } from "@/lib/fulfillment/from-knowledge";
import { DELIVERY_FIELDS, type DeliveryFieldKey, type FulfillmentConfig, type FulfillmentMethod, type PaymentMethod } from "@/lib/fulfillment/model";
import f from "./fulfillment-editor.module.css";

const methodKinds: Record<FulfillmentMethod["kind"], string> = { courier: "Me korrier", pickup: "Marrje në dyqan", digital: "Dixhitale", onsite: "Në vend" };
const feeModes: Record<Exclude<FulfillmentMethod["feeMode"], "external">, string> = { none: "Pa tarifë", flat: "Tarifë fikse", zone: "Sipas zonës" };
const paymentKinds: Record<PaymentMethod["kind"], string> = { cash_on_delivery: "Cash në dorëzim", bank_transfer: "Transfertë bankare", pok: "POK", pay_on_pickup: "Paguan kur e merr" };
const fieldNames: Record<DeliveryFieldKey, string> = { city: "Qyteti", address: "Adresa", zip: "Kodi postar", floor: "Kati / apartamenti", landmark: "Pika referuese", email: "Email-i", note: "Shënim për dërgesën", country: "Shteti" };
const amount = (value: string) => value.trim() === "" ? null : Number(value.replace(",", "."));

function newMethod(payments: PaymentMethod[]): FulfillmentMethod {
  return { id: crypto.randomUUID(), kind: "courier", label: "", isActive: true, feeMode: "flat", flatFee: 0, freeAbove: null, eta: null, notes: null,
    customerFields: [{ key: "city", required: true }, { key: "address", required: true }], zones: [], paymentIds: payments.map(p => p.id) };
}

export function FulfillmentEditor({ slug, initial }: { slug: string; initial: FulfillmentConfig }) {
  const [config, setConfig] = useState<FulfillmentConfig>(initial);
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
    setConfig(result.proposal.config);
    setSources(result.proposal.sources.map(x => ({ ...x, retire: true })));
    setDraft(n => n + 1);
    setStatus({ success: "U plotësua nga njohuritë. Kontrolloje dhe shtyp Ruaj." });
  });

  return <div className={f.editor} key={draft}>
    <section className={f.group}>
      <div className={f.actions}>
        <button type="button" className={f.add} disabled={pending} onClick={propose}>{pending ? "Duke lexuar…" : "Plotëso nga njohuritë"}</button>
        <span className={f.hint}>Agjenti lexon njohuritë dhe propozon mënyrat, tarifat dhe pagesat që përshkruajnë. Asgjë nuk ruhet pa Ruaj.</span>
      </div>
      {sources.length > 0 && <fieldset className={f.fields}><legend>Pas ruajtjes, Agjenti mos i lexojë më këto njohuri (rregullat i merr nga këtu):</legend>
        {sources.map(x => <label key={x.id} className={f.check} title={x.evidence}><input type="checkbox" checked={x.retire}
          onChange={e => setSources(list => list.map(y => y.id === x.id ? { ...y, retire: e.target.checked } : y))}/>{x.title}</label>)}
      </fieldset>}
    </section>
    <section className={f.group}>
      <h3>Pagesat</h3>
      {config.payments.map(p => <div key={p.id} className={f.card}>
        <div className={f.row}>
          <label>Lloji<select value={p.kind} onChange={e => setPayment(p.id, { kind: e.target.value as PaymentMethod["kind"] })}>
            {Object.entries(paymentKinds).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label>Emri që sheh klienti<input value={p.label} maxLength={80} onChange={e => setPayment(p.id, { label: e.target.value })}/></label>
          <label className={f.check}><input type="checkbox" checked={p.isActive} onChange={e => setPayment(p.id, { isActive: e.target.checked })}/>Aktive</label>
        </div>
        <label>Udhëzime (p.sh. IBAN ose kur paguhet)<input value={p.instructions ?? ""} maxLength={500} onChange={e => setPayment(p.id, { instructions: e.target.value || null })}/></label>
        <button type="button" className={f.remove} onClick={() => setConfig(c => ({ payments: c.payments.filter(x => x.id !== p.id), methods: c.methods.map(m => ({ ...m, paymentIds: m.paymentIds.filter(id => id !== p.id) })) }))}>Hiq pagesën</button>
      </div>)}
      <button type="button" className={f.add} onClick={() => setConfig(c => ({ ...c, payments: [...c.payments, { id: crypto.randomUUID(), kind: "cash_on_delivery", label: "Cash në dorëzim", instructions: null, isActive: true }] }))}>Shto pagesë</button>
    </section>

    <section className={f.group}>
      <h3>Mënyrat e dorëzimit</h3>
      {config.methods.map(m => <div key={m.id} className={f.card}>
        <div className={f.row}>
          <label>Lloji<select value={m.kind} onChange={e => setMethod(m.id, { kind: e.target.value as FulfillmentMethod["kind"] })}>
            {Object.entries(methodKinds).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label>Emri që sheh klienti<input value={m.label} maxLength={80} placeholder="p.sh. Postë Elite" onChange={e => setMethod(m.id, { label: e.target.value })}/></label>
          <label className={f.check}><input type="checkbox" checked={m.isActive} onChange={e => setMethod(m.id, { isActive: e.target.checked })}/>Aktive</label>
        </div>
        <div className={f.row}>
          <label>Tarifa<select value={m.feeMode} onChange={e => {
            const feeMode = e.target.value as FulfillmentMethod["feeMode"];
            setMethod(m.id, { feeMode, flatFee: feeMode === "flat" ? m.flatFee ?? 0 : null,
              zones: feeMode === "zone" && !m.zones.length ? [{ id: crypto.randomUUID(), label: "", fee: 0, eta: null, isFallback: false }] : m.zones });
          }}>{Object.entries(feeModes).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          {m.feeMode === "flat" && <label>Shuma<input inputMode="decimal" defaultValue={m.flatFee ?? ""} onChange={e => setMethod(m.id, { flatFee: amount(e.target.value) })}/></label>}
          <label>Falas mbi (opsionale)<input inputMode="decimal" defaultValue={m.freeAbove ?? ""} onChange={e => setMethod(m.id, { freeAbove: amount(e.target.value) })}/></label>
          <label>Afati<input value={m.eta ?? ""} maxLength={120} placeholder="p.sh. 1–4 ditë pune" onChange={e => setMethod(m.id, { eta: e.target.value || null })}/></label>
        </div>
        {m.feeMode === "zone" && <div className={f.zones}>
          <p>Zonat: Agjenti e lidh vendin që thotë klienti me një nga këto. Shëno një zonë «për të gjitha vendet e tjera».</p>
          {m.zones.map(z => <div key={z.id} className={f.row}>
            <label>Zona<input value={z.label} maxLength={80} placeholder="p.sh. Tiranë" onChange={e => setMethod(m.id, { zones: m.zones.map(x => x.id === z.id ? { ...x, label: e.target.value } : x) })}/></label>
            <label>Tarifa<input inputMode="decimal" defaultValue={z.fee} onChange={e => setMethod(m.id, { zones: m.zones.map(x => x.id === z.id ? { ...x, fee: amount(e.target.value) ?? 0 } : x) })}/></label>
            <label>Afati<input value={z.eta ?? ""} maxLength={120} onChange={e => setMethod(m.id, { zones: m.zones.map(x => x.id === z.id ? { ...x, eta: e.target.value || null } : x) })}/></label>
            <label className={f.check}><input type="radio" name={`fallback-${m.id}`} checked={z.isFallback} onChange={() => setMethod(m.id, { zones: m.zones.map(x => ({ ...x, isFallback: x.id === z.id })) })}/>Vendet e tjera</label>
            <button type="button" className={f.remove} onClick={() => setMethod(m.id, { zones: m.zones.filter(x => x.id !== z.id) })}>Hiq</button>
          </div>)}
          <button type="button" className={f.add} onClick={() => setMethod(m.id, { zones: [...m.zones, { id: crypto.randomUUID(), label: "", fee: 0, eta: null, isFallback: false }] })}>Shto zonë</button>
        </div>}
        <fieldset className={f.fields}><legend>Çfarë i kërkohet klientit</legend>
          {DELIVERY_FIELDS.map(key => {
            const chosen = m.customerFields.find(x => x.key === key);
            return <span key={key} className={f.field}>
              <label className={f.check}><input type="checkbox" checked={!!chosen} onChange={e => setMethod(m.id, { customerFields: e.target.checked
                ? [...m.customerFields, { key, required: true }] : m.customerFields.filter(x => x.key !== key) })}/>{fieldNames[key]}</label>
              {chosen && <label className={f.check}><input type="checkbox" checked={chosen.required} onChange={e => setMethod(m.id, { customerFields: m.customerFields.map(x => x.key === key ? { ...x, required: e.target.checked } : x) })}/>e detyrueshme</label>}
            </span>;
          })}
        </fieldset>
        <fieldset className={f.fields}><legend>Pagesat që pranon</legend>
          {config.payments.length ? config.payments.map(p => <label key={p.id} className={f.check}><input type="checkbox" checked={m.paymentIds.includes(p.id)}
            onChange={e => setMethod(m.id, { paymentIds: e.target.checked ? [...m.paymentIds, p.id] : m.paymentIds.filter(id => id !== p.id) })}/>{p.label || paymentKinds[p.kind]}</label>)
            : <span className={f.hint}>Shto fillimisht një pagesë.</span>}
        </fieldset>
        <label>Shënime për klientin (opsionale)<input value={m.notes ?? ""} maxLength={500} onChange={e => setMethod(m.id, { notes: e.target.value || null })}/></label>
        <button type="button" className={f.remove} onClick={() => setConfig(c => ({ ...c, methods: c.methods.filter(x => x.id !== m.id) }))}>Hiq mënyrën</button>
      </div>)}
      <button type="button" className={f.add} onClick={() => setConfig(c => ({ ...c, methods: [...c.methods, newMethod(c.payments)] }))}>Shto mënyrë dorëzimi</button>
    </section>

    <div className={f.actions}>
      <button type="button" className={f.save} disabled={pending} onClick={save}>{pending ? "Duke ruajtur…" : "Ruaj"}</button>
      {status.error && <p role="alert" className={f.error}>{status.error}</p>}
      {status.success && <p role="status" className={f.success}>{status.success}</p>}
    </div>
  </div>;
}
