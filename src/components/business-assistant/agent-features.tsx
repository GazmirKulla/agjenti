"use client";
import { useState } from "react";
import { detectorIds, detectorLabels, type Detector } from "@/lib/business-assistant/attention-model";
import { featureGroups, featureIds, features, type AgentFeature, type FeatureGroup } from "@/lib/business-assistant/feature-switches";
import s from "./agent-features.module.css";

/** What the page could read; a feature whose column is missing (migration not applied) is left out. */
export type AgentFeatureState = {
  switches: Partial<Record<AgentFeature, boolean>>;
  detectors?: { kinds: Detector[]; revision: number };
  autoReading?: Detector[];
};

const cx = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(" ");
const flow: FeatureGroup[] = ["notices", "understands", "acts"];

/**
 * Bizneset → Lejet: every Agent feature of one business, with a map of how they depend on each other, and a card per
 * feature (what it does, cost, schedule, dependency, details). Each change goes through its admin-only route.
 */
export function AgentFeatures({ businessId, initial }: { businessId: string; initial: AgentFeatureState }) {
  const [state, setState] = useState(initial);
  const [busy, setBusy] = useState<AgentFeature | null>(null);
  const [notes, setNotes] = useState<Partial<Record<AgentFeature, { text: string; error?: boolean }>>>({});

  const available = featureIds.filter(id => id === "attention_detectors" ? !!state.detectors
    : id === "attention_auto_reading" ? !!state.autoReading : typeof state.switches[id] === "boolean");
  const isOn = (id: AgentFeature) => id === "attention_detectors" ? !!state.detectors?.kinds.length
    : id === "attention_auto_reading" ? !!state.autoReading?.length : state.switches[id] === true;
  const onCount = available.filter(isOn).length;

  async function save(id: AgentFeature, path: string, body: unknown, apply: (result: Record<string, unknown>) => void) {
    setBusy(id); setNotes(current => ({ ...current, [id]: undefined }));
    try {
      const response = await fetch(`/api/admin/businesses/${businessId}/${path}`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { setNotes(current => ({ ...current, [id]: { text: result.error ?? "Cilësimi nuk u ruajt.", error: true } })); return; }
      apply(result);
      setNotes(current => ({ ...current, [id]: { text: "U ruajt." } }));
    } catch { setNotes(current => ({ ...current, [id]: { text: "Cilësimi nuk u ruajt. Kontrollo lidhjen.", error: true } })); }
    finally { setBusy(null); }
  }

  const toggle = (id: AgentFeature, enabled: boolean) => id === "attention_understanding"
    ? save(id, "attention-understanding", { enabled }, result => setState(current => ({ ...current, switches: { ...current.switches, attention_understanding: result.enabled === true } })))
    : save(id, "features", { feature: id, enabled }, result => setState(current => ({ ...current, switches: { ...current.switches, [id]: result.enabled === true,
      // Turning references off turns vision off with them (set_reference_feature).
      ...(id === "reference_context" && result.enabled !== true ? { reference_vision: false } : {}) } })));

  const chooseKinds = (id: AgentFeature, kinds: Detector[]) => id === "attention_detectors"
    ? save(id, "attention-detectors", { detectors: kinds, revision: state.detectors?.revision ?? 0 },
      result => setState(current => ({ ...current, detectors: { kinds, revision: Number(result.revision) } })))
    : save(id, "attention-auto-reading", { kinds },
      result => setState(current => ({ ...current, autoReading: (result.kinds as Detector[] | undefined) ?? kinds })));

  const card = (id: AgentFeature) => {
    const info = features[id], on = isOn(id);
    const kinds = id === "attention_detectors" ? state.detectors?.kinds ?? [] : id === "attention_auto_reading" ? state.autoReading ?? [] : [];
    const partial = info.control === "kinds" && on && kinds.length < detectorIds.length;
    const needs = info.requires, needsMet = !needs || isOn(needs);
    const blocked = !needsMet && !on;
    const note = notes[id];
    return <article id={`feature-${id}`} key={id} className={cx("panel", s.card, on && s.cardOn)}>
      <div className={s.cardHead}>
        <div className={s.cardTitle}>
          <h4>{info.title}<span className={cx(s.pill, on && (partial ? s.pillPart : s.pillOn))}>{on ? partial ? `${kinds.length} nga ${detectorIds.length}` : "Ndezur" : "Fikur"}</span></h4>
          <p>{info.summary}</p>
        </div>
        {info.control === "switch" && <label className={s.toggle} title={blocked ? `Ndiz fillimisht “${features[needs!].title}”.` : undefined}>
          <input type="checkbox" className="switch-input" checked={on} disabled={busy !== null || blocked}
            aria-label={`${info.title}: ${on ? "fike" : "ndize"}`} onChange={event => void toggle(id, event.currentTarget.checked)} />
        </label>}
      </div>
      {info.control === "kinds" && <div className={s.kinds} role="group" aria-label={info.title}>
        {detectorIds.map(kind => {
          const chosen = kinds.includes(kind);
          return <button key={kind} type="button" className={s.kind} aria-pressed={chosen} disabled={busy !== null || (blocked && !chosen)}
            onClick={() => void chooseKinds(id, chosen ? kinds.filter(k => k !== kind) : [...kinds, kind])}>
            <span className={s.check} aria-hidden="true">{chosen ? "✓" : ""}</span>{detectorLabels[kind]}
          </button>;
        })}
      </div>}
      <div className={s.chips}>
        <span className={cx(s.chip, info.paid ? s.paid : s.free)}>{info.price}</span>
        {info.schedule && <span className={s.chip}>⏱ {info.schedule}</span>}
        {needs && <span className={cx(s.chip, needsMet ? s.met : s.unmet)}>{needsMet ? "✓" : "!"} Kërkon: {features[needs].title}</span>}
      </div>
      {on && !needsMet && <p className={cx(s.status, s.error)}>Nuk bën asgjë pa “{features[needs!].title}”.</p>}
      <p className={cx(s.status, note?.error && s.error)} role="status">{busy === id ? "Po ruhet…" : note?.text ?? ""}</p>
      <details className={s.details}>
        <summary>Si funksionon</summary>
        <dl className={s.facts}>
          <dt>Çfarë bën</dt><dd>{info.does}</dd>
          <dt>Ku shihet</dt><dd>{info.shows}</dd>
          <dt>Kosto</dt><dd>{info.cost}</dd>
          <dt>Puna në sfond</dt><dd>{info.job ?? "Nuk ka; punon kur ndodh rasti."}</dd>
          <dt>Kur ia vlen</dt><dd>{info.when}</dd>
        </dl>
      </details>
    </article>;
  };

  const node = (id: AgentFeature) => <a key={id} href={`#feature-${id}`} className={cx(s.node, isOn(id) && s.nodeOn)}>
    <span className={cx(s.dot, isOn(id) && s.dotOn)} aria-hidden="true" />{features[id].title}
    <span className="sr-only">{isOn(id) ? " (ndezur)" : " (fikur)"}</span>
  </a>;
  const inGroup = (group: FeatureGroup) => available.filter(id => features[id].group === group);

  return <div className={s.root}>
    <section className={cx("panel", s.overview)} aria-labelledby="agent-features-title">
      <div className={s.overviewHead}>
        <div>
          <h2 id="agent-features-title">Funksionet e Agjentit</h2>
          <p>Çfarë bën Agjenti vetë për këtë biznes. Të gjitha nisin të fikura; çdo ndryshim regjistrohet me emrin e adminit. Një funksion punon vetëm kur është ndezur edhe ai që i duhet më parë.</p>
        </div>
        <div className={s.count}><strong>{onCount}/{available.length}</strong>të ndezura</div>
      </div>
      <div className={s.flow}>
        {flow.map(group => <div key={group} className={s.stage}>
          <span className={s.stageTitle}>{featureGroups[group].title}</span>
          {inGroup(group).map(node)}
        </div>)}
      </div>
      {inGroup("assistant").length > 0 && <div className={s.lane}>
        <span className={s.stageTitle}>{featureGroups.assistant.title}</span>
        {inGroup("assistant").map(node)}
      </div>}
      {(["replies", "instagram"] as const).map(group => inGroup(group).length > 0 && <div key={group} className={s.lane}>
        <span className={s.stageTitle}>{featureGroups[group].title}</span>
        {inGroup(group).map(node)}
      </div>)}
    </section>
    {(Object.keys(featureGroups) as FeatureGroup[]).map(group => inGroup(group).length > 0 && <section key={group} className={s.group} aria-label={featureGroups[group].title}>
      <div className={s.groupHead}><h3>{featureGroups[group].title}</h3><p>{featureGroups[group].description}</p></div>
      <div className={s.grid}>{inGroup(group).map(card)}</div>
    </section>)}
  </div>;
}
