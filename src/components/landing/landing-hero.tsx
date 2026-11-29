"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { BrandLogo } from "@/components/brand/logo";
import { Icon } from "@/components/dashboard/icon";

const sources = [
  { id: "knowledge", label: "Njohuritë", icon: "knowledge" },
  { id: "products", label: "Produktet", icon: "products" },
  { id: "services", label: "Shërbimet", icon: "briefcase" },
  { id: "catalogs", label: "Katalogët", icon: "file" },
];

// Illustrative scenarios only. They never send messages or create records.
const examples = [
  {
    id: "order", label: "Porosi", source: "products", icon: "orders", channel: "instagram",
    question: "A e keni çantën bezhë?",
    reply: "Po, është në stok dhe kushton 2 500 lekë. Ta porosis?",
    confirmation: "Po, e konfirmoj porosinë.",
    sourceDetail: "Çantë bezhë · Në stok · 2 500 lekë",
    action: "Kontrollon stokun dhe çmimin",
    registerAction: "Regjistron porosinë",
    outcome: "Porosi te paneli", detail: "1 × Çantë bezhë · 2 500 lekë",
  },
  {
    id: "booking", label: "Rezervim", source: "services", icon: "calendar", channel: "whatsapp",
    question: "A keni orar nesër për një konsultë?",
    reply: "Ora 10:00 është e lirë. Ta rezervoj?",
    confirmation: "Po, ora 10:00 më përshtatet.",
    sourceDetail: "Konsultë · Nesër, 10:00 i lirë",
    action: "Kontrollon oraret e lira",
    registerAction: "Rezervon takimin",
    outcome: "Takim në kalendar", detail: "Konsultë · Nesër, 10:00",
  },
  {
    id: "answer", label: "Informacion", source: "knowledge", icon: "inbox", channel: "instagram",
    question: "Deri në ç’orë jeni hapur sot?",
    reply: "Sot jemi hapur deri në orën 18:00.",
    sourceDetail: "Orari i sotëm · 09:00–18:00",
    action: "Gjen orarin e biznesit",
    outcome: "Përgjigje në bisedë", detail: "Klienti mori orarin e sotëm",
  },
  {
    id: "catalog", label: "Katalog", source: "catalogs", icon: "link", channel: "whatsapp",
    question: "A keni katalog për ndriçim të jashtëm?",
    reply: "Po, po të dërgoj katalogun e ndriçimit të jashtëm.",
    sourceDetail: "Ndriçim i jashtëm · Katalog PDF",
    action: "Gjen katalogun përkatës",
    outcome: "Katalog i dërguar", detail: "Ndriçim i jashtëm · Lidhja në bisedë",
  },
];

const transferDuration = 850;

const steps = {
  typing: { card: "client", duration: 3600, label: "Klienti po shkruan", icon: "edit" },
  send: { card: "client", duration: transferDuration, label: "Klienti dërgon mesazhin", icon: "arrow" },
  analyze: { card: "agent", duration: 2200, label: "Agjenti analizon kërkesën", icon: "spark" },
  lookup: { card: "agent", duration: transferDuration, label: "Agjenti kërkon te të dhënat e biznesit", icon: "search" },
  source: { card: "sources", duration: 2700, label: "Gjendet informacioni përkatës", icon: "knowledge" },
  return: { card: "sources", duration: transferDuration, label: "Informacioni kalon te Agjenti", icon: "arrow" },
  compose: { card: "agent", duration: 2400, label: "Agjenti përgatit përgjigjen", icon: "edit" },
  reply: { card: "agent", duration: transferDuration, label: "Agjenti i dërgon përgjigjen klientit", icon: "arrow" },
  received: { card: "client", duration: 2200, label: "Klienti merr përgjigjen", icon: "inbox" },
  confirm: { card: "client", duration: 2900, label: "Klienti shkruan konfirmimin", icon: "edit" },
  confirmSend: { card: "client", duration: transferDuration, label: "Klienti dërgon konfirmimin", icon: "arrow" },
  register: { card: "agent", duration: 1900, label: "Agjenti merr konfirmimin dhe regjistron kërkesën", icon: "check" },
  result: { card: "result", duration: 2600, label: "Rezultati", icon: "check" },
} as const;

