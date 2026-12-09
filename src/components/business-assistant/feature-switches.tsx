"use client";
import { useState } from "react";
import { SettingsCard } from "@/components/settings/card";
import { featureSwitches, featureSwitchGroups, featureSwitchIds, type FeatureSwitch, type FeatureSwitchInfo } from "@/lib/business-assistant/feature-switches";
import s from "./feature-switches.module.css";

/** The per-business feature switches with what each does; every change goes through the admin-only route. */
export function FeatureSwitches({ businessId, initial }: { businessId: string; initial: Partial<Record<FeatureSwitch, boolean>> }) {
  const [state, setState] = useState(initial);
  const [busy, setBusy] = useState<FeatureSwitch | null>(null);
  const [messages, setMessages] = useState<Partial<Record<FeatureSwitch, string>>>({});
  const change = async (feature: FeatureSwitch, enabled: boolean) => {
    setBusy(feature); setMessages(current => ({ ...current, [feature]: "" }));
    try {
      const response = await fetch("/api/admin/businesses/" + businessId + "/features", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ feature, enabled }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.ok) {
        // Turning references off turns vision off with them (set_reference_feature).
        setState(current => ({ ...current, [feature]: result.enabled === true,
          ...(feature === "reference_context" && result.enabled !== true ? { reference_vision: false } : {}) }));
        setMessages(current => ({ ...current, [feature]: result.enabled ? "U ndez." : "U fik." }));
      } else setMessages(current => ({ ...current, [feature]: result.error ?? "Cilësimi nuk u ruajt." }));
    } catch { setMessages(current => ({ ...current, [feature]: "Cilësimi nuk u ruajt. Kontrollo lidhjen." })); }
    finally { setBusy(null); }
  };
  return <>{(Object.keys(featureSwitchGroups) as FeatureSwitchInfo["group"][]).map(group => {
    const ids = featureSwitchIds.filter(id => featureSwitches[id].group === group && typeof state[id] === "boolean");
    if (!ids.length) return null;
    return <SettingsCard key={group} id={`features-${group}`} icon={group === "instagram" ? "instagram" : "spark"}
      title={featureSwitchGroups[group].title} description={featureSwitchGroups[group].description}>
      <div className={s.list}>{ids.map(id => {
        const info = featureSwitches[id], on = state[id] === true;
        const missing = info.requires && state[info.requires] !== true ? featureSwitches[info.requires].title : null;
        return <article className={s.item} key={id}>
          <div className={s.top}>
            <div className={s.name}><h3>{info.title}</h3><p>{info.does}</p></div>
            <label className={s.state}>
              <span className={on ? s.on : undefined}>{on ? "Ndezur" : "Fikur"}</span>
              <input type="checkbox" className="switch-input" checked={on} disabled={busy !== null}
                aria-label={`${info.title}: ${on ? "fike" : "ndize"}`} onChange={event => void change(id, event.currentTarget.checked)} />
            </label>
          </div>
          <dl className={s.facts}>
            <dt>Ku shihet</dt><dd>{info.shows}</dd>
            <dt>Kosto</dt><dd>{info.cost}</dd>
            <dt>Puna në sfond</dt><dd>{info.job ?? "Nuk ka; punon kur ndodh rasti."}</dd>
            <dt>Kërkon</dt><dd>{info.requires ? featureSwitches[info.requires].title : "Asgjë tjetër"}</dd>
            <dt>Kur ia vlen</dt><dd>{info.when}</dd>
          </dl>
          {on && missing && <p className={s.warn}>Nuk bën asgjë pa “{missing}”.</p>}
          <p className={s.status} role="status">{busy === id ? "Po ruhet…" : messages[id] ?? ""}</p>
        </article>;
      })}</div>
    </SettingsCard>;
  })}</>;
}
