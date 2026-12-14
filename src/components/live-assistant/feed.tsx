"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { answerParts } from "@/lib/live-assistant/answer";
import type { Turn } from "@/lib/live-assistant/conversation";
import styles from "./live-assistant.module.css";

/** Nothing is shown while it is unclear who spoke. */
const SPEAKERS = { A: "A · pyet", B: "B · përgjigjet", unclear: null };

/** Text sizes, as a share of the normal one. The choice is kept in this browser. */
const SIZES = [0.6, 0.8, 1, 1.25, 1.5, 1.8];
const NORMAL_SIZE = SIZES.indexOf(1);
const SIZE_KEY = "agjenti-live-text-size";

export function useTextSize() {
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

export function TextSizeButtons({ size }: { size: ReturnType<typeof useTextSize> }) {
  return (
    <div className={styles.sizes} role="group" aria-label="Madhësia e tekstit">
      <button type="button" aria-label="Zvogëlo tekstin" title="Zvogëlo tekstin" disabled={size.smallest} onClick={() => size.change(-1)}>A−</button>
      <button type="button" aria-label="Zmadho tekstin" title="Zmadho tekstin" disabled={size.largest} onClick={() => size.change(1)}>A+</button>
    </div>
  );
}

export type FeedPhoto = { id: string; src: string; note: string };

function Photo({ photo }: { photo: FeedPhoto }) {
  // eslint-disable-next-line @next/next/no-img-element -- A private image: the image optimizer must not keep a copy.
  const image = <img src={photo.src} alt="Foto e shtuar nga partneri" />;
  return (
    <figure className={styles.photo}>
      {/* Browsers do not open a data URL as a page. */}
      {photo.src.startsWith("/") ? <a href={photo.src} target="_blank" rel="noreferrer">{image}</a> : image}
      <figcaption>{photo.note}</figcaption>
    </figure>
  );
}

/** The conversation, the same on both devices. `waiting` photos are not part of it yet and come last. */
export function Feed({ turns, waiting, photo, scale, empty }: { turns: Turn[]; waiting: FeedPhoto[]; photo: (id: string) => FeedPhoto; scale: number; empty: ReactNode }) {
  const feed = useRef<HTMLElement>(null);
  /** Follows the newest answer until the reader scrolls up. */
  const following = useRef(true);
  // A spoken turn without text yet, or noise the model left unanswered, has nothing to show.
  const shown = turns.filter(turn => turn.photo || turn.text.trim());
  const blank = !shown.length && !waiting.length;
  useEffect(() => {
    if (blank) following.current = true;
    if (following.current && feed.current) feed.current.scrollTop = feed.current.scrollHeight;
  }, [turns, waiting.length, scale, blank]);
  return (
    <section ref={feed} className={styles.feed} style={{ "--scale": scale } as CSSProperties} aria-label="Përgjigjet" aria-live="polite" tabIndex={0}
      onLoadCapture={() => { if (following.current && feed.current) feed.current.scrollTop = feed.current.scrollHeight; }}
      onScroll={event => { const box = event.currentTarget; following.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80; }}>
      {blank && <p className={styles.empty}>{empty}</p>}
      {shown.map(turn => turn.photo
        ? <Photo key={turn.id} photo={photo(turn.photo)} />
        : turn.role === "assistant"
          ? <Answer key={turn.id} text={turn.text} />
          : <p key={turn.id} className={styles.heard} dir="auto" lang="">{turn.speaker && SPEAKERS[turn.speaker] && <strong lang="sq" data-speaker={turn.speaker}>{SPEAKERS[turn.speaker]}</strong>}{turn.text}</p>)}
      {waiting.map(item => <Photo key={item.id} photo={item} />)}
    </section>
  );
}