type Step = keyof typeof steps;
const exchange: Step[] = ["typing", "send", "analyze", "lookup", "source", "return", "compose", "reply", "received"];
const withConfirmation: Step[] = [...exchange, "confirm", "confirmSend", "register", "result"];
const withoutConfirmation: Step[] = [...exchange, "result"];
export function LandingHero() {
  const figureRef = useRef<HTMLElement>(null);
  const started = useRef(false);
  const [{ index: selected, stepIndex, run }, setPlayback] = useState<{
    index: number; stepIndex: number | null; run: number;
  }>({ index: 0, stepIndex: null, run: 0 });
  const [typed, setTyped] = useState(0);
  const example = examples[selected];
  const channelName = example.channel === "instagram" ? "Instagram" : "WhatsApp";
  const sequence = example.confirmation ? withConfirmation : withoutConfirmation;
  const step = stepIndex === null ? null : sequence[stepIndex];
  const phase = step === null ? null : steps[step];
  const draft = step === "typing" ? example.question : step === "confirm" ? example.confirmation : undefined;
  const active = (card: string) => phase ? String(phase.card === card) : undefined;

  function play(index: number) {
    started.current = true;
    setTyped(0);
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setPlayback((current) => ({ index, stepIndex: reduceMotion ? null : 0, run: current.run + 1 }));
  }

  function finish() {
    setPlayback((current) => ({ ...current, stepIndex: null }));
  }

  useEffect(() => {
    const figure = figureRef.current;
    if (!figure || !("IntersectionObserver" in window)) return;
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      if (!started.current && !preference.matches) {
        started.current = true;
        setPlayback((current) => ({ ...current, stepIndex: 0 }));
      }
    }, { threshold: .35 });
    observer.observe(figure);
    const stopForReducedMotion = (event: MediaQueryListEvent) => {
      if (event.matches) setPlayback((current) => ({ ...current, stepIndex: null }));
    };
    preference.addEventListener("change", stopForReducedMotion);
    return () => {
      observer.disconnect();
      preference.removeEventListener("change", stopForReducedMotion);
    };
  }, []);

  useEffect(() => {
    if (stepIndex === null || !phase) return;
    const start = performance.now();
    const typing = draft ? window.setInterval(() => {
      const progress = Math.min(1, (performance.now() - start) / (phase.duration * .84));
      setTyped(Math.floor(progress * draft.length));
    }, 45) : undefined;
    const advance = window.setTimeout(() => {
      setTyped(0);
      const next = stepIndex + 1;
      setPlayback((current) => ({ ...current, stepIndex: next < sequence.length ? next : null }));
    }, phase.duration);
    return () => {
      window.clearInterval(typing);
      window.clearTimeout(advance);
    };
  }, [stepIndex, phase, draft, sequence, run]);

  const questionSent = step !== "typing";
  const replyReceived = stepIndex === null || stepIndex >= sequence.indexOf("received");
  const confirmationSent = stepIndex === null || step === "confirmSend" || step === "register" || step === "result";
  const sourceFound = stepIndex === null || stepIndex >= sequence.indexOf("source");
  const showResult = step === "result" || step === null;
  const packet = phase && <i style={{ animationDuration: `${phase.duration}ms` }} />;
  const agentActions: { from: Step; until: Step; label: string; icon: string }[] = [
    { from: "analyze", until: "lookup", label: "Analizon kërkesën", icon: "spark" },
    { from: "lookup", until: "compose", label: example.action, icon: "search" },
    { from: "compose", until: "received", label: "Përgatit dhe dërgon përgjigjen", icon: "inbox" },
  ];
  if (example.registerAction) {
    agentActions.push({ from: "register", until: "result", label: example.registerAction, icon: example.icon });
  }

  return (
    <section className="lp-hero lp-container" aria-labelledby="landing-title">
      <div className="lp-intro">
        <h1 id="landing-title">Informacioni i biznesit tënd, <span>në çdo bisedë me klientët.</span></h1>
        <p>Mbaji të dhënat e biznesit në një vend. Agjenti i përdor për të dhënë përgjigje, për të krijuar porosi dhe për të lënë takime në Instagram dhe WhatsApp.</p>
        <div className="lp-actions">
          <Link className="lp-button" href="/login?mode=signup">Fillo tani <Icon name="arrow" size={17} /></Link>
          <a className="lp-button lp-secondary" href="#si-funksionon">Shiko si funksionon <Icon name="down" size={16} /></a>
        </div>
      </div>

      <figure ref={figureRef} className="lp-flow" id="si-funksionon" aria-labelledby="flow-title">
        <figcaption className="lp-flow-heading">
          <div>
            <h2 id="flow-title">Si funksionon</h2>
            <p>Zgjidh një shembull ilustrues për të parë rrjedhën.</p>
          </div>
          <div className="lp-examples" role="group" aria-label="Shembuj ilustrues">
            {examples.map((item, index) => (
              <button key={item.id} type="button" aria-pressed={index === selected} aria-controls="flow-example" onClick={() => play(index)}>
                <Icon name={item.icon} size={16} />{item.label}
              </button>
            ))}
          </div>
        </figcaption>

        <div className="lp-playback">
          <p role="status"><Icon name={phase?.icon ?? "check"} size={17} />{step === "result" ? example.outcome : phase?.label ?? "Demonstrimi i plotë"}</p>
          <button type="button" className="lp-playback-button" onClick={() => step === null ? play(selected) : finish()}>
            {step === null ? "Riluaje" : "Shiko rezultatin"}
          </button>
        </div>

        <div className="lp-flow-grid" id="flow-example">
          <section className="lp-client" data-focus={active("client")}>
            <header className="lp-card-heading">
              <span className="lp-card-icon lp-channel"><Icon name={example.channel} size={18} /></span>
              <div><h3>Klienti</h3><small>{channelName}</small></div>
            </header>
            <div className="lp-thread">
              <p className="lp-message">
                <span className={!questionSent ? "lp-flow-hidden" : undefined}>{example.question}</span>
                {!questionSent && <span className="lp-draft" aria-hidden="true">{draft?.slice(0, typed)}</span>}
              </p>
              <p className="lp-message lp-reply" data-visible={replyReceived}><strong>Agjenti</strong>{example.reply}</p>
              {example.confirmation && (
                <p className="lp-message" data-visible={confirmationSent || step === "confirm"}>
                  <span className={!confirmationSent ? "lp-flow-hidden" : undefined}>{example.confirmation}</span>
                  {step === "confirm" && <span className="lp-draft" aria-hidden="true">{draft?.slice(0, typed)}</span>}
                </p>
              )}
            </div>
          </section>

          <section className="lp-sources" data-focus={active("sources")}>
            <header className="lp-card-heading">
              <span className="lp-card-icon"><Icon name="businesses" size={18} /></span>
              <div><h3>Biznesi yt</h3><small>Informacioni i ruajtur</small></div>
            </header>
            <ul>
              {sources.map(({ id, label, icon }) => (
                <li
                  key={id}
                  data-active={sourceFound && id === example.source}
                  data-selecting={step === "source" && id === example.source}
                >
                  <Icon name={icon} size={17} /> {label}
                </li>
              ))}
            </ul>
            <div className="lp-source-detail" data-visible={sourceFound} data-selecting={step === "source"}>
              <span>Burimi i përdorur</span>
              <strong>{example.sourceDetail}</strong>
            </div>
          </section>

          <div className="lp-flow-links lp-source-line" aria-hidden="true">
            <div className="lp-flow-link">
              <span>Kërkimi</span>{step === "lookup" && packet}
            </div>
            <div className="lp-flow-link lp-flow-back">
              <span>Burimi</span>{step === "return" && packet}
            </div>
          </div>

          <section className="lp-agent" data-focus={active("agent")}>
            <header className="lp-card-heading">
              <div className="lp-agent-mark" aria-hidden="true">
                <BrandLogo size={29} withWordmark={false} />
              </div>
              <h3>Agjenti</h3>
            </header>
            <ol className="lp-agent-actions" aria-label="Veprimet e Agjentit">
              {agentActions.map(({ from, until, label, icon }) => {
                const completed = stepIndex === null || stepIndex >= sequence.indexOf(until);
                const running = !completed && stepIndex !== null && stepIndex >= sequence.indexOf(from);
                return (
                  <li key={from} data-state={completed ? "complete" : running ? "active" : "pending"} aria-current={running ? "step" : undefined}>
                    <span className="lp-agent-action-icon"><Icon name={icon} size={15} /></span>
                    <span>{label}</span>
                    <span className="lp-agent-action-state">
                      {completed && <Icon name="check" size={15} />}
                      <span className="sr-only">{completed ? "Përfunduar" : running ? "Në proces" : "Në pritje"}</span>
                    </span>
                  </li>
                );
              })}
            </ol>
          </section>

          <div className="lp-flow-links lp-chat-line" aria-hidden="true">
            <div className="lp-flow-link">
              <span>{step === "confirmSend" ? "Konfirmimi" : "Mesazhi"}</span>
              {(step === "send" || step === "confirmSend") && packet}
            </div>
            <div className="lp-flow-link lp-flow-back">
              <span>Përgjigjja</span>{step === "reply" && packet}
            </div>
          </div>

          <section className="lp-result" data-focus={active("result")} data-visible={showResult}>
            <span className="lp-card-icon"><Icon name={example.icon} size={20} /></span>
            <div>
              <h3>{example.outcome}</h3>
              <p>{example.detail}</p>
            </div>
            <Icon name="check" size={18} />
          </section>
        </div>
      </figure>
    </section>
  );
}
