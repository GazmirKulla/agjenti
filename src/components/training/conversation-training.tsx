"use client";
import { subscribeChanges } from "@/lib/realtime/browser";
import { useCallback, useEffect, useRef, useState } from "react";
import "./conversation-training.css";
import { TrainingReview } from "./training-review";
import { stepOf, timeLeft } from "./progress";
import { albanianDate } from "@/lib/dates/albanian-date";
import { RowMenu, type RowMenuItem } from "@/components/dashboard/row-menu";

type Session = {
  id: string; source: "inbox" | "instagram_export"; status: "uploading" | "queued" | "running" | "ready" | "failed" | "cancelled";
  stage: string; progress: { done?: number; total?: number; label?: string; open?: boolean; stageStartedAt?: string }; error: string | null;
  stats: { suggestions?: Record<string, number>; analysedConversations?: number; styleChanges?: string[]; conversations?: number; messages?: number; duplicates?: number; customerMessages?: number; ownerMessages?: number; agentMessages?: number; skippedFiles?: number; groupConversations?: number; firstAt?: string | null; lastAt?: string | null; warnings?: string[]; inbox?: { conversations: number; created: number; messages: number } };
  created_at: string; expires_at: string;
  history?: { days?: number; addToInbox: boolean } | null; historyOnly?: boolean | null; analysis?: { limit: number; onlyContacts: boolean } | null;
};
type State = { enabled?: boolean; lookbackDays?: number; instagramHistory?: boolean; importPeriods?: number[]; analysisLimits?: number[]; sessions: Session[]; keptMessages: number };

const ACTIVE = new Set(["uploading", "queued", "running"]);
const date = (value?: string | null) => albanianDate(value);
const MAX_BYTES = 100 * 1024 * 1024;
const PERIODS: Record<number, string> = { 30: "Muaji i fundit", 90: "3 muajt e fundit", 180: "6 muajt e fundit" };
const DESTINATIONS: [string, string][] = [["style", "Stili i komunikimit"], ["example", "Shembuj realë"], ["knowledge", "Njohuri"], ["product", "Produkte"], ["service", "Shërbime"], ["profile", "Profili i biznesit"], ["workflow", "Procese"], ["gap", "Pyetje pa përgjigje"]];

