"use client";
import { ActivationSwitches } from "./activation-switches";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { launchBusiness } from "@/lib/setup/actions";
import type { ImproveStep, Readiness, ReadinessStep } from "@/lib/setup/readiness";
import { ProfileQuestions } from "./profile-questions";
import { Icon } from "./icon";
import { SourcesStep } from "@/components/onboarding/sources-step";
import "@/app/onboarding/onboarding.css";
import "./ready-strip.css";

const ABOUT: Record<ReadinessStep["key"], string> = {
  sources: "Agjenti lexon profilin publik të Instagram-it dhe faqet e website-it, dhe krijon njohuritë e para. Pa lidhur llogarinë.",
  profile: "Kush jeni dhe si ju kontaktojnë klientët. Agjenti ua thotë klientëve vetëm atë që shkruhet këtu.",
  knowledge: "Agjenti përgjigjet vetëm me atë që di: shto njohuritë ose produktet.",
  agent: "Çfarë bën Agjenti për klientët dhe kur ta kalojë bisedën te ti. Përgjigjet shkojnë te udhëzimet e tij.",
  test: "Shkruaji Agjentit si të ishe klient para se ta aktivizosh.",
  channel: "Lidh Instagram-in ose WhatsApp-in ku të shkruajnë klientët.",
  live: "Agjenti fillon t'u përgjigjet klientëve vetë. Mund ta ndalosh kur të duash.",
};
const SHORT: Record<ReadinessStep["key"], string> = {
  sources: "Burimet", profile: "Profili", knowledge: "Njohuritë", agent: "Udhëzimet", test: "Prova", channel: "Kanali", live: "Aktivizo",
};
const ICON: Record<ReadinessStep["key"], string> = {
  sources: "link", profile: "store", knowledge: "knowledge", agent: "agents", test: "chat", channel: "integrations", live: "spark",
};

/** "Gati për klientët": the steps left before the agent answers customers, at the top of Home. Sources and the
 * profile questions are done in the card itself; the other steps open where they are done. Once the agent is live
 * the card lists what still weakens its answers, until none of that is left. */
export function ReadyStrip({ slug, readiness }: { slug: string; readiness: Readiness }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const [learning, setLearning] = useState(false);
  // The count is of the steps the card shows, recommended ones included.
  const done = readiness.steps.filter((step) => step.done).length;
  const next = readiness.steps.find((step) => !step.done && !step.recommended) ?? readiness.steps.find((step) => !step.done);
  const [chosen, setChosen] = useState<ReadinessStep["key"] | null>(null);
  if (readiness.live) return readiness.improve.length ? <ImproveCard steps={readiness.improve} /> : null;
  if (!next) return null;
  const active = readiness.steps.find((step) => step.key === chosen) ?? next;
  const percent = Math.round((done / Math.max(1, readiness.steps.length)) * 100);

  function activate() {
    setError("");
    const data = new FormData();
    data.set("mode", "automatic");
    start(async () => {
      const result = await launchBusiness(slug, data).catch(() => ({ error: "Aktivizimi nuk u krye. Provo përsëri." }));
      if (result && "error" in result && result.error) setError(result.error);
      else router.refresh();
    });
  }

  return (
    <section className="ready-card" aria-labelledby="ready-card-title">
      <header className="ready-head">
        <span className="ready-ring" style={{ "--ready": `${percent}%` } as React.CSSProperties} aria-hidden="true"><span>{done}/{readiness.steps.length}</span></span>
        <div>
          <h2 id="ready-card-title">Gati për klientët</h2>
          <p>Hapi tjetër: <strong>{next.title}</strong></p>
        </div>
      </header>
      <ol className="ready-steps" aria-label="Hapat">
        {readiness.steps.map((step, index) => (
          <li key={step.key} className={`${step.done ? "is-done" : ""} ${step.key === active.key ? "is-active" : ""} ${step.recommended ? "is-optional" : ""}`}>
            <button type="button" aria-current={step.key === active.key ? "step" : undefined} onClick={() => setChosen(step.key)}
              aria-label={`${SHORT[step.key]}${step.done ? ", u krye" : ""}${step.recommended ? ", i rekomanduar" : ""}`}>
              <span className="ready-dot" aria-hidden="true">{step.done ? "✓" : index + 1}</span>
              <span className="ready-step-label">{SHORT[step.key]}</span>
            </button>
          </li>
        ))}
      </ol>
      <div className="ready-body">
        <div className="ready-body-head">
          <span className="ready-icon" aria-hidden="true"><Icon name={ICON[active.key]} size={20} /></span>
          <div>
            <h3>{active.title}{active.recommended && <span className="ready-chip">i rekomanduar</span>}{active.done && <span className="ready-chip is-done">✓ u krye</span>}</h3>
            <p>{ABOUT[active.key]}</p>
          </div>
        </div>
        {active.key === "profile" ? (
          <>
            {readiness.profileQuestions && <ProfileQuestions slug={slug} onFinished={() => { setChosen(null); router.refresh(); }} />}
            {!readiness.profileQuestions && readiness.profileMissing.length > 0 && <p className="ready-note">Agjenti nuk di ende: {readiness.profileMissing.join(", ").toLocaleLowerCase("sq")}.</p>}
            {!readiness.profileQuestions && <div className="ready-actions"><Link className={`btn ${active.done ? "btn-ghost" : "btn-primary"}`} href={active.href ?? "#"}>{active.done ? "Hap profilin" : active.action}</Link></div>}
          </>
        ) : active.key === "agent" ? (
          <>
            <ProfileQuestions slug={slug} step="agent" onFinished={() => router.refresh()} />
            {active.href && <div className="ready-actions"><Link className="btn btn-ghost" href={active.href}>Hap udhëzimet</Link></div>}
          </>
        ) : active.key === "sources" && !active.done && !learning ? (
          <div className="ready-sources"><SourcesStep slug={slug} compact onLearning={() => { setLearning(true); router.refresh(); }} /></div>
        ) : active.key === "sources" ? (
          <div className="ready-actions">
            {learning && <p className="ready-note" role="status">Agjenti po lexon burimet. Njohuritë që gjen i konfirmon te Njohuritë.</p>}
            <Link className="btn btn-ghost" href={active.href ?? "#"}>Shiko njohuritë</Link>
          </div>
        ) : (
          <div className="ready-actions">
            {active.key === "live" && readiness.blocked && !active.done ? <p className="ready-note">{readiness.blocked}</p> : null}
            {active.key === "live" && !readiness.tested && !readiness.blocked ? <p className="ready-note">Rekomandohet një provë e Agjentit më parë.</p> : null}
            {active.key === "live" && !active.done && readiness.waiting ? <p className="ready-note ready-waiting">
              <Icon name="inbox" size={14} /> {readiness.waiting === 1 ? "1 klient të shkroi" : `${readiness.waiting} klientë të shkruan`} në 24 orët e fundit dhe ende {readiness.waiting === 1 ? "pret" : "presin"} përgjigje.{" "}
              <Link className="inline-link" href={`/b/${slug}/inbox`}>Shiko bisedat</Link>
            </p> : null}
            {active.key === "live"
              ? <ActivationSwitches slug={slug} switches={readiness.switches}
                  replies={{ on: readiness.autoReply, pending, disabled: !!readiness.blocked, onChange: next => { if (next) activate(); } }} />
              : active.href ? <Link className={`btn ${active.done ? "btn-ghost" : "btn-primary"}`} href={active.href}>{active.done ? "Hap" : active.action}</Link> : null}
          </div>
        )}
      </div>
      {error && <p className="ready-error" role="alert">{error}</p>}
    </section>
  );
}

