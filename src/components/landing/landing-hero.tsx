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
    id: "order", label: "Porosi", source: "products", icon: "orders", channel: "instagram",
    question: "A e keni çantën bezhë?",
    reply: "Po, është në stok dhe kushton 2 500 lekë. Ta porosis?",
    confirmation: "Po, e konfirmoj porosinë.",
    sourceDetail: "Çantë bezhë · Në stok · 2 500 lekë",
    action: "Kontrollon stokun dhe çmimin",
    outcome: "Porosi te paneli", detail: "1 × Çantë bezhë · 2 500 lekë",
  },
  {
    id: "booking", label: "Rezervim", source: "services", icon: "calendar", channel: "whatsapp",
    question: "A keni orar nesër për një konsultë?",
    reply: "Ora 10:00 është e lirë. Ta rezervoj?",
    confirmation: "Po, ora 10:00 më përshtatet.",
    sourceDetail: "Konsultë · Nesër, 10:00 i lirë",
    action: "Kontrollon oraret e lira",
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

export function LandingHero() {
  const [{ index: selected, replay }, setSelection] = useState({ index: 0, replay: 0 });
  const example = examples[selected];
  const channelName = example.channel === "instagram" ? "Instagram" : "WhatsApp";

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
                <Icon name={item.icon} size={16} />{item.label}
              </button>
            ))}
          </div>
        </figcaption>

        <div className="lp-flow-grid" id="flow-example" aria-live="polite" aria-atomic="true">
          <section className="lp-client">
            <header className="lp-card-heading">
              <span className="lp-card-icon lp-channel"><Icon name={example.channel} size={18} /></span>
              <div><h3>Klienti</h3><small>{channelName}</small></div>
            </header>
            <div className="lp-thread">
              <p className="lp-message">{example.question}</p>
              <p className="lp-message lp-reply"><strong>Agjenti</strong>{example.reply}</p>
              {example.confirmation && <p className="lp-message">{example.confirmation}</p>}
            </div>
          </section>

          <section className="lp-sources">
            <header className="lp-card-heading">
              <span className="lp-card-icon"><Icon name="businesses" size={18} /></span>
              <div><h3>Biznesi yt</h3><small>Informacioni i ruajtur</small></div>
            </header>
            <ul>
              {sources.map(({ id, label, icon }) => (
                <li key={id} data-active={id === example.source}>
                  <Icon name={icon} size={17} /> {label}
                </li>
              ))}
            </ul>
            <div className="lp-source-detail" key={replay}>
              <span>Burimi i përdorur</span>
              <strong>{example.sourceDetail}</strong>
            </div>
          </section>

          <div className="lp-flow-links lp-source-line" aria-hidden="true">
            <div className="lp-flow-link">
              <span>Burimi</span><i key={replay} />
            </div>
          </div>

          <section className="lp-agent">
            <div className="lp-agent-mark" aria-hidden="true">
              <BrandLogo size={40} withWordmark={false} />
            </div>
            <h3>Agjenti</h3>
            <p className="lp-agent-action" key={replay}>
              <Icon name="search" size={16} />{example.action}
            </p>
          </section>

          <div className="lp-flow-links lp-chat-line" aria-hidden="true">
            <div className="lp-flow-link lp-incoming">
              <span>Mesazhi</span><i key={replay} />
            </div>
            <div className="lp-flow-link lp-outgoing">
              <span>Përgjigjja</span><i key={replay} />
            </div>
          </div>

          <section className="lp-result" key={replay}>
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