/** Steps 1–2 of training: choose where the conversations come from, then follow the import. */
export function ConversationTraining({ slug }: { slug: string }) {
  const endpoint = `/api/conversation-training?slug=${encodeURIComponent(slug)}`;
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "inbox" | "upload" | "delete" | "retry">("");
  const [uploaded, setUploaded] = useState(0);
  const [files, setFiles] = useState<File[]>([]);
  const [ownerName, setOwnerName] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [days, setDays] = useState(90);
  const [analysisLimit, setAnalysisLimit] = useState(50);
  const [onlyContacts, setOnlyContacts] = useState(false);
  const analysis = { limit: analysisLimit, onlyContacts };
  // Only the periods the platform allows; the longest of them until the owner chooses.
  const periods = state?.importPeriods ?? [30, 90, 180];
  const period = periods.includes(days) ? days : periods[periods.length - 1];
  const periodLabel = (n: number) => (state?.lookbackDays && state.lookbackDays < n ? `${state.lookbackDays} ditët e fundit` : PERIODS[n] ?? `${n} ditët e fundit`);
  const [addToInbox, setAddToInbox] = useState(false);

  const load = useCallback(async () => {
    const response = await fetch(endpoint, { cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) { setError(data.error || "Importet nuk u ngarkuan."); return null; }
    setState(data);
    return data as State;
  }, [endpoint]);

  useEffect(() => { void load(); }, [load]);
  const active = state?.sessions.find((s) => ACTIVE.has(s.status));
  // Progress follows persisted import changes, including work started on another device.
  useEffect(() => {
    const unsubscribe = subscribeChanges(["training"], async () => { await load(); });
    return () => unsubscribe();
  }, [load]);

  async function post(body: Record<string, unknown>) {
    const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Veprimi nuk u krye. Provo përsëri.");
    return data;
  }

  async function fromInbox() {
    setBusy("inbox"); setError("");
    try { await post({ action: "inbox", days: period, addToInbox: state?.instagramHistory !== false && addToInbox, analysis }); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Importi nuk u nis."); }
    finally { setBusy(""); }
  }

  async function upload() {
    if (!files.length) return;
    setBusy("upload"); setError(""); setUploaded(0);
    try {
      const prepared = await post({ action: "upload", files: files.map((f) => ({ name: f.name, size: f.size })), ownerName: ownerName.trim() || undefined, analysis });
      for (const [i, target] of (prepared.uploads as { url: string }[]).entries()) {
        const file = files[i];
        const response = await fetch(target.url, { method: "PUT", headers: { "Content-Type": file.type || "application/octet-stream", "x-upsert": "false" }, body: file });
        if (!response.ok) {
          await post({ action: "delete", id: prepared.id }).catch(() => null);
          throw new Error(`«${file.name}» nuk u ngarkua. Kontrollo lidhjen dhe provo përsëri.`);
        }
        setUploaded(i + 1);
      }
      await post({ action: "uploaded", id: prepared.id });
      setFiles([]);
      if (input.current) input.current.value = "";
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Ngarkimi nuk u krye."); }
    finally { setBusy(""); }
  }

  async function remove(id?: string) {
    const all = !id;
    if (!window.confirm(all ? "Të fshihen të gjitha bisedat e importuara? Kjo nuk kthehet pas." : "Të fshihet ky import dhe mesazhet që solli?")) return;
    setBusy("delete"); setError("");
    try { await post(all ? { action: "delete_all" } : { action: "delete", id }); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Fshirja nuk u krye."); }
    finally { setBusy(""); }
  }

  function choose(list: FileList | null) {
    const chosen = [...(list ?? [])].slice(0, 20);
    const large = chosen.find((f) => f.size > MAX_BYTES);
    setError(large ? `«${large.name}» është më i madh se 100 MB. Shkarko nga Instagram vetëm «Mesazhet».` : "");
    setFiles(large ? [] : chosen);
  }

  async function retry(id: string) {
    setBusy("retry"); setError("");
    try { await post({ action: "retry_inbox", id }); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Riprovimi nuk u nis."); }
    finally { setBusy(""); }
  }
  const disabled = !!busy || !!active;
  // One step is current; the ones before it are done. Prano applies a suggestion at once, so reviewing and
  // applying are one step, and the test compares the agent now with the suggestions still open.
  const step = reviewing ? 2 : active || state?.sessions.length ? 1 : 0;
  // One import as one row: what it is, a short summary, one main action; the rest in its menu and its details.
  const session = (s: Session) => {
    const pct = s.progress.total ? Math.min(100, Math.round(((s.progress.done ?? 0) / s.progress.total) * 100)) : ACTIVE.has(s.status) ? 5 : 100;
    const findings = DESTINATIONS.filter(([key]) => s.stats.suggestions?.[key]).map(([key, label]) => `${label.toLowerCase()} ${s.stats.suggestions?.[key]}`).join(", ");
    const actions: RowMenuItem[] = [
      ...(s.source === "inbox" && s.history?.addToInbox && !ACTIVE.has(s.status)
        ? [{ label: busy === "retry" ? "Po nis…" : "Provo përsëri shtimin te Bisedat", disabled: disabled, onSelect: () => void retry(s.id) }] : []),
      { label: "Fshi importin", danger: true, disabled: !!busy, onSelect: () => void remove(s.id) },
    ];
    const failed = s.status === "failed" || s.status === "cancelled";
    return (
      <li key={s.id} className={`training-session is-${s.status}`}>
        <div className="training-session-head">
          <b>{s.historyOnly ? "Shtimi te Bisedat (riprovim)" : s.source === "inbox" ? "Bisedat" : "Eksporti i Instagram-it"}</b>
          <span>{date(s.created_at)}</span>
          <span className={`training-session-state${failed ? " is-failed" : ACTIVE.has(s.status) ? " is-running" : ""}`}>{failed ? "Nuk përfundoi" : ACTIVE.has(s.status) ? "Në punë" : "Gati"}</span>
          <RowMenu label={`Më shumë për importin e ${date(s.created_at)}`} items={actions} />
        </div>
        {ACTIVE.has(s.status) && (
          <>
            <div className="training-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><span style={{ width: `${pct}%` }} /></div>
            <p className="training-note">{s.status === "uploading" ? "Po ngarkohet…" : s.progress.label || "Në radhë…"}
              {s.status !== "uploading" && [stepOf(s), timeLeft(s.progress)].filter(Boolean).length > 0 && ` (${[stepOf(s), timeLeft(s.progress)].filter(Boolean).join(" · ")})`}
              {" "}Mund ta mbyllësh faqen: vazhdon vetë.</p>
            {s.error && <p className="training-warning">{s.error}</p>}
          </>
        )}
        {s.status === "ready" && (
          <p className="training-summary">
            {s.stats.conversations ?? 0} biseda
            {s.stats.suggestions ? ` · ${s.stats.analysedConversations ?? 0} të lexuara nga AI · ${findings || "asgjë e re"}` : ""}
            {s.stats.firstAt && ` · ${date(s.stats.firstAt)} – ${date(s.stats.lastAt)}`}
          </p>
        )}
        {s.status === "ready" && (
          <details className="training-details">
            <summary>Detajet</summary>
            <p className="training-note">
              {s.stats.messages ?? 0} mesazhe të reja{s.stats.duplicates ? ` (${s.stats.duplicates} ishin lexuar më parë)` : ""}.
              {" "}Klientët: {s.stats.customerMessages ?? 0} · Ti: {s.stats.ownerMessages ?? 0}{s.stats.agentMessages ? ` · Agjenti: ${s.stats.agentMessages}` : ""}.
              {s.stats.groupConversations ? ` ${s.stats.groupConversations} biseda grupi u anashkaluan.` : ""}
              {s.stats.skippedFiles ? ` ${s.stats.skippedFiles} skedarë nuk u lexuan.` : ""}
              {s.stats.inbox ? ` Te Bisedat: ${s.stats.inbox.messages} mesazhe në ${s.stats.inbox.conversations} biseda (${s.stats.inbox.created} të reja).` : ""}
            </p>
          </details>
        )}
        {s.stats.styleChanges?.map((c) => <p key={c} className="training-warning">{c}</p>)}
        {s.stats.warnings?.map((w) => <p key={w} className="training-warning">{w}</p>)}
        {failed && <p className="training-error">{s.error || "Importi nuk përfundoi."}</p>}
        {s.status === "ready" && s.stats.suggestions && (
          <button type="button" className={`btn ${reviewing === s.id ? "btn-ghost" : "btn-primary"} training-delete`} onClick={() => setReviewing(reviewing === s.id ? null : s.id)}>{reviewing === s.id ? "Mbyll" : "Shqyrto çfarë mësoi"}</button>
        )}
        {reviewing === s.id && <TrainingReview endpoint={endpoint} sessionId={s.id} onApplied={() => void load()} />}
      </li>
    );
  };
  return (
    <div className="training">
      <ol className="training-steps" aria-label="Hapat">
        {["Burimi", "Importi", "Shqyrto dhe prano", "Prova"].map((label, i) => (
          <li key={label} className={i === step ? "is-current" : i < step ? "is-done" : ""} aria-current={i === step ? "step" : undefined}>
            <span aria-hidden="true">{i < step ? "✓" : i + 1}</span>{label}</li>
        ))}
      </ol>

      <section className="training-card" aria-labelledby="training-source">
        <h2 id="training-source">1. Nga cilat biseda të mësojë?</h2>
        <div className="training-sources">
          <div className="training-source">
            <h3>Bisedat në Agjenti</h3>
            <p>Bisedat e Instagram-it dhe WhatsApp-it që janë tashmë te Bisedat, me historinë që Instagram jep për to.</p>
            <div className="training-history">
              <label className="training-owner">
                <span>Çfarë të importohet</span>
                <select className="field" value={period} disabled={disabled} onChange={(e) => setDays(Number(e.target.value))}>
                  {periods.map((n) => <option key={n} value={n}>{periodLabel(n)}</option>)}
                </select>
              </label>
              {state?.instagramHistory !== false && (
                <label className="training-check">
                  <input type="checkbox" checked={addToInbox} disabled={disabled} onChange={(e) => setAddToInbox(e.target.checked)} />
                  <span>Shto edhe historinë e Instagram-it te Bisedat. Klientët nuk marrin asgjë.</span>
                </label>
              )}
            </div>
            <button type="button" className="btn btn-primary" disabled={disabled} onClick={() => void fromInbox()}>
              {busy === "inbox" ? "Po nis…" : "Lexo bisedat"}
            </button>
          </div>
          <div className="training-source">
            <h3>Historia nga Instagram</h3>
            <p>Në Instagram: <b>Cilësimet → Qendra e llogarive → Informacioni yt → Shkarko informacionin</b>. Zgjidh vetëm <b>Mesazhet</b>, formatin <b>JSON</b> (ose HTML), dhe ngarko këtu skedarin ZIP.</p>
            {/* The browser's own file field speaks its language ("Choose files"); the field stays, behind an Albanian button. */}
            <label className="training-file">
              <input ref={input} type="file" className="sr-only" accept=".zip,.json,.html,.htm,application/zip,application/json,text/html" multiple disabled={disabled} onChange={(e) => choose(e.target.files)} />
              <span className="btn btn-ghost">Zgjidh eksportin</span>
              <span className="training-file-name">{files.length ? files.map((file) => file.name).join(", ") : "Asnjë skedar i zgjedhur"}</span>
            </label>
            <label className="training-owner">
              <span>Emri i llogarisë në Instagram <em>(opsionale)</em></span>
              <input className="field" value={ownerName} maxLength={120} disabled={disabled} placeholder="P.sh. Watchmaster" onChange={(e) => setOwnerName(e.target.value)} />
            </label>
            <button type="button" className="btn btn-primary" disabled={disabled || !files.length} onClick={() => void upload()}>
              {busy === "upload" ? `Po ngarkoj ${uploaded}/${files.length}…` : files.length > 1 ? `Ngarko ${files.length} skedarë` : "Ngarko eksportin"}
            </button>
          </div>
        </div>
        <div className="training-history training-analysis">
          <h3>Çfarë të lexojë AI pas importit</h3>
          <label className="training-owner">
            <span>Sa biseda</span>
            <select className="field" value={analysisLimit} disabled={disabled} onChange={(e) => setAnalysisLimit(Number(e.target.value))}>
              {(state?.analysisLimits ?? [10, 25, 50]).map((n) => <option key={n} value={n}>{n} bisedat më të reja</option>)}
            </select>
          </label>
          <label className="training-check">
            <input type="checkbox" checked={onlyContacts} disabled={disabled} onChange={(e) => setOnlyContacts(e.target.checked)} />
            <span>Vetëm bisedat ku klienti ka dërguar numër telefoni ose email (zakonisht ata që kanë bërë porosi).</span>
          </label>
          <p className="training-note">Importohen të gjitha bisedat e periudhës; AI lexon vetëm këto. Të tjerat mbeten për një lexim të mëvonshëm.</p>
        </div>
        <p className="training-note">Gjatë trajnimit nuk i dërgohet asnjë mesazh klientëve dhe nuk ndryshon asgjë te Agjenti, përveç bisedave që zgjedh t&apos;i shtosh te Bisedat (ato mbeten edhe kur fshin importin). Emrat, telefonat dhe email-et hiqen. Bisedat e importuara fshihen vetë pas 30 ditësh, ose kur t&apos;i fshish ti.</p>
        {error && <p className="training-error" role="alert">{error}</p>}
      </section>

      {!!state?.sessions.length && (
        <section className="training-card" aria-labelledby="training-imports">
          <h2 id="training-imports">2. Importet</h2>
          {/* The newest import and any still running are shown; the older ones fold away. */}
          <ul className="training-sessions">{state.sessions.filter((s, index) => index === 0 || ACTIVE.has(s.status)).map(session)}</ul>
          {state.sessions.some((s, index) => index > 0 && !ACTIVE.has(s.status)) && (
            <details className="training-older">
              <summary>Importet e mëparshme ({state.sessions.filter((s, index) => index > 0 && !ACTIVE.has(s.status)).length})</summary>
              <ul className="training-sessions">{state.sessions.filter((s, index) => index > 0 && !ACTIVE.has(s.status)).map(session)}</ul>
            </details>
          )}
          <p className="training-note">
            {state.keptMessages} mesazhe të ruajtura për trajnim.{" "}
            {state.keptMessages > 0 && !active && <button type="button" className="training-link" disabled={!!busy} onClick={() => void remove()}>Fshi të gjitha</button>}
          </p>
        </section>
      )}
    </div>
  );
}
