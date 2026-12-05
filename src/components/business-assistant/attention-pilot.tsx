"use client";
import { useState } from "react";
import { detectorIds, detectorLabels, type Detector } from "@/lib/business-assistant/attention-model";

export function AttentionPilot({ businessId, enabled, revision }: { businessId: string; enabled: Detector[]; revision: number }) {
  const [version, setVersion] = useState(revision);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  return <form className="panel section-pad grid gap-3" onSubmit={async event => {
    event.preventDefault();
    const detectors = new FormData(event.currentTarget).getAll("detector");
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/admin/businesses/" + businessId + "/attention-detectors", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ detectors, revision: version }),
      });
      const result = await response.json();
      if (response.ok) { setVersion(result.revision); setMessage("Zgjedhja u ruajt."); }
      else setMessage(result.error ?? "Zgjedhja nuk u ruajt.");
    } catch { setMessage("Zgjedhja nuk u ruajt. Kontrollo lidhjen."); }
    finally { setBusy(false); }
  }}>
    <fieldset className="grid gap-3" disabled={busy}>
      <legend>Ndjekja pilot në Kreu</legend>
      {detectorIds.map(kind => <label key={kind}><input type="checkbox" name="detector" value={kind}
        defaultChecked={enabled.includes(kind)} /> {detectorLabels[kind]}</label>)}
    </fieldset>
    <button className="btn btn-primary" disabled={busy}>{busy ? "Po ruhet…" : "Ruaj ndjekjen pilot"}</button>
    <p role="status">{message}</p>
  </form>;
}
