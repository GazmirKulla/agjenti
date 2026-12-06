"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Modal } from "@/components/modal/modal";
import { PRODUCT_DESCRIPTION_MAX, PRODUCT_NAME_MAX } from "@/lib/products/catalog";
import { updateProductContent } from "@/lib/products/inline-actions";

/**
 * The pencil on the product page: the name and description alone, in a roomy dialog. Price, variants,
 * stock and photos stay in «Përditëso»; a product changed meanwhile is refused, not overwritten.
 */
export function ProductContentDialog({ slug, product, onClose }: {
  slug: string;
  product: { id: string; name: string; description: string | null; updated_at?: string | null };
  onClose: () => void;
}) {
  const router = useRouter();
  const [name, setName] = useState(product.name);
  const [description, setDescription] = useState(product.description ?? "");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const changed = name.trim() !== product.name.trim() || description.trim() !== (product.description ?? "").trim();

  const save = () => start(async () => {
    setError("");
    try {
      const result = await updateProductContent(slug, { id: product.id, name, description, updatedAt: product.updated_at ?? "" });
      if (result.error) { setError(result.error); return; }
      router.refresh();
      onClose();
    } catch {
      setError("Ruajtja dështoi. Provo përsëri.");
    }
  });

  return (
    <Modal size="lg" title="Ndrysho përmbajtjen" subtitle="Emri dhe përshkrimi që sheh klienti dhe që përdor Agjenti."
      onClose={onClose} dismissible={!pending}
      footer={<>
        {error && <p role="alert" className="form-feedback-error">{error}</p>}
        <button type="button" className="btn btn-ghost" onClick={onClose} disabled={pending}>Anulo</button>
        <button type="button" className="btn btn-primary" onClick={save} disabled={pending || !changed}>
          {pending ? "Duke ruajtur…" : "Ruaj"}
        </button>
      </>}>
      <form className="product-content-form" onSubmit={e => { e.preventDefault(); if (changed && !pending) save(); }}>
        <label className="form-label">
          Emri
          <input className="field" value={name} onChange={e => setName(e.target.value)} required minLength={2} maxLength={PRODUCT_NAME_MAX} disabled={pending} />
        </label>
        <label className="form-label product-content-description">
          <span>Përshkrimi <small>{description.length}/{PRODUCT_DESCRIPTION_MAX}</small></span>
          <textarea className="field" value={description} onChange={e => setDescription(e.target.value)} maxLength={PRODUCT_DESCRIPTION_MAX}
            placeholder="Përshkruaj produktin, veçoritë dhe përdorimin e tij." disabled={pending} />
        </label>
      </form>
    </Modal>
  );
}
