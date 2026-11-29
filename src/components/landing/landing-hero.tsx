"use client";

import Link from "next/link";
import { useState } from "react";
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
    id: "order", label: "Porosi", source: "products", icon: "orders",
    question: "A e keni çantën bezhë? Dua ta porosis.",
    reply: "Po, është në stok dhe kushton 2 500 lekë.",
    outcome: "Porosia regjistrohet", detail: "Pas konfirmimit të klientit",
  },
  {
    id: "booking", label: "Rezervim", source: "services", icon: "calendar",
    question: "A keni orar nesër për një konsultë?",
    reply: "Po, ora 10:00 është e lirë. Ta rezervoj?",
    outcome: "Takim në kalendar", detail: "Pas konfirmimit, kur rezervimet janë aktive",
  },
  {
    id: "answer", label: "Informacion", source: "knowledge", icon: "inbox",
    question: "Deri në ç’orë jeni hapur sot?",
    reply: "Sot jemi hapur deri në orën 18:00.",
    outcome: "Përgjigje në bisedë", detail: "Sipas orarit të biznesit",
  },
  {
    id: "catalog", label: "Katalog", source: "catalogs", icon: "link",
    question: "A keni katalog për ndriçim të jashtëm?",
    reply: "Po, ja lidhja e katalogut për ndriçim të jashtëm.",
    outcome: "Katalog i dërguar", detail: "Lidhja dërgohet në bisedë",
  },
];

export function LandingHero() {
  const [{ index: selected, replay }, setSelection] = useState({ index: 0, replay: 0 });
  const example = examples[selected];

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

      <figure className="lp-flow" id="si-funksionon" aria-labelledby="flow-title">
        <figcaption className="lp-flow-heading">
          <div>
            <h2 id="flow-title">Si funksionon</h2>
            <p>Zgjidh një shembull ilustrues për të parë rrjedhën.</p>
          </div>
          <div className="lp-examples" role="group" aria-label="Shembuj ilustrues">
            {examples.map((item, index) => (
              <button key={item.id} type="button" aria-pressed={index === selected} aria-controls="flow-example" onClick={() => setSelection((current) => ({ index, replay: current.replay + 1 }))}>
                {item.label}
              </button>
            ))}
          </div>
        </figcaption>

        <div className="lp-flow-grid" id="flow-example" aria-live="polite" aria-atomic="true">
          <div className="lp-sources">
            <h3>Biznesi yt</h3>
            <ul>
              {sources.map(({ id, label, icon }) => (
                <li key={id} data-active={id === example.source}>
                  <Icon name={icon} size={18} /> {label}
                </li>
              ))}
            </ul>
          </div>
          <div className="lp-flow-line lp-source-line" aria-hidden="true">
            <span key={replay} />
          </div>
          <div className="lp-agent">
            <span aria-hidden="true"><BrandLogo size={42} withWordmark={false} /></span>
            <h3>Agjenti</h3>
            <p>Përdor informacionin e biznesit dhe menaxhon bisedën.</p>
          </div>
          <div className="lp-flow-line lp-chat-line" aria-hidden="true">
            <span key={`${replay}-incoming`} />
            <span key={`${replay}-outgoing`} />
          </div>
          <div className="lp-client">
            <div className="lp-client-heading">
              <h3>Klienti</h3>
              <span className="lp-channels"><Icon name="instagram" size={16} /><Icon name="whatsapp" size={16} /><span className="lp-sr-only">Instagram dhe WhatsApp</span></span>
            </div>
            <p className="lp-message">{example.question}</p>
            <p className="lp-message lp-reply"><strong>Agjenti</strong>{example.reply}</p>
          </div>
          <div className="lp-flow-line lp-result-line" aria-hidden="true">
            <span key={replay} />
          </div>
          <div className="lp-result">
            <Icon name={example.icon} size={20} />
            <div><strong>{example.outcome}</strong><small>{example.detail}</small></div>
          </div>
        </div>
      </figure>
    </section>
  );
}
