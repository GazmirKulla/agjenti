import type { OrderPreview } from "@/lib/orders/order-preview";
import type { OrderBlock } from "@/lib/orders/order-preview-load";
import { blockedText } from "./order-preview-text";

const customerLabels: Record<string, string> = {
  customer_name: "Emri", customer_phone: "Telefoni", customer_city: "Qyteti", customer_address: "Adresa", customer_email: "Email",
};

/** «Provoje» from a product: what the test is, and the order the agent is expected to ask in, to compare with the replies. */
export function ProductTestBanner({ name, preview, blocked }: { name: string; preview: OrderPreview | null; blocked?: OrderBlock }) {
  return (
    <section className="panel section-pad mb-5 grid gap-2" role="status">
      <p><strong>Po provon porosinë e «{name}» si klient.</strong> Agjenti ndjek të njëjtat rregulla si me klientët; asnjë porosi reale nuk ruhet
        dhe asnjë mesazh nuk i shkon një klienti. Mesazhi i parë është gati: ndryshoje ose dërgoje.</p>
      {blocked && <p className="muted-copy">{blockedText[blocked]}</p>}
      {!blocked && preview && preview.asked.length > 0 && (
        <p className="muted-copy">Pritet të pyesë, me këtë radhë: {preview.asked.map(a => a.kind === "customer" ? customerLabels[a.id] ?? a.label : a.kind === "quantity" ? `Sasia${a.label ? ` (${a.label})` : ""}` : a.label).join(" → ")}.
          {preview.optional.some(o => o.kind === "extra") && <> Shtesat me pagesë hyjnë vetëm kur i kërkon.</>}</p>
      )}
    </section>
  );
}
