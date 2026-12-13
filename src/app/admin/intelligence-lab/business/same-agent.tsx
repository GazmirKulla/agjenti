import type { Sameness } from "@/lib/agent-testing/store";
import { DIFFERENCE } from "./labels";
import lab from "../lab.module.css";

/** How far the agent of the test is the one customers write to: the model, and whatever the test does without. */
export function SameAgent({ same }: { same: Sameness }) {
  return <>
    {same.otherCode && <div className={lab.notice} role="status"><strong>Testi u krye me një version tjetër të kodit.</strong><small>Rivendose shërbimin agjenti-test te Coolify (Redeploy), pastaj testo sërish.</small></div>}
    <details className={lab.disclosure}><summary>I njëjti agjent si për klientët{same.model ? ` · modeli ${same.model}` : ""} · {same.differences.length} {same.differences.length === 1 ? "ndryshim" : "ndryshime"}</summary>
      <p className={lab.muted}>Njësoj: {same.model ? "modeli, " : ""}udhëzimet, njohuritë, produktet, dërgesa, sjellja dhe shembujt e mësuar. Ndryshon:</p>
      <ul className={lab.items}>{same.differences.map(item => <li key={item}>{DIFFERENCE[item]}</li>)}</ul></details>
  </>;
}
