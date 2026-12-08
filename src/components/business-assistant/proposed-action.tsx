"use client";
import { useEffect, useState } from "react";
import { Icon } from "@/components/dashboard/icon";
import type { ActionsView, DecideResult, OwnerAction, ProposeResult } from "@/lib/business-assistant/proactive-actions-service";
import type { ActionStage } from "@/lib/business-assistant/proactive-actions";

/**
 * Phase 4 on Aktiviteti: under a recommendation (a finding or a reading), the owner may ask for one prepared action,
 * see exactly what it would change, and approve or reject it. Nothing runs before the approval; the approval runs the
 * same operation, with the same checks and receipt, as the owner's own forms. Hidden while the business has it off.
 */
const STAGES: { stage: ActionStage; label: string }[] = [
  { stage: "recommendation", label: "Rekomandim" }, { stage: "proposed", label: "Propozuar" }, { stage: "approved", label: "Miratuar" },
  { stage: "executed", label: "Kryer" }, { stage: "verified", label: "Rezultat i verifikuar" },
];
const STATE_TEXT: Partial<Record<OwnerAction["state"], string>> = {
  rejected: "E refuzove; nuk u bë asgjë.", expired: "Skadoi pa vendim; nuk u bë asgjë.",
  failed: "Nuk u krye. Asgjë nuk ndryshoi.", uncertain: "Nuk dihet nëse u krye: kontrolloje te faqja përkatëse para se ta provosh sërish.",
};
const OUTCOME_TEXT: Record<OwnerAction["outcome"], string | null> = {
  verified: "Leximi javor pas veprimit nuk e pa më këtë.", not_verified: "Leximi javor pas veprimit e pa përsëri.",
  pending: "Rezultati matet në leximin e ardhshëm javor.", not_measured: null,
};
const RESULT_TEXT: Record<string, string> = {
  no_action: "Sipas Asistentit nuk ka nevojë për veprim.", not_supported: "Asnjë nga veprimet që biznesi mund të bëjë nga këtu nuk e zgjidh këtë.",
  insufficient_evidence: "Nuk ka mjaft të dhëna për të përgatitur një veprim.", unchanged: "Veprimi që gjeti Asistenti nuk do të ndryshonte asgjë nga ajo që është ruajtur.", failed: "Veprimi nuk u përgatit. Provo më vonë.",
};

// One read per page and business; refreshed after any change.
const cache = new Map<string, Promise<ActionsView | null>>();
const load = (slug: string, fresh = false) => {
  if (fresh || !cache.has(slug)) cache.set(slug, fetch(`/api/business-assistant/attention/actions?slug=${encodeURIComponent(slug)}`, { cache: "no-store" })
    .then(r => r.ok ? r.json() as Promise<ActionsView> : null).catch(() => null));
  return cache.get(slug)!;
};

type Preview = { title?: string; fields?: { label: string; before?: string; after?: string }[]; notice?: string };
export function ProposedAction({ slug, source }: { slug: string; source: { kind: "finding" | "reading"; id: string } }) {
  const [view, setView] = useState<ActionsView | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { let live = true; load(slug).then(v => { if (live) setView(v); }); return () => { live = false; }; }, [slug]);
  if (!view || !view.enabled) return null;
  const action = view.actions.find(a => a.source.kind === source.kind && a.source.id === source.id) ?? null;
  const refresh = async () => setView(await load(slug, true));
  const send = async (body: Record<string, unknown>) => {
    setBusy(true); setNote(null);
    try {
      const response = await fetch("/api/business-assistant/attention/actions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ slug, ...body }) });
      const result = await response.json().catch(() => null) as ((ProposeResult | DecideResult) & { error?: string }) | null;
      if (!response.ok || !result) setNote(result?.error ?? "Veprimi nuk u krye.");
      else if (RESULT_TEXT[result.status]) setNote([RESULT_TEXT[result.status], "rationale" in result && result.status !== "unchanged" ? result.rationale : ""].filter(Boolean).join(" "));
      else if (result.status === "changed") setNote("Diçka ndryshoi që kur u përgatit: shiko sërish çfarë do të ndryshojë.");
      else if (result.status === "uncertain") setNote(STATE_TEXT.uncertain!);
      else if (result.status === "executed") setNote(result.message);
      await refresh();
    } finally { setBusy(false); }
  };
  const open = !action || ["rejected", "expired", "failed"].includes(action.state);
  const stage = action?.stage ?? "recommendation";
  const reached = STAGES.findIndex(s => s.stage === stage);
  const preview = action?.preview as Preview | undefined;
  return <div className="proposed-action" aria-live="polite">
    {action && <ol className="proposed-action-stages" aria-label="Ku ka arritur ky veprim">
      {STAGES.map((s, i) => <li key={s.stage} data-reached={i <= reached || undefined} aria-current={i === reached ? "step" : undefined}>{s.label}</li>)}
    </ol>}
    {action && !open && <>
      <strong>{action.title}</strong>
      <p>{action.rationale}</p>
      {preview?.fields?.length ? <dl className="attention-facts">
        {preview.fields.map((field, i) => <div key={i}><dt>{field.label}</dt><dd>{field.before && field.before !== "—" ? <><s>{field.before}</s> → </> : null}{field.after}</dd></div>)}
      </dl> : null}
      {preview?.notice && <small>{preview.notice}</small>}
      {action.state === "proposed" && <div className="proposed-action-buttons">
        <button type="button" className="btn btn-primary btn-small" disabled={busy} onClick={() => send({ op: "approve", id: action.id, previewHash: action.previewHash })}>
          <Icon name="check" size={13} />Mirato dhe kryeje</button>
        <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => send({ op: "reject", id: action.id, previewHash: action.previewHash })}>Refuzo</button>
      </div>}
      {action.state === "executed" && OUTCOME_TEXT[action.outcome] && <small>{OUTCOME_TEXT[action.outcome]}</small>}
      {STATE_TEXT[action.state] && <small role="status">{STATE_TEXT[action.state]}</small>}
    </>}
    {action && open && STATE_TEXT[action.state] && <small>{STATE_TEXT[action.state]}</small>}
    {open && <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => send({ op: "propose", source })}>
      <Icon name="spark" size={13} />{busy ? "Po përgatitet…" : "Përgatit një veprim"}</button>}
    {note && <small role="status">{note}</small>}
  </div>;
}
