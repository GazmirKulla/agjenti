"use client";

import { useEffect, useRef, useState } from "react";
import { followAsPartner, OPENING, photoUrl, preparePhoto, sendCommand, sendPhoto, type PartnerState } from "@/lib/live-assistant/shared-client";
import { Feed, TextSizeButtons, useTextSize, type FeedPhoto } from "./feed";
import styles from "./live-assistant.module.css";

const STATUS = { connecting: "Po lidhet…", listening: "Po dëgjon", paused: "Në pauzë", reconnecting: "Po rilidhet…" };
const PHOTO = { waiting: "Foto nga partneri · pret", sent: "Foto nga partneri", failed: "Foto nga partneri · AI nuk e mori dot. Provo një foto tjetër." };
type Upload = { id: string; blob: Blob; src: string; state: "preview" | "sending" | "failed" };

/** The partner's device: the conversation live, photos, and pause or resume. It has no microphone and no call to the AI. */
export function LivePartner({ token }: { token: string }) {
  const [state, setState] = useState<PartnerState>(OPENING);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [problem, setProblem] = useState("");
  const [asking, setAsking] = useState(false);
  const textSize = useTextSize();
  const gallery = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);

  useEffect(() => followAsPartner(token, setState), [token]);
  // Once the session lists a photo, the session shows it and this page's copy goes.
  useEffect(() => setUploads(list => {
    const listed = (upload: Upload) => state.photos.some(photo => photo.id === upload.id);
    if (!list.some(listed)) return list;
    for (const upload of list) if (listed(upload)) URL.revokeObjectURL(upload.src);
    return list.filter(upload => !listed(upload));
  }), [state.photos]);

  const { phase, connected, online, status, command } = state;
  const live = phase === "live", here = live && connected && online;
  const change = (id: string, next: Partial<Upload>) => setUploads(list => list.map(upload => (upload.id === id ? { ...upload, ...next } : upload)));
  const preview = uploads.find(upload => upload.state === "preview");

  const choose = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    setProblem("");
    try {
      const blob = await preparePhoto(file);
      setUploads(list => [...list.filter(upload => upload.state !== "preview"), { id: crypto.randomUUID(), blob, src: URL.createObjectURL(blob), state: "preview" }]);
    } catch { setProblem("Fotoja nuk u lexua dot. Provo një foto tjetër."); }
  };
  const upload = async ({ id, blob }: Upload) => {
    change(id, { state: "sending" });
    if (!(await sendPhoto(token, id, blob))) change(id, { state: "failed" });
  };
  const ask = async (want: "pause" | "resume") => {
    setProblem("");
    setAsking(true);
    if (!(await sendCommand(token, want, command.seq))) setProblem("Komanda nuk u krye. Shiko gjendjen dhe provo përsëri.");
    setAsking(false);
  };

  const note = !live ? (phase === "opening" ? "Po hapet…" : "Seanca nuk është aktive") : !connected ? "Pa lidhje. Po rilidhet…" : !online ? "Pajisja kryesore u shkëput" : STATUS[status];
  const inTurns = new Set(state.turns.map(turn => turn.photo));
  const waiting: FeedPhoto[] = [
    ...state.photos.filter(photo => !inTurns.has(photo.id)).map(photo => ({ id: photo.id, src: photoUrl(token, photo.id), note: photo.state === "waiting" && status === "paused" ? "Foto nga partneri · pret Vazhdo" : PHOTO[photo.state] })),
    ...uploads.filter(upload => upload.state !== "preview" && !state.photos.some(photo => photo.id === upload.id)).map(upload => ({ id: upload.id, src: upload.src, note: upload.state === "failed" ? "Nuk u dërgua" : "Po dërgohet…" })),
  ];
  const photo = (id: string) => ({ id, src: photoUrl(token, id), note: PHOTO.sent });
  const failed = uploads.find(upload => upload.state === "failed");
  const want = status === "paused" ? "resume" : "pause";
  const pending = command.pending ? (command.want === "pause" ? "Pauza në pritje…" : "Vazhdimi në pritje…") : null;

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div className={styles.heading}>
          <h1>Asistenti i drejtpërdrejtë</h1>
          <p className={styles.status} role="status" data-status={here ? status : live ? "reconnecting" : "idle"} data-speaking={(here && state.speaking) || undefined}>
            <span className={styles.dot} aria-hidden="true" />{note}
          </p>
        </div>
        <TextSizeButtons size={textSize} />
      </header>

      <Feed turns={state.turns} waiting={waiting} photo={photo} scale={textSize.scale}
        empty={phase === "missing" ? "Ky link nuk është aktiv. Kërko një link të ri nga pajisja kryesore." : phase === "ended" ? "Seanca mbaroi." : "Biseda shfaqet këtu sapo të flitet te pajisja kryesore."} />

      {phase !== "missing" && phase !== "ended" && (
        <footer className={styles.footer}>
          {problem && <p className={styles.error} role="alert">{problem}</p>}
          {preview
            ? <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className={styles.preview} src={preview.src} alt="Fotoja që do të dërgohet" />
              <div className={styles.controls}>
                <button type="button" className={styles.primary} disabled={!live} onClick={() => void upload(preview)}>Dërgo</button>
                <button type="button" onClick={() => { URL.revokeObjectURL(preview.src); setUploads(list => list.filter(item => item.id !== preview.id)); }}>Anulo</button>
              </div>
            </>
            : <>
              {failed && <button type="button" className={styles.link} onClick={() => void upload(failed)}>Dërgoje foton përsëri</button>}
              <div className={styles.controls}>
                <button type="button" className={styles.primary} disabled={!live || !connected || asking || command.pending || (want === "resume" && !online)} onClick={() => void ask(want)}>{pending ?? (want === "resume" ? "Vazhdo" : "Pauzë")}</button>
                <button type="button" disabled={!live} onClick={() => gallery.current?.click()}>Shto foto</button>
                <button type="button" disabled={!live} onClick={() => camera.current?.click()}>Kamera</button>
              </div>
            </>}
          <input ref={gallery} type="file" accept="image/*" hidden aria-label="Foto nga galeria" onChange={event => void choose(event.currentTarget)} />
          <input ref={camera} type="file" accept="image/*" capture="environment" hidden aria-label="Foto me kamerë" onChange={event => void choose(event.currentTarget)} />
        </footer>
      )}
    </main>
  );
}
