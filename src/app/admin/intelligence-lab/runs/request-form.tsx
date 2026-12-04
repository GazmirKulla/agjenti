"use client";

import { useState } from "react";
import { MODEL_MODES, SUBSYSTEM_LABELS, SUBSYSTEMS, TIERS, type ModelMode, type Subsystem, type Tier } from "@/lib/benchmark/taxonomy";
import { requestRunAction } from "../actions";
import s from "../lab.module.css";

const MODES = { replay: "Riprodhim (pa model)", live: "Model i vërtetë", record: "Model i vërtetë + regjistrim" } satisfies Record<ModelMode, string>;

export function RequestForm({ eligible }: { eligible: Record<Tier, Record<Subsystem, number>> }) {
  const [tier, setTier] = useState<Tier>("core");
  const [mode, setMode] = useState<ModelMode>("replay");
  const [subsystems, setSubsystems] = useState<Subsystem[]>([]);
  const [budget, setBudget] = useState("");
  const paid = mode !== "replay";
  const selected: readonly Subsystem[] = subsystems.length ? subsystems : SUBSYSTEMS;
  const needsSubsystem = tier === "subsystem" && subsystems.length === 0;
  const count = selected.reduce((n, sub) => n + eligible[tier][sub], 0);
  return <form action={requestRunAction} className={s.form}>
    <div className={s.row}>
      <label>Niveli<select name="tier" value={tier} onChange={e => setTier(e.target.value as Tier)}>{TIERS.map(t => <option key={t} value={t}>{t}</option>)}</select></label>
      <label>Mënyra<select name="mode" value={mode} onChange={e => setMode(e.target.value as ModelMode)}>{MODEL_MODES.map(m => <option key={m} value={m}>{MODES[m]}</option>)}</select></label>
      {paid && <>
        <label>Modeli<input name="model" required maxLength={80} /></label>
        <label>Buxheti i kërkuar (USD)<input value={budget} onChange={e => setBudget(e.target.value)} name="maxCostUsd" type="number" min="0.5" step="0.5" required /></label>
      </>}
    </div>
    <fieldset className={s.row}><legend>Nënsistemet (pa përzgjedhje përdoren të gjitha)</legend>
      {SUBSYSTEMS.map(k => <label key={k}><span><input type="checkbox" name="subsystem" value={k} checked={subsystems.includes(k)} onChange={e => setSubsystems(e.target.checked ? [...subsystems, k] : subsystems.filter(v => v !== k))} /> {SUBSYSTEM_LABELS[k]}</span></label>)}
    </fieldset>
    <div className={s.notice} aria-live="polite">
      <strong>{needsSubsystem ? "Zgjidh të paktën një nënsistem për këtë nivel." : `${count} skenarë në fushën e zgjedhur`}</strong>
      <small>{paid ? `Thirrjet dhe kostoja e parashikuar janë të panjohura. Buxheti për miratim ${budget ? `${budget} USD` : "ende pa vendosur"}.` : "0 thirrje me pagesë · 0 USD."}</small>
      {paid && <small>Miratohet nga një administrator tjetër. Buxheti i kërkesës është objektiv për ekzekutimin CLI. Çmimet e panjohura dhe thirrjet e gjykuesit mund të mbeten jashtë kontrollit të kostos.</small>}
    </div>
    <div><button className="btn btn-primary" disabled={needsSubsystem} type="submit">Kërko ekzekutimin</button></div>
  </form>;
}
