"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { agentUseLabels, type AgentUse } from "@/lib/catalogs/model";

/** Adds a link as a catalog (read and checked in its own editor, then confirmed), with how the agent may use it. */
export function LinkSourceAdd({ slug }: { slug: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [use, setUse] = useState<AgentUse>("both");
  return <form className="learn-link-form" onSubmit={async event => {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const raw = String(form.get("url") ?? "").trim();
    form.set("url", /^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    form.set("agent_use", use);
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/catalogs?slug=${encodeURIComponent(slug)}`, { method: "POST", body: form });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Linku nuk u shtua.");
      // Its editor reads the page, shows what it found and asks for the confirmation before the agent uses it.
      router.push(`/b/${encodeURIComponent(slug)}/catalogs/${result.id}?nga=agents/learn`);
    } catch (e) { setError(e instanceof Error ? e.message : "Linku nuk u shtua."); setBusy(false); }
  }}>
    <fieldset disabled={busy} className="grid gap-3">
      <div className="learn-link-row">
        <label className="form-label">Titulli<input className="field" name="title" required maxLength={180} placeholder="p.sh. Politika e dërgesave" /></label>
        <label className="form-label">Linku<input className="field" name="url" required maxLength={2000} inputMode="url" placeholder="https://biznesi.al/dergesat" /></label>
      </div>
      <div className="catalog-use" role="radiogroup" aria-label="Si e përdor Agjenti">
        {(Object.keys(agentUseLabels) as AgentUse[]).map(key => <label key={key} className="catalog-use-option">
          <input type="radio" name="use" checked={use === key} onChange={() => setUse(key)} />
          <span><b>{agentUseLabels[key].label}</b><small>{agentUseLabels[key].note}</small></span>
        </label>)}
      </div>
      <button className="btn btn-primary justify-self-start" type="submit">{busy ? "Po shtohet…" : "Shto linkun"}</button>
    </fieldset>
    {error && <p className="learn-error" role="alert">{error}</p>}
  </form>;
}
