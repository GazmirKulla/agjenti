"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { bulkConfigureProducts } from "@/lib/products/actions";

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
