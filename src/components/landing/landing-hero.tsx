"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { BrandLogo } from "@/components/brand/logo";
import { Icon } from "@/components/dashboard/icon";

// Illustrative scenarios only. They never send messages or create records.
// Businesses, products and prices are demo data written for the landing page.
const examples = [
  {
    id: "filiz", label: "Porosi", source: "Produktet", icon: "cart", channel: "instagram",
    tagline: "Porosi në Instagram",
    business: { name: "Filiz Studio", image: "/landing/filiz-studio.svg", description: "Veshje femrash · Dërgesa në gjithë Shqipërinë" },
    participant: { name: "Ana P.", initials: "AP" },
    sharedPost: "Fustan midi i zi",
    sharedPostImage: "/landing/fustan-midi.svg",
    question: "Pershendetje, sa kushton ky? A e keni ne masen M?",
    reply: <>Përshëndetje! Fustani midi i zi kushton <b>3 200 lekë</b> dhe masën M e kemi në stok. Dërgesa në Tiranë është falas, në qytetet e tjera 300 lekë. Ta porosis?</>,
    confirmation: "Po, e dua. Dergesa ne Durres",
    contact: {
      action: "Mbledh të dhënat e dërgesës",
      request: "Shumë mirë! Më shkruani emrin e plotë, numrin e telefonit dhe adresën në Durrës. Pagesa bëhet në dorëzim.",
      customer: {
        phone: "06X XXX XXXX",
        address: "Lagjja 13, Rruga Egnatia, Durrës",
      },
    },
    otherEntries: ["Fustan midi i zi · Masa S · Mbaruar", "Fustan midi i zi · Masa L · 2 copë"],
    sourceDetail: "Fustan midi i zi · Masa M · 3 200 lekë",
    action: "Kontrollon masën dhe çmimin",
    registerAction: "Regjistron porosinë", registerStatus: "Agjenti krijon porosinë",
    outcome: "Porosia u regjistrua", detail: "1 × Fustan midi i zi, M · 3 500 lekë me dërgesë",
    notification: { title: "Porosi e re", body: "Ana P. · Fustan midi i zi, M · Durrës" },
    item: { name: "Fustan midi i zi", specs: "Masa M · 3 200 + 300 lekë dërgesë · Pagesë në dorëzim" },
  },
  {
    id: "watch", label: "Porosi", source: "Produktet", icon: "cart", channel: "whatsapp",
    tagline: "Porosi në WhatsApp",
    business: { name: "WatchMaster", image: "/landing/watchmaster.svg", description: "Orë origjinale me garanci · Servis ore" },
    participant: { name: "Klevis D.", initials: "KD" },
    question: "Ckemi, Casio Edifice EFR-526 e keni gjendje? Sa garanci ka?",
    reply: <>Përshëndetje! Casio Edifice EFR-526L me rrip lëkure e kemi gjendje, kushton <b>14 500 lekë</b>. Është origjinale, me garanci 2-vjeçare dhe vjen në kutinë e markës. Ta rezervoj një?</>,
    confirmation: "Po, e marr. Mund ta sillni ne shtepi?",
    contact: {
      action: "Mbledh të dhënat e dërgesës",
      request: "Po, e dërgojmë brenda 24 orëve. Më shkruani emrin, numrin e telefonit dhe adresën.",
      customer: {
        phone: "06X XXX XXXX",
        address: "Rruga e Kavajës, Pallati 120, Tiranë",
      },
    },
    otherEntries: ["Casio Edifice EFR-526D · Rrip metali · 15 900 lekë", "Seiko 5 Sports SRPD55 · 29 000 lekë"],
    sourceDetail: "Casio Edifice EFR-526L · Gjendje 3 copë · 14 500 lekë",
    action: "Kontrollon modelin, gjendjen dhe garancinë",
    registerAction: "Regjistron porosinë", registerStatus: "Agjenti krijon porosinë",
    outcome: "Porosia u regjistrua", detail: "1 × Casio Edifice EFR-526L · 14 500 lekë",
    notification: { title: "Porosi e re", body: "Klevis D. · Casio Edifice EFR-526L · 14 500 lekë" },
    item: { name: "Casio Edifice EFR-526L", specs: "Rrip lëkure · Garanci 2 vjet · 14 500 lekë" },
  },
  {
    id: "firewood", label: "Porosi", source: "Produktet", icon: "cart", channel: "whatsapp",
    tagline: "Porosi në WhatsApp",
    business: { name: "Lëndë Drusore Destani", image: "/landing/lende-drusore-destani.svg", description: "Lëndë drusore dhe dru zjarri · Transport në Tiranë dhe Durrës" },
    participant: { name: "Gentian B.", initials: "GB" },
    question: "Sa e keni kuintalin e ahut? Me duhen 5 kuintal ne Kamez",
    reply: <>Përshëndetje! Dru ahu i thatë, i prerë 33 cm, kushton <b>1 300 lekë kuintali</b>. Për 5 kuintal bëhen <b>6 500 lekë</b> dhe transporti në Kamëz është falas. Ta regjistroj porosinë?</>,
    confirmation: "Po. Kur mund ti sillni?",
    contact: {
      action: "Mbledh adresën dhe orarin e dorëzimit",
      request: "I sjellim nesër mes orës 9 dhe 13. Më shkruani emrin, numrin e telefonit dhe adresën e saktë.",
      customer: {
        phone: "06X XXX XXXX",
        address: "Rruga Adem Jashari, Kamëz",
      },
    },
    otherEntries: ["Dru lisi · 1 500 lekë/kuintal", "Dru shkoze · 1 200 lekë/kuintal"],
    sourceDetail: "Dru ahu i thatë · 33 cm · 1 300 lekë/kuintal",
    action: "Kontrollon çmimin dhe transportin",
    registerAction: "Regjistron porosinë", registerStatus: "Agjenti krijon porosinë",
    outcome: "Porosia u regjistrua", detail: "5 kuintal dru ahu · 6 500 lekë · Nesër 9–13",
    notification: { title: "Porosi e re", body: "Gentian B. · 5 kuintal dru ahu · Kamëz" },
    item: { name: "Dru ahu i thatë", specs: "5 kuintal · 6 500 lekë · Dorëzim nesër 9–13" },
  },
  {
    id: "puzzle", label: "Porosi", source: "Produktet", icon: "cart", channel: "instagram",
    tagline: "Porosi në Instagram",
    business: { name: "Zana Store", image: "/landing/zana-store.png", description: "Dhurata unike për fëmijë · Puzzle me foto" },
    participant: { name: "Besa D.", initials: "BD" },
    question: "Pershendetje! A beni puzzle me foton e vajzes time? Eshte per ditelindje",
    reply: <>Përshëndetje! Po, e bëjmë me foton tuaj. Puzzle 500 copësh, 40×50 cm, kushton <b>1 800 lekë</b> dhe vjen në kuti dhuratë. Përgatitet për 3 ditë pune. Ta porosis?</>,
    confirmation: "Po, te lutem. Ditelindja eshte te shtunen",
    contact: {
      action: "Mbledh foton dhe të dhënat e dërgesës",
      request: "Arrin para së shtunës. Më dërgoni foton, emrin, numrin e telefonit dhe adresën e dërgesës.",
      customer: {
        phone: "06X XXX XXXX",
        address: "Rruga Myslym Shyri, nr. 8, Tiranë",
      },
      closing: "Fotoja eshte bashkengjitur.",
    },
    otherEntries: ["Puzzle me foto · 120 copë · 1 200 lekë", "Puzzle me foto · 1000 copë · 2 600 lekë"],
    sourceDetail: "Puzzle me foto · 500 copë · 1 800 lekë",
    action: "Kontrollon produktin dhe kohën e përgatitjes",
    registerAction: "Regjistron porosinë", registerStatus: "Agjenti krijon porosinë",
    outcome: "Porosia u regjistrua", detail: "1 × Puzzle me foto, 500 copë · 1 800 lekë",
    notification: { title: "Porosi e re", body: "Besa D. · Puzzle me foto · 1 800 lekë" },
    item: { name: "Puzzle në Foto", specs: "500 copëza · 40×50 cm · Kuti dhuratë · 1 800 lekë" },
  },
  {
    id: "order", label: "Porosi", source: "Produktet", icon: "cart", channel: "instagram",
    tagline: "Porosi në Instagram",
    business: { name: "Atelier Ema", image: "/landing/atelier-ema.svg", description: "Çanta lëkure të punuara me dorë" },
    participant: { name: "Era H.", initials: "EH" },
    sharedPost: "Çantë bezhë",
    sharedPostImage: "/landing/canta-bezhe.svg",
    question: "Pershendetje! Kjo canta eshte ende? Cfare permasash ka?",
    reply: <>Përshëndetje! Po, çanta bezhë është në stok. Është lëkurë natyrale, 28×22 cm, me rrip të heqshëm dhe kushton <b>2 500 lekë</b>. Ta porosis?</>,
    confirmation: "Po, faleminderit!",
    contact: {
      action: "Mbledh të dhënat e dërgesës",
      request: "Ju lutem më lini emrin, numrin e telefonit dhe adresën e dërgesës.",
      customer: {
        phone: "06X XXX XXXX",
        address: "Rruga e Dibrës, nr. 12, Tiranë",
      },
    },
    otherEntries: ["Çantë e zezë · 2 800 lekë", "Portofol lëkure · 1 400 lekë"],
    sourceDetail: "Çantë bezhë · 28×22 cm · Në stok · 2 500 lekë",
    action: "Kontrollon stokun dhe çmimin",
    registerAction: "Regjistron porosinë", registerStatus: "Agjenti krijon porosinë",
    outcome: "Porosia u regjistrua", detail: "1 × Çantë bezhë · 2 500 lekë",
    notification: { title: "Porosi e re", body: "Era H. · 1 × Çantë bezhë · 2 500 lekë" },
    item: { name: "Çantë bezhë", specs: "Lëkurë natyrale · 28×22 cm · 2 500 lekë" },
  },
  {
    id: "booking", label: "Rezervim", source: "Oraret e lira", icon: "calendar", channel: "whatsapp",
    tagline: "Rezervim në WhatsApp",
    business: { name: "Studio Vita", image: "/landing/studio-vita.svg", description: "Fizioterapi dhe masazh terapeutik" },
    participant: { name: "Ardi M.", initials: "AM" },
    question: "Pershendetje, a keni termin neser pasdite per masazh per qafen?",
    reply: <>Përshëndetje! Për dhimbje qafe rekomandojmë masazhin terapeutik 50 min, <b>2 500 lekë</b>. Nesër kemi të lira orët 16:30 dhe 18:00. Cila ju përshtatet?</>,
    confirmation: "16:30 me pershtatet",
    contact: {
      action: "Mbledh emrin dhe telefonin",
      request: "E mbaj 16:30 për ju. Më shkruani emrin dhe numrin e telefonit për ta konfirmuar.",
      customer: {
        phone: "06X XXX XXXX",
      },
      closing: "Faleminderit!",
    },
    services: ["Fizioterapi · 45 min · 3 000 lekë", "Konsultë · 30 min · 1 500 lekë", "Masazh terapeutik · 50 min · 2 500 lekë"],
    otherEntries: ["Nesër 14:00 · Zënë", "Nesër 15:00 · Zënë"],
    sourceDetail: "Nesër 16:30 dhe 18:00 · Të lira",
    action: "Kontrollon oraret e lira",
    registerAction: "Rezervon takimin", registerStatus: "Agjenti rezervon takimin",
    outcome: "Takimi u rezervua", detail: "Masazh terapeutik · Nesër, 16:30",
    notification: { title: "Rezervim i ri", body: "Ardi M. · Masazh terapeutik · Nesër, 16:30" },
    item: { name: "Masazh terapeutik", specs: "50 min · Nesër, 16:30 · 2 500 lekë" },
  },
  {
    id: "answer", label: "Informacion", source: "Orari i biznesit", icon: "inbox", channel: "instagram",
    tagline: "Orari në Instagram",
    business: { name: "Kafe Lumi", image: "/landing/kafe-lumi.svg", description: "Kafene dhe ëmbëlsira · Blloku, Tiranë" },
    participant: { name: "Lina K.", initials: "LK" },
    question: "Deri ne sa jeni hapur sot? Ka vend ne tarrace?",
    reply: "Sot jemi hapur deri në 23:00 dhe kuzhina punon deri në 22:00. Tarraca është e hapur, por rezervime nuk marrim: vendet zihen sipas radhës.",
    otherEntries: ["E hënë–e premte · 07:30–23:00", "E diel · 09:00–21:00"],
    sourceDetail: "Sot · 07:30–23:00 · Kuzhina deri 22:00",
    action: "Gjen orarin dhe rregullat e tarracës",
    outcome: "Klienti mori përgjigjen", detail: "Orari i sotëm dhe tarraca · Instagram",
  },
  {
    id: "catalog", label: "Katalog", source: "Katalogët", icon: "link", channel: "whatsapp",
    tagline: "Katalog në WhatsApp",
    business: { name: "Drita Lux", image: "/landing/drita-lux.svg", description: "Ndriçim për shtëpi, oborr dhe biznese" },
    participant: { name: "Dren L.", initials: "DL" },
    question: "Kam nevoje per drita per oborrin. Keni ndonje katalog me cmime?",
    reply: (
      <>
        Përshëndetje! Po, ja katalogu i ndriçimit të jashtëm me çmimet e përditësuara:
        <span className="lp-link-card">
          <Icon name="file" size={18} />
          <span><strong>Ndriçim i jashtëm 2026</strong><small>Katalog PDF · 32 faqe</small><em>agjenti.app/drita-lux/katalog</em></span>
        </span>
      </>
    ),
    otherEntries: ["Ndriçim për kuzhinë · PDF", "Ndriçim për sallon · PDF"],
    sourceDetail: "Ndriçim i jashtëm 2026 · Katalog PDF",
    action: "Gjen katalogun përkatës",
    outcome: "Katalogu u dërgua", detail: "Ndriçim i jashtëm 2026 · Lidhja u dërgua në WhatsApp",
  },
];

