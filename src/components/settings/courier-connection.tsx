"use client";

import { useState, useTransition } from "react";
import { disconnectCourier, saveCourier } from "@/lib/couriers/actions";
import type { CourierAccountView, CourierProvider } from "@/lib/couriers/accounts";
import f from "./fulfillment-editor.module.css";

/**
 * One of the business's own courier accounts. Elite Post: how Agjenti signs in (the account's email and password, or
 * an API token) and the secret Elite Post signs its status notices with. Express 24: the Key ID and HMAC secret of an
 * API v2 credential created in its panel. Both: the parcel defaults. Secrets are never shown again.
 */
export function CourierConnection({ slug, provider, initial }: { slug: string; provider: CourierProvider; initial: CourierAccountView | null }) {
  const express = provider === "express24";
  const name = express ? "Express 24" : "Elite Post";
  const [mode, setMode] = useState<"credentials" | "token">(initial?.authMode ?? "credentials");
  const [username, setUsername] = useState(express && initial?.needsNewCredential ? "" : initial?.username ?? "");
  const [secret, setSecret] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [weight, setWeight] = useState(String(initial?.settings.weight ?? 1));
  const [canOpen, setCanOpen] = useState(initial?.settings.canOpen ?? true);
  const [fragile, setFragile] = useState(initial?.settings.fragile ?? false);
  const [status, setStatus] = useState<{ error?: string; success?: string }>({});
  const [pending, start] = useTransition();

  const save = () => start(async () => {
    setStatus({});
    const shared = { provider, username, weight: Number(weight.replace(",", ".")), canOpen };
    const result = await saveCourier(slug, express ? { ...shared, keyId: username, keySecret: secret, fragile } : { ...shared, mode, secret, webhookSecret });
    setStatus(result);
    if ("success" in result) { setSecret(""); setWebhookSecret(""); }
  });
  const disconnect = () => start(async () => { setStatus({}); setStatus(await disconnectCourier(slug, provider)); });
  const keep = initial && !(express && initial.needsNewCredential) ? "Lëre bosh për ta mbajtur" : "";

  return <div className={`${f.card} ${f.bare}`}>
    {express && initial?.needsNewCredential && <p role="alert" className={f.error}>Express 24 ka mbyllur API-n e vjetër: krijo një kredencial API v2 te paneli i Express 24 dhe vendos këtu Key ID dhe secret-in. Deri atëherë pakot nuk krijohen.</p>}
    <p className={f.hint}>{initial && !(express && initial.needsNewCredential) ? `E lidhur${initial.username ? ` si ${initial.username}` : " me API token"}. ` : ""}
      Me llogarinë tuaj {name}, te çdo porosi me korrier krijoni pakon me një klikim dhe ndiqni gjurmimin. Porositë që shkojnë në webin e biznesit i dërgon webi.</p>
    {express ? <div className={f.row}>
      <label>Key ID (API v2)<input className="field" autoComplete="off" value={username} maxLength={64} onChange={e => setUsername(e.target.value)}/></label>
      <label>Secret-i HMAC<input className="field" type="password" autoComplete="new-password" value={secret} maxLength={500} placeholder={keep} onChange={e => setSecret(e.target.value)}/></label>
    </div> : <div className={f.row}>
      <label>Hyrja<select className="field" value={mode} onChange={e => setMode(e.target.value as "credentials" | "token")}>
        <option value="credentials">Email dhe fjalëkalim</option><option value="token">API token</option></select></label>
      {mode === "credentials" && <label>Email-i i llogarisë<input className="field" type="email" autoComplete="off" value={username} maxLength={200} onChange={e => setUsername(e.target.value)}/></label>}
      <label>{mode === "token" ? "API token" : "Fjalëkalimi"}<input className="field" type="password" autoComplete="new-password" value={secret} maxLength={2000}
        placeholder={keep} onChange={e => setSecret(e.target.value)}/></label>
    </div>}
    <div className={f.row}>
      <label>Pesha e zakonshme (kg)<input className="field" inputMode="decimal" value={weight} onChange={e => setWeight(e.target.value)}/></label>
      <label className={f.check}><input type="checkbox" checked={canOpen} onChange={e => setCanOpen(e.target.checked)}/>Klienti mund ta hapë pakon në dorëzim</label>
      {express && <label className={f.check}><input type="checkbox" checked={fragile} onChange={e => setFragile(e.target.checked)}/>Pakoja thyhet lehtë</label>}
    </div>
    {!express && <div className={f.row}>
      <label className={f.wide}>Sekreti i njoftimeve (webhook)<input className="field" type="password" autoComplete="new-password" value={webhookSecret} maxLength={500}
      placeholder={initial?.hasWebhookSecret ? "I ruajtur. Lëre bosh për ta mbajtur" : "Sekreti që vendosni te Elite Post për webhook-un"} onChange={e => setWebhookSecret(e.target.value)}/></label>
    </div>}
    {!express && initial?.webhookUrl && <p className={f.hint}>Adresa e njoftimeve për Elite Post: <code>{initial.webhookUrl}</code>. Pa njoftime, gjurmimi rifreskohet nga porosia.</p>}
    {express && <p className={f.hint}>Kredenciali krijohet te paneli i Express 24 me lejet cities:read, shipments:create, shipments:read, shipments:cancel dhe labels:read, pa kufizim IP-sh. Gjurmimi rifreskohet nga porosia. Kontrolli i llogarisë vetëm lexon, nuk krijon asnjë pako.</p>}
    <div className={f.actions}>
      <button type="button" className="btn btn-primary" disabled={pending} onClick={save}>{pending ? "Duke kontrolluar…" : initial ? "Ruaj" : `Lidh ${name}`}</button>
      {initial && <button type="button" className="btn btn-ghost" disabled={pending} onClick={disconnect}>Shkëput</button>}
      {status.error && <p role="alert" className={f.error}>{status.error}</p>}
      {status.success && <p role="status" className={f.success}>{status.success}</p>}
    </div>
  </div>;
}
