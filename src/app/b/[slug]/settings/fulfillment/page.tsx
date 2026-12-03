import { redirect } from "next/navigation";
import s from "@/components/settings/settings.module.css";
import { FulfillmentEditor } from "@/components/settings/fulfillment-editor";
import { getSessionUser, requireBusinessAccess } from "@/lib/tenant/access";
import { fromWebsite, readFulfillmentConfig } from "@/lib/fulfillment/config";
import { WebsiteFulfillment } from "@/components/settings/website-fulfillment";
import { CourierConnection } from "@/components/settings/courier-connection";
import { readCourierAccount } from "@/lib/couriers/accounts";

export default async function FulfillmentPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const access = await requireBusinessAccess(user.id, slug);
  if (!access) redirect("/auth/continue");
  const [config, courier] = await Promise.all([readFulfillmentConfig(access.business.id), readCourierAccount(access.business.id).catch(() => null)]);
  return <section className={s.section}>
    <h2>Dorëzimi dhe pagesa</h2>
    <p>Si e merr klienti porosinë, sa kushton dërgesa dhe si paguan. Agjenti u përgjigjet pyetjeve vetëm nga këto rregulla, dhe porosia llogarit tarifën dhe totalin me to. Pa asnjë mënyrë, porositë kërkojnë emrin, telefonin, qytetin dhe adresën si deri tani.</p>
    {fromWebsite(config) ? <WebsiteFulfillment config={config}/> : <FulfillmentEditor slug={access.business.slug} initial={config}/>}
    <h3>Korrieri: Elite Post</h3>
    <CourierConnection slug={access.business.slug} initial={courier}/>
  </section>;
}
