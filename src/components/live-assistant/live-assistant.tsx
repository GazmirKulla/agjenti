"use client";

import { useEffect, useRef, useState } from "react";
import { IDLE, LiveClient, type LiveError, type LiveState, type LiveStatus } from "@/lib/live-assistant/client";
import { HostShare } from "@/lib/live-assistant/shared-client";
import { Feed, TextSizeButtons, useTextSize } from "./feed";
import styles from "./live-assistant.module.css";

const STATUS: Record<LiveStatus, string> = {
  idle: "Joaktiv",
  connecting: "Po lidhet…",
  listening: "Po dëgjon",
  paused: "Në pauzë",
  reconnecting: "Po rilidhet…",
};
const ERRORS: Record<LiveError, string> = {
  microphone_denied: "Mikrofoni nuk u lejua. Lejoje te cilësimet e shfletuesit dhe provo përsëri.",
  microphone_missing: "Nuk u gjet asnjë mikrofon i lirë. Kontrollo pajisjen dhe provo përsëri.",
  unsupported: "Ky shfletues nuk e mbështet bisedën e drejtpërdrejtë.",
  unauthorized: "Sesioni yt ka mbaruar. Hyr përsëri në llogari.",
  rate_limited: "Ke hapur shumë lidhje. Provo përsëri pas pak minutash.",
  unavailable: "Lidhja nuk u hap dot. Provo përsëri pas pak.",
  response_failed: "Përgjigjja e fundit nuk u krye. Dëgjimi vazhdon.",
};

export function LiveAssistant() {
  const [state, setState] = useState<LiveState>(IDLE);
  const [consent, setConsent] = useState(false);
  /** The partner's link and how many have it open; `partners` is null when the link could not be opened. */
  const [shared, setShared] = useState<{ token: string; partners: number | null } | null>(null);
  const [copied, setCopied] = useState(false);
  const textSize = useTextSize();
  const client = useRef<LiveClient | null>(null);
  const share = useRef<HostShare | null>(null);

  useEffect(() => {
    const live = new LiveClient(next => {
      setState(next);
      share.current?.update(next);
      // The link belongs to one session.
      if (next.status === "idle") { share.current = null; setShared(null); }
    }, (id, done) => share.current?.photoDone(id, done));
    client.current = live;
    return () => live.stop();
  }, []);

  const { status, speaking, error } = state;
  const idle = status === "idle";
  // Consent belongs to one session: the next one may have other people in it.
  useEffect(() => { if (idle) setConsent(false); }, [idle]);

  const sharePartnerLink = async () => {
    if (!client.current) return;
    if (!share.current) {
      const created = new HostShare(client.current, partners => setShared({ token: created.token, partners }));
      created.update(state);
      share.current = created;
      setShared({ token: created.token, partners: 0 });
    }
    const url = `${location.origin}/live-assistant/partner/${share.current.token}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2_500);
    } catch { window.prompt("Linku i partnerit", url); }
  };
  const photo = (id: string) => ({ id, src: client.current?.photo(id) ?? "", note: "Foto nga partneri" });

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div className={styles.heading}>
          <h1>Asistenti i drejtpërdrejtë</h1>
          <p className={styles.status} role="status" data-status={status} data-speaking={speaking || undefined}>
            <span className={styles.dot} aria-hidden="true" />{STATUS[status]}{shared?.partners ? " · partneri u lidh" : ""}
          </p>
        </div>
        <TextSizeButtons size={textSize} />
      </header>

      <Feed turns={state.turns} scale={textSize.scale} photo={photo}
        waiting={state.waiting.map(id => ({ ...photo(id), note: status === "paused" ? "Foto nga partneri · pret Vazhdo" : "Foto nga partneri · po dërgohet" }))}
        empty={idle ? "Fol në çdo gjuhë. Përgjigjet shfaqen këtu, me shkrim dhe në anglisht." : "Fol lirshëm. Përgjigjja shfaqet sapo mbaron fjalia."} />

      <footer className={styles.footer}>
        {error && <p className={styles.error} role="alert">{ERRORS[error]}</p>}
        {shared?.partners === null && <p className={styles.error} role="alert">Linku i partnerit nuk u hap. Ndalo seancën dhe nise përsëri.</p>}
        {idle
          ? <label className={styles.consent}>
            <input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} />
            <span>Të gjithë pjesëmarrësit e dinë dhe pranojnë që biseda të dëgjohet. Zëri përpunohet nga OpenAI dhe nuk ruhet te Agjenti.app. Nëse e ndan me partnerin, teksti dhe fotot mbahen përkohësisht në memorien e serverit dhe fshihen kur ndalon.</span>
          </label>
          : status !== "connecting" && <button type="button" className={styles.link} onClick={() => void sharePartnerLink()}>{copied ? "Linku u kopjua" : "Kopjo linkun për partnerin"}</button>}
        <div className={styles.controls}>
          {idle
            ? <button type="button" className={styles.primary} disabled={!consent} onClick={() => void client.current?.start()}>Nis</button>
            : <>
              {status === "paused"
                ? <button type="button" className={styles.primary} onClick={() => { share.current?.actedHere(); client.current?.resume(); }}>Vazhdo</button>
                : <button type="button" className={styles.primary} disabled={status === "connecting"} onClick={() => { share.current?.actedHere(); client.current?.pause(); }}>Pauzë</button>}
              <button type="button" className={styles.stop} onClick={() => client.current?.stop()}>Ndalo</button>
            </>}
          <button type="button" className={styles.secondary} disabled={state.turns.length === 0 && state.waiting.length === 0} onClick={() => { share.current?.cleared(); client.current?.clear(); }}>Pastro</button>
        </div>
      </footer>
    </main>
  );
}
