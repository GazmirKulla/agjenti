"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { IDLE, LiveClient, type LiveError, type LiveState, type LiveStatus } from "@/lib/live-assistant/client";
import { answerParts } from "@/lib/live-assistant/answer";
import styles from "./live-assistant.module.css";

const STATUS: Record<LiveStatus, string> = {
  idle: "Joaktiv",
  connecting: "Po lidhet…",
  listening: "Po dëgjon",
  paused: "Në pauzë",
  reconnecting: "Po rilidhet…",
};
/** Nothing is shown while it is unclear who spoke. */
const SPEAKERS = { A: "A · pyet", B: "B · përgjigjet", unclear: null };
const ERRORS: Record<LiveError, string> = {
  microphone_denied: "Mikrofoni nuk u lejua. Lejoje te cilësimet e shfletuesit dhe provo përsëri.",
  microphone_missing: "Nuk u gjet asnjë mikrofon i lirë. Kontrollo pajisjen dhe provo përsëri.",
  unsupported: "Ky shfletues nuk e mbështet bisedën e drejtpërdrejtë.",
  unauthorized: "Sesioni yt ka mbaruar. Hyr përsëri në llogari.",
  rate_limited: "Ke hapur shumë lidhje. Provo përsëri pas pak minutash.",
  unavailable: "Lidhja nuk u hap dot. Provo përsëri pas pak.",
  response_failed: "Përgjigjja e fundit nuk u krye. Dëgjimi vazhdon.",
};

/** Text sizes, as a share of the normal one. The choice is kept in this browser. */
const SIZES = [0.6, 0.8, 1, 1.25, 1.5, 1.8];
const NORMAL_SIZE = SIZES.indexOf(1);
const SIZE_KEY = "agjenti-live-text-size";

function useTextSize() {
  const [size, setSize] = useState(NORMAL_SIZE);
  useEffect(() => {
    try {
      const saved = SIZES.indexOf(Number(localStorage.getItem(SIZE_KEY)));
      if (saved >= 0) setSize(saved);
    } catch { /* Storage may be blocked: the normal size applies. */ }
  }, []);
  const change = (step: number) => {
    const next = Math.min(Math.max(size + step, 0), SIZES.length - 1);
    setSize(next);
    try { localStorage.setItem(SIZE_KEY, String(SIZES[next])); } catch { /* It applies until the page closes. */ }
  };
  return { scale: SIZES[size], change, smallest: size === 0, largest: size === SIZES.length - 1 };
}

function Answer({ text }: { text: string }) {
  return (
    <div className={styles.answer} lang="en">
      {answerParts(text).map((part, index) => part.kind === "code" ? <Code key={index} code={part.text} language={part.language} /> : <p key={index}>{part.text}</p>)}
    </div>
  );
}

function Code({ code, language }: { code: string; language: string }) {
  const [copied, setCopied] = useState<string | null>(null);
  return (
    <figure className={styles.code}>
      <figcaption>
        <span>{language}</span>
        <button type="button" lang="sq" onClick={() => void navigator.clipboard.writeText(code).then(() => setCopied(code), () => undefined)}>{copied === code ? "U kopjua" : "Kopjo"}</button>
      </figcaption>
      <pre tabIndex={0}><code>{code}</code></pre>
    </figure>
  );
}

export function LiveAssistant() {
  const [state, setState] = useState<LiveState>(IDLE);
  const [consent, setConsent] = useState(false);
  const textSize = useTextSize();
  const client = useRef<LiveClient | null>(null);
  const feed = useRef<HTMLElement>(null);
  /** Follows the newest answer until the reader scrolls up. */
  const following = useRef(true);

  useEffect(() => {
    const live = new LiveClient(setState);
    client.current = live;
    return () => live.stop();
  }, []);

  const { status, speaking, error } = state;
  // A spoken turn without text yet, or noise the model left unanswered, has nothing to show.
  const turns = state.turns.filter(turn => turn.text.trim());
  const idle = status === "idle";

  useEffect(() => {
    if (following.current && feed.current) feed.current.scrollTop = feed.current.scrollHeight;
  }, [state.turns, textSize.scale]);
  // Consent belongs to one session: the next one may have other people in it.
  useEffect(() => { if (idle) setConsent(false); }, [idle]);

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div className={styles.heading}>
          <h1>Asistenti i drejtpërdrejtë</h1>
          <p className={styles.status} role="status" data-status={status} data-speaking={speaking || undefined}>
            <span className={styles.dot} aria-hidden="true" />{STATUS[status]}
          </p>
        </div>
        <div className={styles.sizes} role="group" aria-label="Madhësia e tekstit">
          <button type="button" aria-label="Zvogëlo tekstin" title="Zvogëlo tekstin" disabled={textSize.smallest} onClick={() => textSize.change(-1)}>A−</button>
          <button type="button" aria-label="Zmadho tekstin" title="Zmadho tekstin" disabled={textSize.largest} onClick={() => textSize.change(1)}>A+</button>
        </div>
      </header>

      <section ref={feed} className={styles.feed} style={{ "--scale": textSize.scale } as CSSProperties} aria-label="Përgjigjet" aria-live="polite" tabIndex={0}
        onScroll={event => { const box = event.currentTarget; following.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80; }}>
        {turns.length === 0
          ? <p className={styles.empty}>{idle ? "Fol në çdo gjuhë. Përgjigjet shfaqen këtu, me shkrim dhe në anglisht." : "Fol lirshëm. Përgjigjja shfaqet sapo mbaron fjalia."}</p>
          : turns.map(turn => turn.role === "assistant"
            ? <Answer key={turn.id} text={turn.text} />
            : <p key={turn.id} className={styles.heard} dir="auto" lang="">{turn.speaker && SPEAKERS[turn.speaker] && <strong lang="sq" data-speaker={turn.speaker}>{SPEAKERS[turn.speaker]}</strong>}{turn.text}</p>)}
      </section>

      <footer className={styles.footer}>
        {error && <p className={styles.error} role="alert">{ERRORS[error]}</p>}
        {idle && (
          <label className={styles.consent}>
            <input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} />
            <span>Të gjithë pjesëmarrësit e dinë dhe pranojnë që biseda të dëgjohet. Zëri përpunohet nga OpenAI; Agjenti.app nuk ruan as zërin, as tekstin.</span>
          </label>
        )}
        <div className={styles.controls}>
          {idle
            ? <button type="button" className={styles.primary} disabled={!consent} onClick={() => { following.current = true; void client.current?.start(); }}>Nis</button>
            : <>
              {status === "paused"
                ? <button type="button" className={styles.primary} onClick={() => client.current?.resume()}>Vazhdo</button>
                : <button type="button" className={styles.primary} disabled={status === "connecting"} onClick={() => client.current?.pause()}>Pauzë</button>}
              <button type="button" className={styles.stop} onClick={() => client.current?.stop()}>Ndalo</button>
            </>}
          <button type="button" className={styles.secondary} disabled={state.turns.length === 0} onClick={() => client.current?.clear()}>Pastro</button>
        </div>
      </footer>
    </main>
  );
}
