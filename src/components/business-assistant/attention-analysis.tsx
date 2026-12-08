"use client";
import { useRef, useState } from "react";
import { ProposedAction } from "./proposed-action";
import Link from "next/link";
import { Icon } from "@/components/dashboard/icon";
import type { AttentionItem, AttentionMessage } from "@/lib/business-assistant/attention-model";

/**
 * "Analiza e Agjentit": the owner asks, once per click, what one flagged conversation means (Phase 2A, switched on per
 * business). It sits apart from what the system detected and from the owner's own choices: the analysis proposes,
 * the owner decides, and nothing here changes the item. Each click goes to the server, which reuses a stored reading
 * when nothing it depends on changed and keeps the daily budget. Where a platform admin switched on automatic reading
 * (Phase 2B), the server may have read the item before it was opened: `ready` is that reading, shown while current.
 */
type Source = { ref: string; kind: string; title: string };
type Base = { reason: string; basis?: Source[]; evidenceShows?: string | null };
export type Reading =
  | ({ outcome: "action_recommended"; action: { id: string; label: string; href: string }; evidence: string | null } & Base)
  | ({ outcome: "no_action_needed"; evidence: string | null } & Base)
  | ({ outcome: "insufficient_evidence"; missing: string; evidence: string | null } & Base)
  | ({ outcome: "unsupported_action"; need: string; evidence: string } & Base)
  | { outcome: "failed"; failure: string };
/** `id` names the stored reading; `feedback` says the server can store the owner's feedback on it. */
export type Analysis = { understanding: Reading; reused?: boolean; createdAt?: string; origin?: "owner" | "automatic"; id?: string; feedback?: boolean };
type Rating = "useful" | "not_useful" | "incorrect";
const ratings: { choice: Rating; label: string }[] = [
  { choice: "useful", label: "E dobishme" }, { choice: "not_useful", label: "Jo e dobishme" }, { choice: "incorrect", label: "E pasaktë" }];
type State = { phase: "idle" } | { phase: "loading" } | { phase: "error" } | { phase: "done"; analysis: Analysis };

/** Each outcome: its words, and an icon so it never rests on colour alone. */
export const outcomes = {
  action_recommended: { title: "Rekomandohet një veprim", icon: "recommend", tone: "action" },
  no_action_needed: { title: "Nuk kërkohet veprim tani", icon: "check", tone: "calm" },
  insufficient_evidence: { title: "Informacion i pamjaftueshëm", icon: "info", tone: "neutral" },
  unsupported_action: { title: "Veprimi nuk mbështetet këtu", icon: "wrench", tone: "attention" },
  failed: { title: "Analiza nuk u përfundua", icon: "refresh", tone: "neutral" },
} as const;

const kinds: Record<string, string> = { instructions: "Udhëzim", communication: "Komunikimi", profile: "Profili", process: "Procesi",
  knowledge: "Njohuri", product: "Produkt", service: "Shërbim", order: "Porosi" };

/** Where the owner already edits a cited record; a kind without its own page opens the list it lives in. */
export function sourceHref(base: string, source: Source) {
  const id = source.ref.includes(":") ? source.ref.slice(source.ref.indexOf(":") + 1) : "";
  switch (source.kind) {
    case "knowledge": return `${base}/knowledge?entry=${encodeURIComponent(id)}`;
    case "product": return `${base}/products/${encodeURIComponent(id)}`;
    case "service": return `${base}/services`;
    case "order": return `${base}/orders?order=${encodeURIComponent(id)}`;
    case "profile": return `${base}/agents/business`;
    case "process": return `${base}/agents/process`;
    case "instructions": case "communication": return `${base}/agents`;
    default: return null;
  }
}

/** Why an analysis did not finish, in the owner's words, and whether trying again can help. */
export function failureText(failure: string): { text: string; retry: boolean } {
  switch (failure) {
    case "budget_exhausted": return { text: "U arrit kufiri ditor i analizave për këtë biznes. Provo përsëri nesër.", retry: false };
    case "no_customer_message": return { text: "Biseda nuk ka ende mesazh nga klienti për t’u analizuar.", retry: false };
    case "no_conversation": return { text: "Kjo punë nuk ka bisedë të lidhur për t’u analizuar.", retry: false };
    case "budget_unavailable": case "budget_unpriced": return { text: "Kufiri i kostos nuk u verifikua, prandaj analiza nuk nisi.", retry: true };
    case "invalid_reading": return { text: "Përgjigjja e modelit nuk kaloi kontrollet dhe nuk u shfaq.", retry: true };
    default: return { text: "Analiza nuk u përfundua për një problem teknik.", retry: true };
  }
}

