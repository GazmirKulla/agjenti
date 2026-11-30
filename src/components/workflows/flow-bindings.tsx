"use client";
import { useState } from "react";
import type { VisualFlow } from "@/lib/workflows/visual/types";

export type FlowBindingOption = { id: string; name: string; isActive: boolean; bookingEnabled?: boolean };
export type FlowBindingCatalog = { products: FlowBindingOption[]; services: FlowBindingOption[] };
export type FlowBindingFocus = { kind: "product" | "service"; id: string };

export function FlowBindings({ flow, flows, catalog, disabled, focus, onChange, onOpenFlow }: {
  flow: VisualFlow; flows: VisualFlow[]; catalog: FlowBindingCatalog; disabled: boolean; focus?: FlowBindingFocus;
  onChange: (patch: Pick<VisualFlow, "productIds" | "serviceIds">) => void; onOpenFlow: (flowId: string) => void;
}) {
  // Only services are linked to a flow: products are ordered through the agent's own process, never a workflow.
  const [query, setQuery] = useState("");
  const options = catalog.services;
  const selected = flow.serviceIds ?? [];
  const shown = options.filter(option => option.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  const change = (id: string, checked: boolean) => onChange({ serviceIds: checked ? [...selected, id] : selected.filter(value => value !== id) });
  return <section className="vf-bindings" aria-label={`Lidhjet e rrjedhës ${flow.label}`}>
    <header><h3>Përdoret për</h3><span>{selected.length} të zgjedhura</span></header>
    <p className="vf-help">Lidh shërbimet që ndjekin këtë rrjedhë. Ndryshimet hyjnë në fuqi pas publikimit. Produktet nuk lidhen me rrjedha: Agjenti i porosit nga të dhënat e tyre.</p>
    {selected.length > 0 && <div className="vf-binding-chips">{selected.map(id => <button key={id} type="button" disabled={disabled} onClick={() => change(id, false)} aria-label={`Hiq lidhjen: ${options.find(option => option.id === id)?.name ?? "Element i padisponueshëm"}`}>{options.find(option => option.id === id)?.name ?? "Element i padisponueshëm"}<span aria-hidden="true">×</span></button>)}</div>}
    <input className="vf-binding-search" type="search" aria-label="Kërko shërbim për rrjedhën" placeholder="Kërko shërbim…" value={query} onChange={event => setQuery(event.target.value)} />
    <div className="vf-binding-options">{shown.map(option => {
      const owner = flows.find(item => item.id !== flow.id && item.serviceIds?.includes(option.id));
      return <div key={option.id} className={`vf-binding-option ${focus?.id === option.id && focus.kind === "service" ? "is-focused" : ""}`}>
        <label><input type="checkbox" checked={selected.includes(option.id)} disabled={disabled || Boolean(owner) || (selected.length >= 200 && !selected.includes(option.id))} onChange={event => change(option.id, event.target.checked)} /><span><strong>{option.name}</strong><small>{option.isActive ? "Aktiv" : "Joaktiv · mund ta lidhësh tani"}{!option.bookingEnabled ? " · pa rezervim me orar" : ""}</small></span></label>
        {owner && <button type="button" className="vf-binding-owner" onClick={() => onOpenFlow(owner.id)}>E lidhur te {owner.label} ↗</button>}
      </div>;
    })}{!shown.length && <p className="vf-help">{options.length ? "Nuk u gjet asnjë rezultat." : "Shto shërbime për t’i lidhur këtu."}</p>}</div>
    {!selected.length && <p className="vf-field-hint">Pa lidhje të zgjedhura. Rrjedha mbetet e përgjithshme.</p>}
    <p className="vf-field-hint">Një shërbim lidhet me një rrjedhë. Lidhja nuk e aktivizon shërbimin.</p>
  </section>;
}
