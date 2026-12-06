"use client";
import { subscribeChanges } from "@/lib/realtime/browser";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { detectorLabels, isDetector, type AttentionItem, type AttentionSnapshot } from "@/lib/business-assistant/attention-model";
import "./attention.css";

export function AssistantAttention({ slug, active, onResume }: {
  slug: string; active: boolean; onResume: (conversationId: string) => void;
}) {
  const [loaded, setLoaded] = useState<{slug: string; snapshot: AttentionSnapshot} | null>(null);
  const snapshot = loaded?.slug === slug ? loaded.snapshot : null;
  const impressions = useRef({ key: "", ids: new Set<string>() });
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
        if (alive) { setLoaded({ slug, snapshot: data }); setError(false); }
      } catch { if (alive) { setError(true); setLoaded(null); } }
      finally { pending = false; }
    }
    const unsubscribe = subscribeChanges(["assistant", "inbox", "business", "discovery"], read, true);
    document.addEventListener("visibilitychange", read);
    window.addEventListener("focus", read);
    return () => { alive = false; controller.abort(); unsubscribe();
      document.removeEventListener("visibilitychange", read); window.removeEventListener("focus", read); };
  }, [slug, active, refresh]);
  useEffect(() => {
    if (!active || !snapshot || document.visibilityState !== "visible") return;
    const key = slug + ":" + new Date().toISOString().slice(0, 10);
    if (impressions.current.key !== key) impressions.current = { key, ids: new Set() };
    const sent = impressions.current.ids;
    const shown = snapshot.items.filter(item => isDetector(item.kind) && !sent.has(item.id)).map(item => item.id);
    if (!shown.length) return;
    shown.forEach(id => sent.add(id));
    void fetch("/api/business-assistant/attention", { method: "POST", keepalive: true,
      headers: { "content-type": "application/json" }, body: JSON.stringify({ slug, shown }) })
      .then(response => { if (!response.ok) shown.forEach(id => sent.delete(id)); })
      .catch(() => shown.forEach(id => sent.delete(id)));
  }, [active, slug, snapshot]);
  if (!active) return null;
  return <section className="assistant-attention" aria-label="Punët për ndjekje">
    <header><h2>Për t’u ndjekur</h2><button type="button" onClick={() => setRefresh(value => value + 1)}>Rifresko</button></header>
    {error ? <p role="status">Nuk u kontrolluan punët. Provo përsëri.</p> : !snapshot ? <p>Po kontrolloj punët e pambaruara…</p> : <>
      {snapshot.items.length === 0 && !Object.values(snapshot.more ?? {}).some(Boolean) && snapshot.unavailable.length === 0 && <p>Nuk u gjetën punë të hapura në burimet e kontrolluara.</p>}
      <ul>{snapshot.items.map(item => <li key={item.id}><strong>{item.title}</strong>{item.severity === "urgent" && <span> · Urgjente</span>}<p>{item.detail}{item.evidence && <> <time dateTime={item.evidence.since}>{new Date(item.evidence.since).toLocaleString("sq-AL", { dateStyle: "short", timeStyle: "short" })}</time></>}</p>
        {item.conversationId ? <button type="button" onClick={() => { void tell(item, { state: "acknowledged" }); onResume(item.conversationId!); }}>{item.action} →</button>
          : <Link href={item.href} onClick={() => void tell(item, { state: "acknowledged" })}>{item.action} →</Link>}
        <div className="assistant-attention-feedback" role="group" aria-label="A ishte e vlefshme kjo?">
          {item.feedback === "useful" ? <span>✓ E shënove të dobishme</span>
            : <button type="button" disabled={saving === item.id} onClick={() => void tell(item, { state: "useful" })}>E dobishme</button>}
          <button type="button" disabled={saving === item.id} onClick={() => void tell(item, { state: "dismissed", reason: "incorrect" })}>Nuk është e saktë</button>
          <button type="button" disabled={saving === item.id} onClick={() => void tell(item, { state: "dismissed", reason: "not_important" })}>Nuk ka rëndësi</button>
          <button type="button" disabled={saving === item.id} onClick={() => void tell(item, { state: "snoozed" })}>Më kujto nesër</button>
        </div></li>)}</ul>
      {Object.entries(snapshot.more ?? {}).map(([kind, count]) => isDetector(kind) && count > 0 && <p key={kind}>{detectorLabels[kind]} · {count} të tjera</p>)}
      {feedbackError && <p role="alert">{feedbackError}</p>}
      {snapshot.unavailable.length > 0 && <p role="status">Kontroll i pjesshëm: nuk u lexuan {snapshot.unavailable.join(", ")}.</p>}
      <small>Kontroll automatik gjatë përdorimit. Propozimet kërkojnë konfirmimin tënd.</small>
    </>}
  </section>;
}

/** How many follow-ups are open, in words: "1 punë për t’u ndjekur". */
export function attentionCountLabel(count: number) {
  return `${count} punë për t’u ndjekur`;
}

/** Kreu: one line when something is open, nothing otherwise; the list itself is on Aktiviteti. */
export function AttentionCount({ slug, href }: { slug: string; href: string }) {
  const [count, setCount] = useState(0);
  useEffect(() => {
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
        if (!response.ok) return;
        const data: AttentionSnapshot = await response.json();
        if (alive) setCount(data.items.length);
      } catch { /* The line stays as it was. */ }
      finally { pending = false; }
    }
    const unsubscribe = subscribeChanges(["assistant", "inbox", "business", "discovery"], read, true);
    document.addEventListener("visibilitychange", read);
    return () => { alive = false; controller.abort(); unsubscribe(); document.removeEventListener("visibilitychange", read); };
  }, [slug]);
  if (!count) return null;
  return <Link className="attention-count" href={href}>{attentionCountLabel(count)} →</Link>;
}

