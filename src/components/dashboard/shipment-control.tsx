"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useDashboardTranslator } from "@/components/dashboard/language";
import type { ShipmentView } from "@/lib/couriers/shipments";

type Preview = { lines: { label: string; value: string }[]; cod: number; weight: number; updatedAt: string };
type Answer = { shipment?: ShipmentView | null; preview?: Preview; outcome?: { state: string; message: string; warning?: string }; error?: string };

const when = (iso: string | null) => iso ? new Date(iso).toLocaleString("sq-AL", { dateStyle: "medium", timeStyle: "short" }) : "";

/**
 * The order's parcel at Elite Post: create it after reviewing what it carries, then follow its tracking. A creation
 * without a clear answer is never retried on its own: staff record the code found at Elite Post, or that it was not created.
 */
export function ShipmentControl({ businessId, orderId, initial }: { businessId: string; orderId: string; initial: ShipmentView | null }) {
  const t = useDashboardTranslator();
  const router = useRouter();
  const url = `/api/businesses/${businessId}/orders/${orderId}/shipment`;
  const [shipment, setShipment] = useState<ShipmentView | null>(initial);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [cod, setCod] = useState("");
  const [weight, setWeight] = useState("");
  const [notes, setNotes] = useState("");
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
    const query = new URLSearchParams({ prepare: "1", ...(cod ? { cod } : {}), ...(weight ? { weight } : {}), ...(notes ? { notes } : {}) });
    return fetch(`${url}?${query}`, { cache: "no-store" });
  }, json => {
    if (!json.preview) return;
    setPreview(json.preview);
    if (!cod) setCod(String(json.preview.cod));
    if (!weight) setWeight(String(json.preview.weight));
    setRequestId(crypto.randomUUID());
  });
  const create = () => run(() => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "create", requestId: requestId ?? crypto.randomUUID(), cashOnDelivery: cod, weight, notes, updatedAt: preview?.updatedAt }) }), json => {
    setPreview(null); setDrafting(false);
    if (json.outcome?.state === "uncertain") setMessage({ error: json.outcome.message });
    else if (json.outcome) setMessage({ success: [json.outcome.message, json.outcome.warning].filter(Boolean).join(" ") });
    router.refresh();
  });
  const post = (body: Record<string, unknown>, success: string) => run(() => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    () => setMessage({ success: t(success) }));

  const state = shipment?.state;
  return <div className="order-shipment">
    {state === "created" && shipment && <>
      <p><strong>{shipment.trackingCode}</strong>{shipment.trackingUrl && <> · <a className="inline-link" href={shipment.trackingUrl} target="_blank" rel="noreferrer">{t("Gjurmo")}</a></>}</p>
      <p className="muted-copy">{shipment.status?.label ?? t("Pa status ende")}{shipment.status?.at ? ` · ${when(shipment.status.at)}` : ""}
        {shipment.cod > 0 ? ` · ${t("Mbledh")} ${shipment.cod}${shipment.currency ? ` ${shipment.currency}` : ""}` : ""}</p>
      {shipment.events.length > 1 && <ul className="order-shipment-events">{shipment.events.slice(0, 8).map(e => <li key={`${e.at}-${e.statusId}-${e.label}`}>
        <span>{e.label ?? e.statusId}</span><small>{when(e.at)}{e.notes ? ` · ${e.notes}` : ""}</small></li>)}</ul>}
      <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => post({ action: "refresh" }, "Gjurmimi u rifreskua.")}>{t("Rifresko gjurmimin")}</button>
    </>}
    {state === "uncertain" && <>
      <p className="order-failure" role="note">{t("Krijimi i pakos nuk mori përgjigje të qartë nga Elite Post. Mos e ridërgo: kontrollo te Elite Post nëse pakoja ekziston.")}</p>
      <div className="order-shipment-form">
        <label>{t("Kodi i gjurmimit nga Elite Post")}<input value={code} maxLength={100} onChange={e => setCode(e.target.value)}/></label>
        <button type="button" className="btn btn-small" disabled={busy || !code.trim()} onClick={() => post({ action: "resolve", trackingCode: code }, "Kodi u kontrollua dhe u ruajt.")}>{t("Ruaj kodin")}</button>
        <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => post({ action: "resolve", trackingCode: null }, "U shënua që pakoja nuk u krijua. Mund ta krijosh sërish.")}>{t("Nuk u krijua")}</button>
      </div>
    </>}
    {state === "sending" && <p className="muted-copy">{t("Pakoja po krijohet…")}</p>}
    {(!shipment || state === "failed") && <>
      {state === "failed" && shipment?.error && <p className="order-failure" role="note">{t("Elite Post nuk e krijoi:")} {shipment.error}</p>}
      {preview && <dl className="order-facts">{preview.lines.map(line => <div key={line.label}><dt>{line.label}</dt><dd>{line.value}</dd></div>)}</dl>}
      {drafting && <div className="order-shipment-form">
        <label>{t("Mbledh korrieri")}<input inputMode="decimal" value={cod} onChange={e => { setCod(e.target.value); setPreview(null); }}/></label>
        <label>{t("Pesha (kg)")}<input inputMode="decimal" value={weight} onChange={e => { setWeight(e.target.value); setPreview(null); }}/></label>
        <label>{t("Shënim për korrierin")}<input value={notes} maxLength={300} onChange={e => { setNotes(e.target.value); setPreview(null); }}/></label>
      </div>}
      {preview ? <button type="button" className="btn btn-small" disabled={busy} onClick={create}>{busy ? t("Duke krijuar…") : t("Konfirmo dhe krijo pakon")}</button>
        : <button type="button" className="btn btn-small" disabled={busy} onClick={prepare}>{t(drafting ? "Shiko përmbledhjen" : state === "failed" ? "Provo sërish" : "Krijo dërgesën te Elite Post")}</button>}
    </>}
    {message.error && <p role="alert" className="form-error">{message.error}</p>}
    {message.success && <p role="status" className="muted-copy">{message.success}</p>}
  </div>;
}
