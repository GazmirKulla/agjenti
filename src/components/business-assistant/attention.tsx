"use client";
import { subscribeChanges } from "@/lib/realtime/browser";
import { useEffect, useState } from "react";
import Link from "next/link";
import type { AttentionItem, AttentionSnapshot } from "@/lib/business-assistant/attention-model";
import "./attention.css";

export function AssistantAttention({ slug, active, onResume }: {
  slug: string; active: boolean; onResume: (conversationId: string) => void;
}) {
  const [snapshot, setSnapshot] = useState<AttentionSnapshot | null>(null);
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [saving, setSaving] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  /** Sends the owner's choice; the list is read again so a dismissed or snoozed item leaves it only once saved. */
  async function tell(item: AttentionItem, choice: { state: "acknowledged" | "useful" | "snoozed" } | { state: "dismissed"; reason: "incorrect" | "not_important" }) {
    const body = JSON.stringify({ slug, sourceId: item.id, ...choice });
    // Opening an item is recorded on the way out, without holding the link.
    if (choice.state === "acknowledged") { void fetch("/api/business-assistant/attention", { method: "POST", body, keepalive: true, headers: { "content-type": "application/json" } }).catch(() => {}); return; }
    setSaving(item.id); setFeedbackError(null);
    try {
      const response = await fetch("/api/business-assistant/attention", { method: "POST", body, headers: { "content-type": "application/json" } });
      if (!response.ok) setFeedbackError(((await response.json().catch(() => null)) as { error?: string } | null)?.error ?? "Zgjedhja nuk u ruajt.");
      setRefresh(value => value + 1);
    } catch { setFeedbackError("Zgjedhja nuk u ruajt. Kontrollo lidhjen."); }
    finally { setSaving(null); }
  }
  useEffect(() => {
    if (!active) return;
    let alive = true;
    let pending = false;
    const controller = new AbortController();
    async function read() {
      if (pending || document.visibilityState !== "visible") return;
      pending = true;
      try {
        const response = await fetch(`/api/business-assistant/attention?slug=${encodeURIComponent(slug)}`, {
          cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
        });
        if (!response.ok) throw Error("unavailable");
        const data: AttentionSnapshot = await response.json();
        if (alive) { setSnapshot(data); setError(false); }
      } catch { if (alive) { setError(true); setSnapshot(null); } }
      finally { pending = false; }
    }
    const unsubscribe = subscribeChanges(["assistant", "inbox", "business", "discovery"], read, true);
    document.addEventListener("visibilitychange", read);
    window.addEventListener("focus", read);
    return () => { alive = false; controller.abort(); unsubscribe();
      document.removeEventListener("visibilitychange", read); window.removeEventListener("focus", read); };
  }, [slug, active, refresh]);
  if (!active) return null;
  return <section className="assistant-attention" aria-label="Punët për ndjekje">
    <header><h2>Për t’u ndjekur</h2><button type="button" onClick={() => setRefresh(value => value + 1)}>Rifresko</button></header>
    {error ? <p role="status">Nuk u kontrolluan punët. Provo përsëri.</p> : !snapshot ? <p>Po kontrolloj punët e pambaruara…</p> : <>
      {snapshot.items.length === 0 && snapshot.unavailable.length === 0 && <p>Nuk u gjetën punë të hapura në burimet e kontrolluara.</p>}
      <ul>{snapshot.items.map(item => <li key={item.id}><strong>{item.title}</strong><p>{item.detail}</p>
        {item.conversationId ? <button type="button" onClick={() => { void tell(item, { state: "acknowledged" }); onResume(item.conversationId!); }}>{item.action} →</button>
          : <Link href={item.href} onClick={() => void tell(item, { state: "acknowledged" })}>{item.action} →</Link>}
        <div className="assistant-attention-feedback" role="group" aria-label="A ishte e vlefshme kjo?">
          {item.feedback === "useful" ? <span>✓ E shënove të dobishme</span>
            : <button type="button" disabled={saving === item.id} onClick={() => void tell(item, { state: "useful" })}>E dobishme</button>}
          <button type="button" disabled={saving === item.id} onClick={() => void tell(item, { state: "dismissed", reason: "incorrect" })}>Nuk është e saktë</button>
          <button type="button" disabled={saving === item.id} onClick={() => void tell(item, { state: "dismissed", reason: "not_important" })}>Nuk ka rëndësi</button>
          <button type="button" disabled={saving === item.id} onClick={() => void tell(item, { state: "snoozed" })}>Më kujto nesër</button>
        </div></li>)}</ul>
      {feedbackError && <p role="alert">{feedbackError}</p>}
      {snapshot.unavailable.length > 0 && <p role="status">Kontroll i pjesshëm: nuk u lexuan {snapshot.unavailable.join(", ")}.</p>}
      <small>Kontroll automatik gjatë përdorimit. Propozimet kërkojnë konfirmimin tënd.</small>
    </>}
  </section>;
}