/** After going live: what still weakens the Agent's answers, each opening where it is done. */
function ImproveCard({ steps }: { steps: ImproveStep[] }) {
  return (
    <section className="ready-card is-improve" aria-labelledby="improve-card-title">
      <header className="ready-head">
        <span className="ready-icon" aria-hidden="true"><Icon name="spark" size={20} /></span>
        <div>
          <h2 id="improve-card-title">Përmirëso përgjigjet e Agjentit</h2>
          <p>Agjenti u përgjigjet klientëve. Këto e ndihmojnë të përgjigjet më saktë.</p>
        </div>
      </header>
      <ul className="improve-list">
        {steps.map((step) => (
          <li key={step.key}>
            <span className="improve-text">
              <b>{step.title}{step.recommended && <span className="ready-chip">i rekomanduar</span>}</b>
              <span>{step.detail}</span>
            </span>
            <Link className={`btn ${step.recommended ? "btn-ghost" : "btn-primary"}`} href={step.href}>{step.action}</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Small header mark: is the agent answering customers right now. */
export function LiveMark({ slug, readiness }: { slug: string; readiness: Readiness }) {
  const channel = readiness.channel.instagram !== null ? "Instagram" : readiness.channel.whatsapp ? "WhatsApp" : "";
  const both = readiness.channel.instagram !== null && readiness.channel.whatsapp;
  return (
    <Link href={readiness.live ? `/b/${slug}/integrations` : `/b/${slug}`} className={`live-mark topbar-pill ${readiness.live ? "is-live" : ""}`}
      title={readiness.live ? "Agjenti u përgjigjet klientëve vetë" : "Agjenti nuk u përgjigjet ende klientëve vetë"}>
      <span className="topbar-pill-coin" aria-hidden="true"><span className="live-mark-dot" /></span>
      {readiness.live ? "Live" : "Jo live"}
      {readiness.live && channel && <span className="live-mark-channels" aria-label={both ? "Instagram, WhatsApp" : channel}>
        {readiness.channel.instagram !== null && <Icon name="instagram" size={14} />}
        {readiness.channel.whatsapp && <Icon name="whatsapp" size={14} />}
      </span>}
    </Link>
  );
}
