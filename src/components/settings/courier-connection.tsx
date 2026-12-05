"use client";

import { useState, useTransition } from "react";
import { disconnectCourier, saveCourier } from "@/lib/couriers/actions";
import type { CourierAccountView } from "@/lib/couriers/accounts";
import f from "./fulfillment-editor.module.css";

/**
 * The business's own Elite Post account: how Agjenti signs in (the account's email and password, or an API token),
 * the parcel defaults, and the secret Elite Post signs its status notices with. Secrets are never shown again.
 */
export function CourierConnection({ slug, initial }: { slug: string; initial: CourierAccountView | null }) {
  const [mode, setMode] = useState<"credentials" | "token">(initial?.authMode ?? "credentials");
  const [username, setUsername] = useState(initial?.username ?? "");
  const [secret, setSecret] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [weight, setWeight] = useState(String(initial?.settings.weight ?? 1));
  const [canOpen, setCanOpen] = useState(initial?.settings.canOpen ?? true);
  const [status, setStatus] = useState<{ error?: string; success?: string }>({});
  const [pending, start] = useTransition();

  const save = () => start(async () => {
    setStatus({});
    const result = await saveCourier(slug, { mode, username, secret, webhookSecret, weight: Number(weight.replace(",", ".")), canOpen });
    setStatus(result);
    if ("success" in result) { setSecret(""); setWebhookSecret(""); }
  });
  const disconnect = () => start(async () => { setStatus({}); setStatus(await disconnectCourier(slug)); });

  return <div className={`${f.card} ${f.bare}`}>
    <p className={f.hint}>{initial ? `E lidhur${initial.username ? ` si ${initial.username}` : " me API token"}. ` : ""}
      Me llogarinë tuaj Elite Post, te çdo porosi me korrier krijoni pakon me një klikim dhe ndiqni gjurmimin. Porositë që shkojnë në webin e biznesit i dërgon webi.</p>
    <div className={f.row}>
      <label>Hyrja<select className="field" value={mode} onChange={e => setMode(e.target.value as "credentials" | "token")}>
        <option value="credentials">Email dhe fjalëkalim</option><option value="token">API token</option></select></label>
      {mode === "credentials" && <label>Email-i i llogarisë<input className="field" type="email" autoComplete="off" value={username} maxLength={200} onChange={e => setUsername(e.target.value)}/></label>}
      <label>{mode === "token" ? "API token" : "Fjalëkalimi"}<input className="field" type="password" autoComplete="new-password" value={secret} maxLength={2000}
        placeholder={initial ? "Lëre bosh për ta mbajtur" : ""} onChange={e => setSecret(e.target.value)}/></label>
    </div>
    <div className={f.row}>
      <label>Pesha e zakonshme (kg)<input className="field" inputMode="decimal" value={weight} onChange={e => setWeight(e.target.value)}/></label>
      <label className={f.check}><input type="checkbox" checked={canOpen} onChange={e => setCanOpen(e.target.checked)}/>Klienti mund ta hapë pakon në dorëzim</label>
    </div>
    <div className={f.row}>
      <label className={f.wide}>Sekreti i njoftimeve (webhook)<input className="field" type="password" autoComplete="new-password" value={webhookSecret} maxLength={500}
      placeholder={initial?.hasWebhookSecret ? "I ruajtur. Lëre bosh për ta mbajtur" : "Sekreti që vendosni te Elite Post për webhook-un"} onChange={e => setWebhookSecret(e.target.value)}/></label>
    </div>
    {initial?.webhookUrl && <p className={f.hint}>Adresa e njoftimeve për Elite Post: <code>{initial.webhookUrl}</code>. Pa njoftime, gjurmimi rifreskohet nga porosia.</p>}
    <div className={f.actions}>
      <button type="button" className="btn btn-primary" disabled={pending} onClick={save}>{pending ? "Duke kontrolluar…" : initial ? "Ruaj" : "Lidh Elite Post"}</button>
      {initial && <button type="button" className="btn btn-ghost" disabled={pending} onClick={disconnect}>Shkëput</button>}
      {status.error && <p role="alert" className={f.error}>{status.error}</p>}
      {status.success && <p role="status" className={f.success}>{status.success}</p>}
    </div>
  </div>;
}
