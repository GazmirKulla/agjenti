"use client";
import { useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Modal } from "@/components/modal/modal";
import { markOrderPreviewReviewed } from "@/lib/products/order-preview-actions";
import type { OrderPreview, PreviewItem } from "@/lib/orders/order-preview";
import type { OrderPreviewState } from "@/lib/orders/order-preview-load";
import { blockedText } from "./order-preview-text";
import { formatDate } from "./format-date";
import { Icon } from "@/components/dashboard/icon";

const kindLabels: Record<PreviewItem["kind"], string> = {
  variant: "Variant", choice: "Zgjedhje", detail: "E dhënë", question: "Pyetje", photo: "Foto", quantity: "Sasia", customer: "Kontakti", delivery: "Dorëzimi", extra: "Shtesë",
};
const customerLabels: Record<string, string> = {
  customer_name: "Emri", customer_phone: "Telefoni", customer_city: "Qyteti", customer_address: "Adresa", customer_email: "Email",
  customer_zip: "Kodi postar", customer_floor: "Kati / apartamenti", customer_landmark: "Pikë referimi pranë adresës", customer_note: "Shënim për dërgesën", customer_country: "Shteti",
};
const automaticLabels = (preview: OrderPreview, currency: string): Record<OrderPreview["automatic"][number], string> => ({
  product: "Produkti", price: preview.priceByVariant ? "Çmimi, sipas variantit që zgjedh klienti" : "Çmimi nga produkti",
  currency: `Monedha (${currency})`, quantity: "Sasia: 1 copë", fee: "Tarifa e dërgesës, sipas Dorëzimit dhe pagesës",
});

function Item({ item, currency, optional = false }: { item: PreviewItem; currency: string; optional?: boolean }) {
  return (
    <li className="order-preview-item">
      <span className="order-preview-kind">{kindLabels[item.kind]}</span>
      <span className="order-preview-label">
        {item.kind === "customer" ? customerLabels[item.id] ?? item.label : item.kind === "quantity" ? `Sasia${item.label ? ` (${item.label})` : ""}` : item.label}
        {item.price !== undefined && <> · +{item.price} {currency}</>}
        {!item.required && !optional && <small> (klienti mund ta lërë)</small>}
        {item.methods && <small> (vetëm për {item.methods.join(", ")})</small>}
        {item.options?.length ? <small className="order-preview-options">{item.options.join(" · ")}</small> : null}
      </span>
      {item.fromWebsite && <span className="product-chip" title="Ndryshohet te uebi; «Rifresko nga webi» e merr sërish">Nga uebi</span>}
    </li>
  );
}

/**
 * «Si do ta marrë Agjenti porosinë»: what the agent fills in, what it asks the customer and in what order,
 * and what it accepts only when the customer gives it. Built on the server by the same composition the agent
 * runs (buildOrderPreview). «Në rregull» is optional; «Ndrysho» opens the product's editor in a modal;
 * «Provoje» opens a test conversation with the real agent in test mode.
 */
export function OrderPreviewPanel({ slug, productId, state, currency, process, editor }: {
  slug: string; productId: string; state: OrderPreviewState | null; currency: string;
  /** A workflow of the business's own that this product follows: its steps come before the summary too. */
  process?: string | null;
  /** The product editor, for «Ndrysho». */
  editor: ReactNode;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [pending, start] = useTransition();
  if (!state) return <section className="panel order-preview"><h2>Si do ta marrë Agjenti porosinë</h2><p className="muted-copy">Pamja nuk u ngarkua. Rifresko faqen.</p></section>;
  const { preview, review } = state;
  // The product's own questions, then the checkout's: contact, delivery and payment, in the order the agent asks.
  const checkout = (item: PreviewItem) => item.kind === "customer" || item.kind === "delivery";
  const asked = preview.asked.filter(a => !checkout(a)), contact = preview.asked.filter(checkout);
  const reviewed = review?.current === true;
  const blocked = state.blocked;
  const confirm = () => start(async () => {
    setNotice(null);
    try {
      const result = await markOrderPreviewReviewed(slug, productId, preview.signature);
      setNotice({ text: result.error ?? result.success ?? "", error: Boolean(result.error) });
      router.refresh();
    } catch { setNotice({ text: "Nuk u ruajt. Provo përsëri.", error: true }); }
  });
  return (
    <section className="panel order-preview" aria-labelledby={`order-preview-${productId}`}>
      <div className="product-detail-card-head">
        <h2 id={`order-preview-${productId}`}><Icon name="cart" size={17} />Si do ta marrë Agjenti porosinë</h2>
        <span className="order-preview-status">
          {reviewed ? `Rishikuar më ${formatDate(review!.reviewedAt)}` : review ? "Ndryshoi pas rishikimit të fundit" : "Ende pa u rishikuar"}
        </span>
      </div>
      {process && !blocked && <p className="muted-copy">Ky produkt ndjek edhe procesin «{process}»: hapat e tij shtohen para përmbledhjes.</p>}
      {blocked && <p role="status">{blockedText[blocked]}</p>}
      {!blocked && <>
      <div className="order-preview-columns">
        <div>
          <h3>Plotësohet automatikisht</h3>
          <ul className="order-preview-auto">
            {preview.automatic.map(key => <li key={key}><Icon name="check" size={15} /><span>{automaticLabels(preview, currency)[key]}</span></li>)}
          </ul>
          <p className="muted-copy">Çfarë klienti ka thënë tashmë në bisedë, Agjenti nuk e pyet sërish.</p>
        </div>
        <div>
          <h3>I kërkohet klientit, me këtë radhë</h3>
          {!asked.length && <p className="order-preview-none">Asgjë për produktin: vetëm të dhënat e kontaktit dhe të dorëzimit.</p>}
          <ol className="order-preview-list">
            {asked.map(item => <Item key={item.id} item={item} currency={currency} />)}
            {contact.map(item => <Item key={item.id} item={item} currency={currency} />)}
          </ol>
          {preview.optional.length > 0 && <>
            <h3>Pranohet vetëm kur klienti e zgjedh</h3>
            <ul className="order-preview-list">{preview.optional.map(item => <Item key={item.id} item={item} currency={currency} optional />)}</ul>
          </>}
        </div>
      </div>
      <p className="muted-copy">Pastaj Agjenti i tregon klientit përmbledhjen me çmimin dhe totalin, dhe porosia ruhet vetëm pasi klienti e konfirmon.</p>
      </>}
      <div className="order-preview-actions">
        {!reviewed && !blocked && <button type="button" className="btn btn-primary" disabled={pending} onClick={confirm}>{pending ? "Duke ruajtur…" : "Në rregull"}</button>}
        <button type="button" className="btn btn-ghost" onClick={() => setEditing(true)}><Icon name="edit" size={15} />Ndrysho</button>
        {/* The real agent in test mode («Provo Agjentin»): nothing is saved as an order, no customer is messaged. */}
        <Link className="btn btn-ghost" href={`/b/${slug}/agents/test?product=${productId}`}><Icon name="chat" size={15} />Provoje</Link>
        {notice && <span role="status" className={notice.error ? "form-error" : "muted-copy"}>{notice.text}</span>}
      </div>
      {editing && (
        <Modal size="lg" title="Ndrysho produktin" subtitle="Variantet, pyetjet për klientin dhe të dhënat që përdor Agjenti kur merr porosinë."
          onClose={() => { setEditing(false); router.refresh(); }}>
          {editor}
        </Modal>
      )}
    </section>
  );
}