const when = (value: string) => new Date(value).toLocaleString("sq-AL", { dateStyle: "short", timeStyle: "short" });

/**
 * A newer message than the analysis makes it outdated: the next click reads again. The newest message shown is
 * compared by time, so the comparison never depends on which messages the preview leaves out.
 */
export function isOutdated(analysis: Analysis, messages: readonly AttentionMessage[] | undefined) {
  if (!analysis.createdAt || !messages?.length) return false;
  return messages.some(message => Date.parse(message.at) > Date.parse(analysis.createdAt!));
}

export function AttentionAnalysis({ slug, item, messages, ready, staleReading, initial }: {
  slug: string; item: AttentionItem; messages?: readonly AttentionMessage[];
  /** The server's own reading of this item, made before it was opened (attention detail); shown until the owner asks. */
  ready?: Analysis;
  /** The server read this item earlier, but something it rested on changed since: it is not shown. */
  staleReading?: boolean;
  /** Only for previews and tests: the state to start from. */
  initial?: State;
}) {
  const [asked, setState] = useState<State>(initial ?? { phase: "idle" });
  // The detail arrives after the panel: a ready reading fills the panel only until the owner asks for their own.
  const state: State = asked.phase === "idle" && ready ? { phase: "done", analysis: ready } : asked;
  const running = useRef(false);
  // The owner's rating of the reading shown, per reading id; "saving" while it is sent, "failed" when it was not stored.
  const [rated, setRated] = useState<{ id: string; choice: Rating | null; status: "saved" | "saving" | "failed" } | null>(null);
  const base = `/b/${encodeURIComponent(slug)}`;

  async function analyse() {
    // One request at a time: a second click while one runs is ignored, not queued.
    if (running.current) return;
    running.current = true;
    setState({ phase: "loading" });
    try {
      const response = await fetch("/api/business-assistant/attention/understand", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ slug, item: item.id }) });
      const body = response.ok ? await response.json() as Analysis : null;
      setState(body?.understanding ? { phase: "done", analysis: body } : { phase: "error" });
    } catch { setState({ phase: "error" }); }
    finally { running.current = false; }
  }

  /** Stores the owner's feedback on this reading; a followed step is sent even as the page navigates away. */
  function feedback(id: string, choice: Rating | "followed") {
    const sent = fetch("/api/business-assistant/attention/reading-feedback", { method: "POST", keepalive: true,
      headers: { "content-type": "application/json" }, body: JSON.stringify({ slug, item: item.id, reading: id, choice }) });
    if (choice === "followed") { void sent.catch(() => undefined); return; }
    setRated({ id, choice, status: "saving" });
    sent.then(response => setRated({ id, choice, status: response.ok ? "saved" : "failed" }))
      .catch(() => setRated({ id, choice, status: "failed" }));
  }

  const loading = state.phase === "loading";
  const analysis = state.phase === "done" ? state.analysis : null;
  const reading = analysis?.understanding;
  const outdated = analysis ? isOutdated(analysis, messages) : false;
  const retry = state.phase === "error" || (!!reading && (reading.outcome !== "failed" || failureText(reading.failure).retry));
  const meta = reading && reading.outcome !== "failed" && analysis?.createdAt
    ? `${analysis.origin === "automatic" ? "Analizuar automatikisht" : analysis.reused ? "E ruajtur" : "Analizuar"} · ${when(analysis.createdAt)}` : null;

  return <section className="attention-analysis" aria-labelledby={`analysis-${item.id}`} aria-busy={loading}>
    <header>
      <span className="attention-analysis-mark" aria-hidden="true"><Icon name="spark" size={14} /></span>
      <h3 id={`analysis-${item.id}`}>Analiza e Agjentit</h3>
      {meta && <small>{meta}</small>}
    </header>

    {state.phase === "idle" && <div className="attention-analysis-start">
      <p>Agjenti lexon bisedën dhe atë që di për biznesin, dhe të thotë çfarë po ndodh dhe çfarë duhet bërë.</p>
      {staleReading && <p className="attention-analysis-outdated" role="note"><Icon name="clock" size={14} />Analiza automatike e mëparshme nuk shfaqet: pas saj ndryshuan të dhënat e bisedës ose të biznesit.</p>}
      <button type="button" className="btn btn-ghost btn-small" onClick={() => void analyse()}><Icon name="spark" size={14} />Kupto rastin</button>
    </div>}

    {loading && <div className="attention-analysis-loading" role="status">
      <span className="attention-analysis-pulse" aria-hidden="true"><i /><i /><i /></span>Agjenti po analizon bisedën…
    </div>}

    {state.phase === "error" && <div className="attention-analysis-result" data-tone="neutral" role="status">
      <p className="attention-analysis-outcome"><Icon name={outcomes.failed.icon} size={16} />{outcomes.failed.title}</p>
      <p>Lidhja me serverin dështoi. Puna mbetet siç ishte.</p>
    </div>}

    {reading?.outcome === "failed" && (() => {
      const { text } = failureText(reading.failure);
      return <div className="attention-analysis-result" data-tone="neutral" role="status">
        <p className="attention-analysis-outcome"><Icon name={outcomes.failed.icon} size={16} />{outcomes.failed.title}</p>
        <p>{text}</p>
      </div>;
    })()}

    {reading && reading.outcome !== "failed" && <div className="attention-analysis-result" data-tone={outcomes[reading.outcome].tone} role="status">
      {outdated && <p className="attention-analysis-outdated" role="note"><Icon name="clock" size={14} />Ka mesazhe të reja pas kësaj analize.</p>}
      <p className="attention-analysis-outcome"><Icon name={outcomes[reading.outcome].icon} size={16} />{outcomes[reading.outcome].title}</p>
      <p className="attention-analysis-reason">{reading.reason}</p>
      {reading.outcome === "insufficient_evidence" && <p className="attention-analysis-field"><span>Mungon</span>{reading.missing}</p>}
      {reading.outcome === "unsupported_action" && <p className="attention-analysis-field"><span>Nevojitet</span>{reading.need}</p>}
      {(reading.evidence || !!reading.basis?.length) && <div className="attention-analysis-evidence">
        {reading.evidence && <figure>
          <blockquote>{reading.evidence}</blockquote>
          <figcaption>Klienti{(() => { const at = quotedAt(reading.evidence, messages); return at ? ` · ${when(at)}` : ""; })()}</figcaption>
        </figure>}
        {reading.evidence && reading.evidenceShows && <p className="attention-analysis-field"><span>Çfarë tregon</span>{reading.evidenceShows}</p>}
        {!!reading.basis?.length && <ul aria-label="Të dhënat e biznesit ku mbështetet">
          {reading.basis.map(source => {
            const href = sourceHref(base, source);
            return <li key={source.ref}><span>{kinds[source.kind] ?? "Burim"}</span>
              {href ? <Link href={href}>{source.title}</Link> : source.title}</li>;
          })}
        </ul>}
      </div>}
      {reading.outcome === "action_recommended" && <Link className="btn btn-ghost btn-small attention-analysis-action" href={reading.action.href}
        onClick={() => { if (analysis?.id && analysis.feedback) feedback(analysis.id, "followed"); }}>
        {reading.action.label}<Icon name="arrow" size={14} /></Link>}
      {reading.outcome === "action_recommended" && analysis?.id && <ProposedAction slug={slug} source={{ kind: "reading", id: analysis.id }} />}
      {analysis?.id && analysis.feedback && (() => {
        const mine = rated?.id === analysis.id ? rated : null;
        return <div className="attention-feedback" role="group" aria-label="Vlerëso analizën">
          <span>Kjo analizë:</span>
          {ratings.map(({ choice, label }) => <button key={choice} type="button" aria-pressed={mine?.choice === choice}
            disabled={mine?.status === "saving"} onClick={() => feedback(analysis.id!, choice)}>{label}</button>)}
          {mine?.status === "saved" && <span role="status">U ruajt.</span>}
          {mine?.status === "failed" && <span role="status">Vlerësimi nuk u ruajt.</span>}
        </div>;
      })()}
    </div>}

    {(reading || state.phase === "error") && (retry || reading?.outcome !== "failed") && <footer>
      {reading && reading.outcome !== "failed" ? <small>Agjenti propozon; vendimi është yti. Analiza nuk e mbyll këtë punë.</small> : <small />}
      {retry && <button type="button" className="btn btn-ghost btn-small" onClick={() => void analyse()}><Icon name="refresh" size={14} />Analizo përsëri</button>}
    </footer>}
  </section>;
}

/** The time of the customer message the quote was copied from (the server checked the quote is the customer's own). */
function quotedAt(quote: string, messages: readonly AttentionMessage[] | undefined) {
  const wanted = squash(quote);
  return messages?.find(message => message.from === "customer" && squash(message.text).indexOf(wanted) >= 0)?.at ?? null;
}
const squash = (text: string) => text.toLocaleLowerCase().replace(/\s+/g, " ").trim();
