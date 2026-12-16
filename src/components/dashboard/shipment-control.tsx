"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Icon } from "@/components/dashboard/icon";
import { formatDateTime } from "@/components/dashboard/ui";
import { useDashboardTranslator } from "@/components/dashboard/language";
import type { ShipmentView } from "@/lib/couriers/shipments";

type Courier = { provider: string; name: string };
type Preview = { provider: string; lines: { label: string; value: string }[]; cod: number; weight: number; updatedAt: string; ready: boolean; city: string | null; cities: string[] | null;
  country: string | null; countries: string[] | null };
type Answer = { shipment?: ShipmentView | null; preview?: Preview; outcome?: { state: string; message: string; warning?: string }; error?: string };

const when = (iso: string | null) => iso ? formatDateTime(iso) : "";

/**
 * The order's parcel at the business's courier (Elite Post or Express 24, chosen in the review when both are
 * connected): create it after reviewing what it carries, then follow its tracking; an Express 24 parcel also prints
 * its label and can be canceled there. A creation without a clear answer is never retried on its own: staff record
 * the code found at the courier, or that it was not created.
 */
export function ShipmentControl({ businessId, orderId, initial, couriers }: { businessId: string; orderId: string; initial: ShipmentView | null; couriers: Courier[] }) {
  const t = useDashboardTranslator();
  const router = useRouter();
  const url = `/api/businesses/${businessId}/orders/${orderId}/shipment`;
  const [shipment, setShipment] = useState<ShipmentView | null>(initial);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [cod, setCod] = useState("");
  const [weight, setWeight] = useState("");
  const [notes, setNotes] = useState("");
  const [courier, setCourier] = useState(couriers[0]?.provider ?? "");
  const [city, setCity] = useState("");
  const [country, setCountry] = useState("");
  const [code, setCode] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [requestId, setRequestId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error?: string; success?: string }>({});

  async function run(task: () => Promise<Response>, done?: (json: Answer, res: Response) => void) {
    setBusy(true); setMessage({});
    try {
      const res = await task();
      const json = (await res.json().catch(() => ({}))) as Answer;
      if (!res.ok && res.status !== 202) throw new Error(json.error || t("Veprimi nuk u krye."));
      if (json.shipment !== undefined) setShipment(json.shipment);
      done?.(json, res);
    } catch (e) { setMessage({ error: e instanceof Error ? e.message : t("Veprimi nuk u krye.") }); }
    finally { setBusy(false); }
  }
  const prepare = () => run(() => {
    setDrafting(true);
    const query = new URLSearchParams({ prepare: "1", ...(courier ? { courier } : {}), ...(country ? { country } : {}), ...(city ? { city } : {}), ...(cod ? { cod } : {}), ...(weight ? { weight } : {}), ...(notes ? { notes } : {}) });
    return fetch(`${url}?${query}`, { cache: "no-store" });
  }, json => {
    if (!json.preview) return;
    setPreview(json.preview);
    if (!cod) setCod(String(json.preview.cod));
    if (!weight) setWeight(String(json.preview.weight));
    if (!city && json.preview.city) setCity(json.preview.city);
    if (!country && json.preview.country) setCountry(json.preview.country);
    setRequestId(crypto.randomUUID());
  });
  const create = () => run(() => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "create", requestId: requestId ?? crypto.randomUUID(), courier, country: country || undefined, city: city || undefined, cashOnDelivery: cod, weight, notes, updatedAt: preview?.updatedAt }) }), json => {
    setPreview(null); setDrafting(false);
    if (json.outcome?.state === "uncertain") setMessage({ error: json.outcome.message });
    else if (json.outcome) setMessage({ success: [json.outcome.message, json.outcome.warning].filter(Boolean).join(" ") });
    router.refresh();
  });
  const post = (body: Record<string, unknown>, success: string) => run(() => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    () => setMessage({ success: t(success) }));

  const state = shipment?.state;
  const name = shipment?.courier ?? couriers.find(c => c.provider === courier)?.name ?? t("korrieri");
  const canceled = state === "failed" && shipment?.error === "canceled_at_courier";
  const change = (set: (value: string) => void) => (value: string) => { set(value); setPreview(null); };
  return <div className="order-shipment">
    {state === "created" && shipment && <>
      <div className="order-shipment-summary">
        <div>
          <span className="order-shipment-label">{t("Kodi i pakos")}</span>
          <strong>{shipment.trackingCode}</strong>
          {shipment.trackingUrl && <a className="inline-link" href={shipment.trackingUrl} target="_blank" rel="noreferrer">{t("Gjurmo")}</a>}
        </div>
        <div>
          <span className="order-shipment-label">{t("Gjendja")}</span>
          <strong>{shipment.status?.label ?? t("Pa status ende")}</strong>
          {shipment.status?.at && <small>{when(shipment.status.at)}</small>}
        </div>
        {shipment.cod > 0 && <div>
          <span className="order-shipment-label">{t("Mbledh korrieri")}</span>
          <strong>{shipment.cod}{shipment.currency ? ` ${shipment.currency}` : ""}</strong>
        </div>}
      </div>
      {shipment.events.length > 1 && <details className="order-shipment-history">
        <summary>{t("Rruga e pakos")} · {shipment.events.length}</summary>
        <ol className="order-shipment-events">{shipment.events.slice(0, 8).map((e, i) => <li key={`${e.at}-${e.statusId}-${e.label}`} className={i === 0 ? "is-current" : undefined}>
          <span>{e.label ?? e.statusId}</span><small>{when(e.at)}{e.notes ? ` · ${e.notes}` : ""}</small></li>)}</ol>
      </details>}
      <div className="order-shipment-actions">
        <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => post({ action: "refresh" }, "Gjurmimi u rifreskua.")}>{t("Rifresko gjurmimin")}</button>
        {shipment.provider === "express24" && <a className="btn btn-ghost btn-small" href={`${url}/label`} target="_blank" rel="noreferrer">{t("Printo etiketën")}</a>}
        {shipment.provider === "express24" && <button type="button" className="btn btn-ghost btn-small" disabled={busy}
          onClick={() => { if (window.confirm(t("Ta anuloj pakon te Express 24? Porosia mund të dërgohet sërish më pas."))) post({ action: "cancel" }, "Pakoja u anulua te Express 24."); }}>{t("Anulo pakon")}</button>}
      </div>
    </>}
    {state === "uncertain" && <>
      <p className="order-failure" role="note">{t("Krijimi i pakos nuk mori përgjigje të qartë nga")} {name}. {t("Mos e ridërgo: kontrollo te korrieri nëse pakoja ekziston.")}</p>
      <div className="order-shipment-form">
        <label>{t("Kodi i gjurmimit nga")} {name}<input value={code} maxLength={100} onChange={e => setCode(e.target.value)}/></label>
        <button type="button" className="btn btn-small" disabled={busy || !code.trim()} onClick={() => post({ action: "resolve", trackingCode: code }, "Kodi u kontrollua dhe u ruajt.")}>{t("Ruaj kodin")}</button>
        <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => post({ action: "resolve", trackingCode: null }, "U shënua që pakoja nuk u krijua. Mund ta krijosh sërish.")}>{t("Nuk u krijua")}</button>
      </div>
    </>}
    {state === "sending" && <p className="muted-copy">{t("Pakoja po krijohet…")}</p>}
    {(!shipment || state === "failed") && <>
      {canceled && <p className="muted-copy">{t("Pakoja u anulua te")} {name}.</p>}
      {state === "failed" && !canceled && shipment?.error && <p className="order-failure" role="note">{name} {t("nuk e krijoi:")} {shipment.error}</p>}
      {preview && <dl className="order-facts">{preview.lines.map(line => <div key={line.label}><dt>{line.label}</dt><dd>{line.value}</dd></div>)}</dl>}
      {(drafting || couriers.length > 1) && <div className="order-shipment-form">
        {couriers.length > 1 && <label>{t("Korrieri")}<select value={courier} onChange={e => { change(setCourier)(e.target.value); setCity(""); setCountry(""); }}>
          {couriers.map(c => <option key={c.provider} value={c.provider}>{c.name}</option>)}</select></label>}
        {drafting && preview?.provider === "express24" && preview.countries && (preview.countries.length > 1 || !preview.country) && <label>{t("Shteti (Express 24)")}<select value={country}
          onChange={e => { change(setCountry)(e.target.value); setCity(""); }}>
          <option value="">{t("Zgjidh shtetin")}</option>{preview.countries.map(c => <option key={c} value={c}>{c}</option>)}</select></label>}
        {drafting && preview?.provider === "express24" && preview.cities && <label>{t("Qyteti (Express 24)")}<select value={city} onChange={e => change(setCity)(e.target.value)}>
          <option value="">{t("Zgjidh qytetin")}</option>{preview.cities.map((c, i) => <option key={`${i}-${c}`} value={c}>{c}</option>)}</select></label>}
        {drafting && <>
          <label>{t("Mbledh korrieri")}<input inputMode="decimal" value={cod} onChange={e => change(setCod)(e.target.value)}/></label>
          <label>{t("Pesha (kg)")}<input inputMode="decimal" value={weight} onChange={e => change(setWeight)(e.target.value)}/></label>
          <label>{t("Shënim për korrierin")}<input value={notes} maxLength={300} onChange={e => change(setNotes)(e.target.value)}/></label>
        </>}
      </div>}
      {preview && !preview.ready && preview.provider === "express24" && <p className="order-failure" role="note">{t("Zgjidh shtetin dhe qytetin nga lista e Express 24, pastaj shiko sërish përmbledhjen.")}</p>}
      {preview && preview.ready ? <button type="button" className="btn btn-primary btn-small order-shipment-start" disabled={busy} onClick={create}>
          <Icon name="check" size={15} />{busy ? t("Duke krijuar…") : t("Konfirmo dhe krijo pakon")}</button>
        : <button type="button" className="btn btn-primary btn-small order-shipment-start" disabled={busy} onClick={prepare}><Icon name="car" size={15} />{drafting ? t("Shiko përmbledhjen") : state === "failed" && !canceled ? t("Provo sërish") : `${t("Krijo dërgesën te")} ${name}`}</button>}
    </>}
    {message.error && <p role="alert" className="form-error">{message.error}</p>}
    {message.success && <p role="status" className="muted-copy">{message.success}</p>}
  </div>;
}