const transferDuration = 850;
const inboxArrivalDuration = 1100;

const steps = {
  waiting: { card: "client", duration: 700, label: "Në pritje të mesazhit të klientit", icon: "inbox" },
  typingMessage: { card: "client", duration: 1500, label: "Klienti po shkruan", icon: "edit" },
  typingConfirmation: { card: "client", duration: 1300, label: "Klienti po shkruan", icon: "edit" },
  typingDetails: { card: "client", duration: 1600, label: "Klienti po shkruan", icon: "edit" },
  inboxMessage: { card: "client", duration: inboxArrivalDuration, label: "Mesazhi mbërrin në Inbox", icon: "inbox" },
  forwardMessage: { card: "client", duration: transferDuration, label: "Mesazhi kalon nga Inbox-i te Agjenti", icon: "arrow" },
  analyze: { card: "agent", duration: 2200, label: "Agjenti analizon kërkesën", icon: "spark" },
  services: { card: "agent", duration: 1800, label: "Kontrollon shërbimet", icon: "search" },
  lookup: { card: "agent", duration: 1800, label: "Agjenti kërkon te të dhënat e biznesit", icon: "search" },
  source: { card: "agent", duration: 1100, label: "Gjendet informacioni përkatës", icon: "knowledge" },
  compose: { card: "agent", duration: 2400, label: "Agjenti përgatit përgjigjen", icon: "edit" },
  reply: { card: "agent", duration: 1500, label: "Agjenti dërgon përgjigjen automatikisht", icon: "arrow" },
  received: { card: "client", duration: 2200, label: "Klienti merr përgjigjen", icon: "inbox" },
  inboxConfirmation: { card: "client", duration: inboxArrivalDuration, label: "Konfirmimi mbërrin në Inbox", icon: "inbox" },
  forwardConfirmation: { card: "client", duration: transferDuration, label: "Konfirmimi kalon te Agjenti", icon: "arrow" },
  prepareDetails: { card: "agent", duration: 2400, label: "Agjenti përgatit kërkesën për të dhënat", icon: "edit" },
  requestDetails: { card: "agent", duration: 1500, label: "Agjenti dërgon kërkesën për të dhënat", icon: "inbox" },
  requestReceived: { card: "client", duration: 1100, label: "Klienti merr kërkesën", icon: "inbox" },
  inboxDetails: { card: "client", duration: inboxArrivalDuration, label: "Të dhënat mbërrijnë në Inbox", icon: "inbox" },
  forwardDetails: { card: "client", duration: transferDuration, label: "Të dhënat kalojnë te Agjenti", icon: "arrow" },
  register: { card: "agent", duration: 1900, label: "Agjenti merr konfirmimin dhe regjistron kërkesën", icon: "check" },
  result: { card: "result", duration: 2600, label: "Rezultati", icon: "check" },
} as const;

