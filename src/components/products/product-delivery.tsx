"use client";
import Link from "next/link";
import { useState } from "react";
import { kindNames, type ProductDeliveryMethod } from "@/lib/fulfillment/model";

/**
 * Which of the business's delivery methods this product allows (a PDF only by email, a sofa not by post). The
 * checkout offers a basket only the methods all of its items allow, and the database refuses any other.
 * Shown when the business has more than one method; the server checks the chosen ids.
 */
export function ProductDelivery({ slug, methods, allowed }: { slug: string; methods: ProductDeliveryMethod[]; allowed: string[] | null | undefined }) {
  // A method that was switched off or removed stays out of the choice, but a stored limit keeps its known ids.
  const offered = methods.filter(m => m.isActive || allowed?.includes(m.id));
  const [scope, setScope] = useState<"all" | "some">(allowed ? "some" : "all");
  const [chosen, setChosen] = useState<string[]>(allowed?.filter(id => offered.some(m => m.id === id)) ?? offered.map(m => m.id));
  if (offered.length < 2) return null;
  return <div className="grid gap-2" role="group" aria-labelledby="product-delivery-title">
    <input type="hidden" name="fulfillment_shown" value="1" />
    <span id="product-delivery-title">Si i dorëzohet klientit <span className="muted-copy">(mënyrat te <Link className="inline-link" href={`/b/${slug}/orders/settings#delivery`}>Porositë → Cilësimet</Link>)</span></span>
    <label className="toggle-label">
      <span>Me çdo mënyrë të biznesit<small>Agjenti i ofron klientit të gjitha mënyrat aktive.</small></span>
      <input type="radio" name="fulfillment_scope" value="all" checked={scope === "all"} onChange={() => setScope("all")} />
    </label>
    <label className="toggle-label">
      <span>Vetëm me disa mënyra<small>P.sh. një PDF vetëm me email. Në një porosi me disa produkte ofrohen vetëm mënyrat që i lejojnë të gjithë.</small></span>
      <input type="radio" name="fulfillment_scope" value="some" checked={scope === "some"} onChange={() => setScope("some")} />
    </label>
    {scope === "some" && <div className="grid gap-1 product-delivery-methods">
      {offered.map(m => <label key={m.id} className="toggle-label">
        <span>{m.label}<small>{kindNames[m.kind]}{m.isActive ? "" : " · joaktive"}</small></span>
        <input className="switch-input" type="checkbox" name="fulfillment_method" value={m.id} checked={chosen.includes(m.id)}
          onChange={e => setChosen(current => e.target.checked ? [...current, m.id] : current.filter(id => id !== m.id))} />
      </label>)}
      {!chosen.length && <small className="form-feedback form-feedback-error" role="alert">Zgjidh të paktën një mënyrë.</small>}
    </div>}
  </div>;
}
