"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { bulkConfigureProducts } from "@/lib/products/actions";
import { Icon } from "@/components/dashboard/icon";

/**
 * «Publik» on the product page: the same change as the catalog's bulk publish (one product), checked on the server
 * (a product without a price is not published) and refused when the product changed meanwhile.
 */
export function ProductPublishToggle({ slug, id, active, updatedAt }: { slug: string; id: string; active: boolean; updatedAt?: string | null }) {
  const router = useRouter();
  const [on, setOn] = useState(active);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const toggle = () => {
    const next = !on;
    setError("");
    setOn(next);
    start(async () => {
      try {
        const result = await bulkConfigureProducts(slug, { ids: [id], mode: next ? "activate" : "draft", ...(updatedAt ? { expected: { [id]: updatedAt } } : {}) });
        if (result.error) { setOn(!next); setError(result.error); }
        else router.refresh();
      } catch { setOn(!next); setError("Nuk u ruajt. Provo përsëri."); }
    });
  };
  return <span className="product-publish-toggle">
    <label title={on ? "Agjenti e ofron dhe e shet" : "Draft: Agjenti nuk e sheh"}>
      <span>{pending ? "Duke ruajtur…" : on ? "Publik" : "Draft"}</span>
      <input className="switch-input" type="checkbox" role="switch" aria-label="Publiko produktin" checked={on} disabled={pending} onChange={toggle} />
    </label>
    {error && <small role="alert" className="form-feedback-error">{error}</small>}
  </span>;
}

/**
 * A published product whose counted stock ran out: the agent already tells customers it is out and takes no order;
 * the staff moves it to draft here (the same change as «Publik»), or leaves it published until the stock is back.
 */
export function OutOfStockNotice({ slug, id, updatedAt }: { slug: string; id: string; updatedAt?: string | null }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const draft = () => start(async () => {
    setError("");
    try {
      const result = await bulkConfigureProducts(slug, { ids: [id], mode: "draft", ...(updatedAt ? { expected: { [id]: updatedAt } } : {}) });
      if (result.error) setError(result.error); else router.refresh();
    } catch { setError("Nuk u ruajt. Provo përsëri."); }
  });
  return <div className="product-detail-notice is-danger" role="status">
    <Icon name="info" size={18} />
    <span><strong>Stoku ka mbaruar.</strong> Agjenti u thotë klientëve se ka mbaruar dhe nuk merr porosi. Kaloje në draft derisa të vijë stoku.
      {error && <small role="alert" className="form-feedback-error"> {error}</small>}</span>
    <button type="button" className="btn btn-ghost btn-small" disabled={pending} onClick={draft}>{pending ? "Duke ruajtur…" : "Kaloje në draft"}</button>
  </div>;
}