type Step = keyof typeof steps;
const exchange: Step[] = ["waiting", "typingMessage", "inboxMessage", "forwardMessage", "analyze", "lookup", "source", "compose", "reply", "received"];
const withCustomerDetails: Step[] = [
  ...exchange, "typingConfirmation", "inboxConfirmation", "forwardConfirmation", "prepareDetails", "requestDetails",
  "requestReceived", "typingDetails", "inboxDetails", "forwardDetails", "register", "result",
];
const bookingSequence = withCustomerDetails.flatMap((step): Step[] => step === "lookup" ? ["services", step] : [step]);
const withoutConfirmation: Step[] = [...exchange, "result"];
const customerTyping: Step[] = ["typingMessage", "typingConfirmation", "typingDetails"];
// Business-side typing starts as soon as the message is handed to the Agent,
// so the reply feels immediate.
const agentTyping: Step[] = [
  "forwardMessage", "analyze", "services", "lookup", "source", "compose", "reply",
  "forwardConfirmation", "prepareDetails", "requestDetails",
];
// On phones the cards sit on a ring that the visitor can turn.
const stageCards: string[] = ["client", "agent"];
export function LandingHero() {
  const chatRef = useRef<HTMLElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const examplesRef = useRef<HTMLDivElement>(null);
  const started = useRef(false);
  // Card the visitor turned to the front by swiping or tapping; cleared on replay.
  const [manualFront, setManualFront] = useState<string | null>(null);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const lastWheel = useRef(0);
  const [{ index: selected, stepIndex, run, paused }, setPlayback] = useState<{
    index: number; stepIndex: number | null; run: number; paused: boolean;
  }>({ index: 0, stepIndex: 0, run: 0, paused: true });
  const example = examples[selected];
  const isWhatsApp = example.channel === "whatsapp";
  const channelName = isWhatsApp ? "WhatsApp" : "Instagram";
  const sequence = example.services ? bookingSequence : example.contact ? withCustomerDetails : withoutConfirmation;
  const step = stepIndex === null ? null : sequence[stepIndex];
  const phase = step === null ? null : steps[step];
  const customer: { phone: string; address?: string } | undefined = example.contact?.customer;
  const closing: string | undefined = example.contact && "closing" in example.contact ? example.contact.closing : undefined;
  const customerResponse = customer
    ? `${example.participant.name}, ${customer.phone}.${customer.address ? ` ${customer.address}.` : ""}${closing ? ` ${closing}` : ""}`
    : undefined;
  const active = (card: string) => phase ? String(phase.card === card) : undefined;
  // The card doing the work comes to the front of the ring unless the visitor
  // turned it. The outcome shows on the phone when it notifies, else on the Agent card.
  // While an Agent message is on its way, the ring already shows the phone, so the
  // typing bubble is seen before the message lands.
  const workingCard = step === "result" ? ("notification" in example && example.notification ? "client" : "agent")
    : step === "reply" || step === "requestDetails" ? "client"
    : phase && stageCards.includes(phase.card) ? phase.card : "client";
  const stageFront = manualFront ?? workingCard;
  const stage = (card: string) => card === stageFront ? "front"
    : stageCards.indexOf(card) > stageCards.indexOf(stageFront) ? "right" : "left";
  const rotate = (direction: 1 | -1) => setManualFront(
    stageCards[(stageCards.indexOf(stageFront) + direction + stageCards.length) % stageCards.length],
  );
  const bringToFront = (card: string) => { if (stage(card) !== "front") setManualFront(card); };

  function play(index: number) {
    started.current = true;
    setManualFront(null);
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setPlayback((current) => ({ index, stepIndex: reduceMotion ? null : 0, run: current.run + 1, paused: false }));
  }

  // Keep the chosen business visible in the scrolling row without moving the page.
  useEffect(() => {
    const row = examplesRef.current;
    const card = row?.children[selected] as HTMLElement | undefined;
    if (!row || !card) return;
    const start = card.offsetLeft - row.offsetLeft;
    const end = start + card.offsetWidth;
    if (start >= row.scrollLeft && end <= row.scrollLeft + row.clientWidth) return;
    row.scrollTo({ left: start - 16, behavior: "smooth" });
  }, [selected]);

  useEffect(() => {
    const chat = chatRef.current;
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!chat || !("IntersectionObserver" in window) || preference.matches) {
      started.current = true;
      setPlayback((current) => ({ ...current, stepIndex: null, paused: false }));
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      if (!started.current) {
        started.current = true;
        setPlayback((current) => ({ ...current, paused: false }));
      }
    }, { threshold: .6 });
    observer.observe(chat);
    const stopForReducedMotion = (event: MediaQueryListEvent) => {
      if (event.matches) setPlayback((current) => ({ ...current, stepIndex: null, paused: false }));
    };
    preference.addEventListener("change", stopForReducedMotion);
    return () => {
      observer.disconnect();
      preference.removeEventListener("change", stopForReducedMotion);
    };
  }, []);

  useEffect(() => {
    if (paused || stepIndex === null || !phase) return;
    const advance = window.setTimeout(() => {
      const next = stepIndex + 1;
      setPlayback((current) => ({ ...current, stepIndex: next < sequence.length ? next : null }));
    }, phase.duration);
    return () => window.clearTimeout(advance);
  }, [paused, stepIndex, phase, sequence, run]);

  useEffect(() => {
    const thread = threadRef.current;
    if (thread && (step === "received" || step === "inboxConfirmation" || step === "requestReceived" || step === "inboxDetails")) {
      thread.scrollTop = thread.scrollHeight;
    }
  }, [step]);

  function reached(target: Step) {
    const position = sequence.indexOf(target);
    return position !== -1 && (stepIndex === null || stepIndex >= position);
  }

  const status = step === "result" ? example.outcome : step === "register" && example.registerStatus
    ? example.registerStatus
    : phase?.label ?? "Demonstrimi i plotë";
  const packet = phase && <i style={{ animationDuration: `${phase.duration}ms` }} />;
  const agentActions: { from: Step; until: Step; label: string; icon: string }[] = [
    { from: "analyze", until: example.services ? "services" : "lookup", label: "Analizon kërkesën", icon: "spark" },
    { from: "lookup", until: "compose", label: example.action, icon: "search" },
    { from: "compose", until: "received", label: "Përgatit dhe dërgon përgjigjen", icon: "inbox" },
  ];
  if (example.services) {
    agentActions.splice(1, 0, { from: "services", until: "lookup", label: "Kontrollon shërbimet", icon: "briefcase" });
  }
  if (example.contact) {
    agentActions.push({ from: "prepareDetails", until: "register", label: "Mbledh të dhënat e klientit", icon: "file" });
  }
  if (example.registerAction) {
    agentActions.push({ from: "register", until: "result", label: example.registerAction, icon: example.icon });
  }

  return (
    <section className="lp-hero lp-container" aria-labelledby="landing-title">
      <div className="lp-intro">
        <h1 id="landing-title">Agjenti u përgjigjet klientëve <span>në Instagram dhe WhatsApp.</span></h1>
        <p>Asistent AI që përdor produktet, shërbimet dhe informacionin e biznesit tënd për t’iu përgjigjur klientëve, për të regjistruar porosi dhe për të rezervuar takime. Ti i sheh të gjitha në panel dhe mund të ndërhysh kur të duash.</p>
        <div className="lp-actions">
          <Link className="lp-button" href="/login?mode=signup">Fillo tani <Icon name="arrow" size={17} /></Link>
          <a className="lp-button lp-secondary" href="#si-funksionon">Shiko si funksionon <Icon name="down" size={16} /></a>
        </div>
      </div>

      <figure className="lp-flow" id="si-funksionon" aria-labelledby="flow-title">
        <figcaption className="lp-flow-heading">
          <div>
            <h2 id="flow-title">Si funksionon</h2>
            <p>Zgjidh një shembull ilustrues për të parë rrjedhën.</p>
          </div>
          <div ref={examplesRef} className="lp-examples" role="group" aria-label="Shembuj ilustrues">
            {examples.map((item, index) => (
              <button key={item.id} type="button" aria-pressed={index === selected} aria-controls="flow-example" onClick={() => play(index)}>
                <Image className="lp-business-photo" src={item.business.image} alt="" width={38} height={38} />
                <span className="lp-example-text">
                  <strong>{item.business.name}</strong>
                  <small>{item.tagline}</small>
                </span>
                <span className="lp-example-play" aria-hidden="true"><Icon name="play" size={14} /></span>
              </button>
            ))}
          </div>
        </figcaption>

        <div className="lp-flow-grid" id="flow-example">
          <div
            className="lp-stage"
            onTouchStart={(event) => {
              const touch = event.touches[0];
              touchStart.current = { x: touch.clientX, y: touch.clientY };
            }}
            onTouchEnd={(event) => {
              const start = touchStart.current;
              const touch = event.changedTouches[0];
              touchStart.current = null;
              if (!start) return;
              const dx = touch.clientX - start.x;
              // A horizontal swipe turns the ring: left brings the next card forward.
              if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(touch.clientY - start.y)) rotate(dx < 0 ? 1 : -1);
            }}
            onWheel={(event) => {
              if (Math.abs(event.deltaX) < 20 || Math.abs(event.deltaX) < Math.abs(event.deltaY)) return;
              if (event.timeStamp - lastWheel.current < 600) return;
              lastWheel.current = event.timeStamp;
              rotate(event.deltaX > 0 ? 1 : -1);
            }}
          >
          <section ref={chatRef} className="lp-client" data-channel={example.channel} data-focus={active("client")} data-stage={stage("client")} data-notified={"notification" in example && reached("result")} onClick={() => bringToFront("client")}>
            <div className="lp-phone-status" aria-hidden="true">
              <span>9:41</span>
              <span className="lp-phone-island" />
              <span className="lp-phone-battery" />
            </div>
            {"notification" in example && example.notification && (
              <div
                className="lp-phone-notification"
                data-visible={reached("result")}
                data-arriving={step === "result"}
              >
                <span className="lp-phone-notification-icon" aria-hidden="true"><BrandLogo size={20} withWordmark={false} /></span>
                <div>
                  <p className="lp-phone-notification-app"><strong>Agjenti</strong><small>tani</small></p>
                  <b>{example.notification.title}</b>
                  <span>{example.notification.body}</span>
                </div>
                {/* The notification then opens up to show the full registered record. */}
                <div className="lp-phone-notification-details">
                  <p className="lp-phone-notification-outcome">
                    <Icon name={example.icon} size={15} />
                    <span><strong>{example.item?.name}</strong>{example.item?.specs}</span>
                    <Icon name="check" size={15} />
                  </p>
                  {customer && (
                    <dl>
                      <div><dt>Klienti</dt><dd>{example.participant.name}</dd></div>
                      <div><dt>Telefoni</dt><dd>{customer.phone}</dd></div>
                      {customer.address && <div className="lp-wide"><dt>Adresa e dërgesës</dt><dd>{customer.address}</dd></div>}
                    </dl>
                  )}
                </div>
              </div>
            )}
            <header className="lp-card-heading lp-client-heading">
              <span className="lp-card-icon lp-client-avatar" aria-hidden="true">{example.participant.initials}</span>
              <div><h3>{example.participant.name}</h3><small>{channelName} · Pamja e biznesit</small></div>
              <span className="lp-card-icon lp-channel"><Icon name={example.channel} size={18} /></span>
            </header>
            <div className="lp-chat-body">
              <div className="lp-thread" ref={threadRef} key={run}>
                {example.sharedPost && (
                  <div className="lp-shared-post" data-visible={reached("inboxMessage")} data-arriving={step === "inboxMessage"}>
                    {example.sharedPostImage
                      ? <Image src={example.sharedPostImage} alt="" width={44} height={44} />
                      : <Icon name="image" size={18} />}
                    <div><small>Postim i shpërndarë</small><strong>{example.sharedPost}</strong></div>
                  </div>
                )}
                <p className="lp-message" data-visible={reached("inboxMessage")} data-arriving={step === "inboxMessage"}>{example.question}</p>
                <p className="lp-message lp-reply" data-visible={reached("received")} data-sending={step === "received"}>{example.reply}</p>
                {example.confirmation && (
                  <p className="lp-message" data-visible={reached("inboxConfirmation")} data-arriving={step === "inboxConfirmation"}>{example.confirmation}</p>
                )}
                {example.contact && (
                  <>
                    <p className="lp-message lp-reply" data-visible={reached("requestReceived")} data-sending={step === "requestReceived"}>
                      {example.contact.request}
                    </p>
                    <p className="lp-message" data-visible={reached("inboxDetails")} data-arriving={step === "inboxDetails"}>{customerResponse}</p>
                  </>
                )}
                {step !== null && customerTyping.includes(step) && (
                  <div key="customer-typing" className="lp-message lp-typing" data-arriving="true" aria-hidden="true">
                    <span /><span /><span />
                  </div>
                )}
                {step !== null && agentTyping.includes(step) && (
                  <div key="agent-typing" className="lp-message lp-reply lp-typing" data-sending="true" aria-hidden="true">
                    <span /><span /><span />
                  </div>
                )}
              </div>
              <div className="lp-composer" aria-hidden="true">
                <span className="lp-composer-tool">
                  <Icon name={isWhatsApp ? "plus" : "image"} size={17} />
                </span>
                <div className="lp-composer-field">
                  <span>Shkruaj një mesazh…</span>
                  {isWhatsApp && <Icon name="paperclip" size={15} />}
                </div>
                <span className="lp-composer-action">
                  <Icon name="microphone" size={17} />
                </span>
              </div>
            </div>
          </section>

          <section className="lp-agent" data-focus={active("agent")} data-stage={stage("agent")} aria-labelledby="demo-business-name" onClick={() => bringToFront("agent")}>
            <header className="lp-card-heading lp-business-heading">
              <span className="lp-business-marks" role="img" aria-label={`Agjenti bashkëpunon me ${example.business.name}`}>
                <Icon name="link" size={18} />
                <span className="lp-agent-mark"><BrandLogo size={44} withWordmark={false} /></span>
                <Image className="lp-business-photo" src={example.business.image} alt="" width={44} height={44} />
              </span>
              <div>
                <h3 id="demo-business-name">{example.business.name}</h3>
                <small>{example.business.description}</small>
              </div>
            </header>
            <ol className="lp-agent-actions" aria-label="Veprimet e Agjentit">
              {agentActions.map(({ from, until, label, icon }) => {
                const completed = reached(until);
                const running = !completed && reached(from);
                const entries = from === "services" ? example.services
                  : from === "lookup" ? [...example.otherEntries, example.sourceDetail] : undefined;
                const scanning = step === from;
                const expanded = scanning || (from === "lookup" && step === "source");
                const match = entries?.at(-1);
                return (
                  <li key={from} data-state={completed ? "complete" : running ? "active" : "pending"} aria-current={running ? "step" : undefined}>
                    <span className="lp-agent-action-icon"><Icon name={icon} size={15} /></span>
                    <span>{label}</span>
                    <span className="lp-agent-action-state">
                      {completed && <Icon name="check" size={15} />}
                      <span className="sr-only">{completed ? "Përfunduar" : running ? "Në proces" : "Në pritje"}</span>
                    </span>
                    {entries && match && reached(from) && (
                      <ul className="lp-lookup-list" aria-label={from === "services" ? "Shërbimet" : example.source}>
                        {(expanded ? entries : [match]).map((entry, index) => (
                          <li key={entry} data-match={!scanning && entry === match} data-scanning={scanning}
                            style={scanning ? { animationDelay: `${index * 540}ms` } : undefined}>
                            {entry}{!scanning && entry === match && <Icon name="check" size={14} />}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ol>
            {reached("result") && (
              <div className="lp-action-result" data-arriving={!example.notification && step === "result"}>
                <span className="lp-action-result-check" aria-hidden="true"><Icon name="check" size={17} /></span>
                <div>
                  <strong>{example.outcome}</strong>
                  <p>{example.detail}</p>
                </div>
              </div>
            )}
          </section>
          </div>

          <div className="lp-flow-links lp-chat-line" aria-hidden="true">
            <div className="lp-flow-link">
              <span>{step === "forwardConfirmation" ? "Konfirmimi" : step === "forwardDetails" ? "Të dhënat" : "Mesazhi"}</span>
              {(step === "forwardMessage" || step === "forwardConfirmation" || step === "forwardDetails") && packet}
            </div>
            <div className="lp-flow-link lp-flow-back">
              <span>{step === "requestDetails" ? "Kërkesa" : "Përgjigjja"}</span>
              {(step === "reply" || step === "requestDetails") && packet}
            </div>
          </div>

        </div>
        {/* Offered once the demo has finished, centred under the cards. */}
        <div className="lp-playback" data-visible={step === null}>
          <button type="button" className="lp-playback-button" onClick={() => play(selected)} tabIndex={step === null ? undefined : -1}>
            <Icon name="refresh" size={16} />Riluaje
          </button>
          <p role="status" className="sr-only">{status}</p>
        </div>
      </figure>
    </section>
  );
}
