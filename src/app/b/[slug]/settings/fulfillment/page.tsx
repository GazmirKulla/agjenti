import { redirect } from "next/navigation";
import { PageHeading } from "@/components/dashboard/ui";
import { SettingsCard } from "@/components/settings/card";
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
  return <>
    <PageHeading title="Dorëzimi dhe pagesa"
      description="Si e merr klienti porosinë, sa kushton dërgesa dhe si paguan. Agjenti u përgjigjet pyetjeve vetëm nga këto rregulla, dhe porosia llogarit tarifën dhe totalin me to. Pa asnjë mënyrë, porositë kërkojnë emrin, telefonin, qytetin dhe adresën si deri tani." />
    <div className="grid gap-6">
      <SettingsCard id="fulfillment-methods-title" icon="car" title="Mënyrat e dorëzimit dhe pagesës" body>
        {fromWebsite(config) ? <WebsiteFulfillment config={config}/> : <FulfillmentEditor slug={access.business.slug} initial={config}/>}
      </SettingsCard>
      <SettingsCard id="fulfillment-courier-title" icon="orders" title="Korrieri: Elite Post" body>
        <CourierConnection slug={access.business.slug} initial={courier}/>
      </SettingsCard>
    </div>
  </>;
}
