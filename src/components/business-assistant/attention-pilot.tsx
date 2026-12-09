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
      <p className="muted-copy">Çdo ditë gjen rastet që kërkojnë vëmendjen e pronarit dhe i tregon te Kreu e Aktiviteti, deri në 5 në ditë. Pa AI, pa kosto. Puna në sfond: business-attention (07:00 UTC). Është baza për “Kupto rastin”, leximin automatik dhe veprimet proaktive.</p>
      {detectorIds.map(kind => <label key={kind}><input type="checkbox" name="detector" value={kind}
        defaultChecked={enabled.includes(kind)} /> {detectorLabels[kind]}</label>)}
    </fieldset>
    <button className="btn btn-primary" disabled={busy}>{busy ? "Po ruhet…" : "Ruaj ndjekjen pilot"}</button>
    <p role="status">{message}</p>
  </form>;
}

/** "Kupto rastin" at Aktiviteti for this business: off by default. */
export function AttentionUnderstandingSwitch({ businessId, enabled }: { businessId: string; enabled: boolean }) {
  const [on, setOn] = useState(enabled);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const change = async (next: boolean) => {
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/admin/businesses/" + businessId + "/attention-understanding", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled: next }),
      });
      const result = await response.json();
      if (response.ok) { setOn(result.enabled); setMessage("Zgjedhja u ruajt."); }
      else setMessage(result.error ?? "Zgjedhja nuk u ruajt.");
    } catch { setMessage("Zgjedhja nuk u ruajt. Kontrollo lidhjen."); }
    finally { setBusy(false); }
  };
  return <div className="panel section-pad grid gap-3">
    <p className="muted-copy">Te një rast i ndjekjes, pronari klikon “Kupto rastin” dhe AI shpjegon çfarë po ndodh dhe çfarë mund të bëjë, duke cituar bisedat dhe porositë. Kosto: brenda kufirit ditor të biznesit ($0.20 si parazgjedhje). Kërkon ndjekjen pilot.</p>
    <label><input type="checkbox" checked={on} disabled={busy} onChange={event => void change(event.currentTarget.checked)} /> Kupto rastin te Aktiviteti (lexim me AI me kërkesë të pronarit, brenda kufirit ditor)</label>
    <p role="status">{message}</p>
  </div>;
}

/**
 * Phase 2B for this business: which flagged items the Agent reads by itself, before the owner opens them (at most 5 a
 * day, inside its own daily budget). It needs "Kupto rastin" on: the reading is the same one, made earlier.
 */
export function AttentionAutoReading({ businessId, kinds, understanding }: { businessId: string; kinds: Detector[]; understanding: boolean }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  return <form className="panel section-pad grid gap-3" onSubmit={async event => {
    event.preventDefault();
    const selected = new FormData(event.currentTarget).getAll("kind");
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/admin/businesses/" + businessId + "/attention-auto-reading", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kinds: selected }),
      });
      const result = await response.json();
      setMessage(response.ok ? "Zgjedhja u ruajt." : result.error ?? "Zgjedhja nuk u ruajt.");
    } catch { setMessage("Zgjedhja nuk u ruajt. Kontrollo lidhjen."); }
    finally { setBusy(false); }
  }}>
    <fieldset className="grid gap-3" disabled={busy}>
      <legend>Leximi automatik i rasteve (pa klikim të pronarit)</legend>
      <p className="muted-copy">I njëjti lexim si “Kupto rastin”, i bërë më herët: deri në 5 raste në ditë, brenda kufirit ditor. Puna në sfond: attention-reasoning (çdo orë). Kur pronari hap rastin, shpjegimi është gati.</p>
      {!understanding && <p>Kërkon që “Kupto rastin” të jetë i ndezur.</p>}
      {detectorIds.map(kind => <label key={kind}><input type="checkbox" name="kind" value={kind}
        defaultChecked={kinds.includes(kind)} /> {detectorLabels[kind]}</label>)}
    </fieldset>
    <button className="btn btn-primary" disabled={busy}>{busy ? "Po ruhet…" : "Ruaj leximin automatik"}</button>
    <p role="status">{message}</p>
  </form>;
}
