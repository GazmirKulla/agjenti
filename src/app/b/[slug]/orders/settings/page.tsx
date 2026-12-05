import { redirect } from "next/navigation";
import { BackLink, PageHeading } from "@/components/dashboard/ui";
import { SettingsCard, SettingsRow } from "@/components/settings/card";
import { OrderIntakeSetting } from "@/components/dashboard/order-intake-setting";
import { CustomerQuestionsEditor } from "@/components/agents/capability-settings";
import { FulfillmentEditor } from "@/components/settings/fulfillment-editor";
import { WebsiteFulfillment } from "@/components/settings/website-fulfillment";
import { CourierConnection } from "@/components/settings/courier-connection";
import { getSessionUser, requireBusinessAccess } from "@/lib/tenant/access";
import { fromWebsite, readFulfillmentConfig } from "@/lib/fulfillment/config";
import { readCourierAccount } from "@/lib/couriers/accounts";
import { createServiceSupabase } from "@/lib/supabase/service";
import { askFields, readBusinessFields } from "@/lib/items/fields";
import { loadDashboardProfile } from "@/lib/dashboard/profile/service";

export const metadata = { title: "Cilësimet e porosive | Agjenti.app" };

/**
 * Everything that shapes an order, beside the orders: how the agent takes it, what it asks, how it is delivered
 * and paid, and the courier. Each part keeps its own editor and data; Sjellja shows the same intake and questions.
 */
export default async function OrderSettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug: requested } = await params;
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const access = await requireBusinessAccess(user.id, requested);
  if (!access) redirect("/auth/continue");
  const slug = access.business.slug;
  const db = createServiceSupabase();
  const [policy, business, config, courier, profile] = await Promise.all([
    db.from("business_automation_policies").select("local_orders").eq("business_id", access.business.id).maybeSingle(),
    db.from("businesses").select("product_fields").eq("id", access.business.id).maybeSingle(),
    readFulfillmentConfig(access.business.id),
    readCourierAccount(access.business.id).catch(() => null),
    loadDashboardProfile(access.business.id),
  ]);
  const localOrders = policy.error ? null : policy.data?.local_orders === true;
  const questions = business.error ? null : askFields(readBusinessFields(business.data?.product_fields));
  const website = fromWebsite(config);
  const products = profile.enabledModules.includes("products");
  return <>
    <BackLink href={`/b/${slug}/orders`}>Porositë</BackLink>
    <PageHeading title="Cilësimet e porosive"
      description="Si i merr Agjenti porositë, çfarë e pyet klientin, si dorëzohet porosia, sa kushton dërgesa dhe si paguan klienti." />
    <div className="grid gap-6">
      <div id="order-intake"><SettingsCard id="order-intake-title" icon="check" title="Kur klienti konfirmon një porosi" body>
        <OrderIntakeSetting slug={slug} enabled={localOrders} embedded untitled />
      </SettingsCard></div>
      <div id="order-questions"><SettingsCard id="order-questions-title" icon="chat" title="Çfarë e pyet klientin kur porosit" body
        description="Agjenti i bën pasi klienti zgjedh produktin, para përmbledhjes, dhe përgjigja shkon me porosinë. Te çdo produkt, te «Si e porosit klienti», zgjedh cilat bën.">
        {questions === null ? <p className="muted-copy">Pyetjet nuk u lexuan. Rifresko faqen.</p> : <CustomerQuestionsEditor slug={slug} questions={questions} />}
      </SettingsCard></div>
      <div id="delivery"><SettingsCard id="fulfillment-methods-title" icon="car" title="Dorëzimi dhe pagesa" body
        description="Agjenti u përgjigjet pyetjeve vetëm nga këto rregulla, dhe porosia llogarit tarifën dhe totalin me to. Pa asnjë mënyrë, porositë kërkojnë emrin, telefonin, qytetin dhe adresën.">
        {website ? <WebsiteFulfillment config={config}/> : <FulfillmentEditor slug={slug} initial={config}/>}
      </SettingsCard></div>
      <div id="courier"><SettingsCard id="fulfillment-courier-title" icon="orders" title="Korrieri: Elite Post" body>
        <CourierConnection slug={slug} initial={courier}/>
      </SettingsCard></div>
      <SettingsCard id="order-related-title" icon="settings" title="Të lidhura">
        <SettingsRow label="Si flet Agjenti për porositë" href={`/b/${slug}/agents/process?tab=orders`}>Sjellja → Porositë, me provën e Agjentit</SettingsRow>
        {products && <SettingsRow label="Cilësimet e produkteve" href={`/b/${slug}/products/structure`}>Llojet, fushat, zgjedhjet e klientit dhe stoku</SettingsRow>}
        {products && <SettingsRow label="Lidhja me webin" href={`/b/${slug}/products?detail=website`}>Produktet, mënyrat e dorëzimit dhe porositë nga faqja e biznesit</SettingsRow>}
      </SettingsCard>
    </div>
  </>;
}
