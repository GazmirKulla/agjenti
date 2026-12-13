import Link from "next/link";
import type { BusinessWorkflow } from "@/lib/workflows/visual/business-workflow";

/**
 * In the product form: in one line, whether the agent takes this product's orders, and where everything else
 * it does is shown (Sjellja). Bookings and other capabilities do not belong to a product.
 */
export function ProductBusinessWorkflow({ slug, workflow, product, soldAnotherWay }: {
  slug: string;
  workflow?: BusinessWorkflow | null;
  product?: { id: string; agent_orders?: boolean };
  /** How it is sold, as chosen in the form, when that is not in the conversation. */
  soldAnotherWay?: string;
}) {
  if (soldAnotherWay)
    return <p className="product-process-line"><span aria-hidden>○</span><span><strong>Shitet: {soldAnotherWay.toLowerCase()}.</strong> Agjenti e prezanton, por nuk merr porosi për të në bisedë.</span></p>;
  if (product?.agent_orders === false)
    return <p className="product-process-line"><span aria-hidden>○</span><span><strong>Vetëm për informim.</strong> Agjenti e prezanton, por nuk merr porosi për të.</span></p>;
  const orders = workflow?.automatic?.readiness.find(r => r.capability === "orders");
  return <p className="product-process-line">
    {workflow?.automatic ? <>
      <span aria-hidden>{orders?.ready ? "✓" : "○"}</span>
      <span>{orders?.ready ? "Agjenti merr porosinë dhe e konfirmon me klientin para se ta ruajë." : `Agjenti nuk merr porosi ende. ${orders?.reason ?? ""}`}
        {" "}<Link className="inline-link" href={`/b/${slug}/agents/process`}>Çfarë bën Agjenti →</Link></span>
    </> : workflow ? <>
      <span aria-hidden>✓</span>
      <span>Ndjek procesin tënd «{workflow.name}» ({workflow.status}). <Link className="inline-link" href={`/b/${slug}/workflows`}>Shiko procesin →</Link></span>
    </> : <span className="muted-copy">Nuk u verifikua çfarë mund të bëjë Agjenti tani. Provo përsëri pas pak.</span>}
  </p>;
}
