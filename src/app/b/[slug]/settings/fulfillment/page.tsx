import { redirect } from "next/navigation";
import s from "@/components/settings/settings.module.css";
import { FulfillmentEditor } from "@/components/settings/fulfillment-editor";
import { getSessionUser, requireBusinessAccess } from "@/lib/tenant/access";
import { readFulfillmentConfig } from "@/lib/fulfillment/config";

export default async function FulfillmentPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const access = await requireBusinessAccess(user.id, slug);
  if (!access) redirect("/auth/continue");
  const config = await readFulfillmentConfig(access.business.id);
  return <section className={s.section}>
    <h2>Dorëzimi dhe pagesa</h2>
    <p>Si e merr klienti porosinë, sa kushton dërgesa dhe si paguan. Agjenti u përgjigjet pyetjeve vetëm nga këto rregulla, dhe porosia llogarit tarifën dhe totalin me to. Pa asnjë mënyrë, porositë kërkojnë emrin, telefonin, qytetin dhe adresën si deri tani.</p>
    <FulfillmentEditor slug={access.business.slug} initial={config}/>
  </section>;
}
