import { redirect } from "next/navigation";
import { BackLink, PageHeading } from "@/components/dashboard/ui";
import { SettingsCard, SettingsRow } from "@/components/settings/card";
import { OrderIntakeSetting } from "@/components/dashboard/order-intake-setting";
import { AgentBehaviorSetting, CustomerQuestionsEditor } from "@/components/agents/capability-settings";
import { FulfillmentEditor } from "@/components/settings/fulfillment-editor";
import { OrdersOnWebsite, WebsiteFulfillment } from "@/components/settings/website-fulfillment";
import { CourierConnection } from "@/components/settings/courier-connection";
import { getSessionUser, requireBusinessAccess } from "@/lib/tenant/access";
import { fromWebsite, readFulfillmentConfig, readOrdersWebsite, readOtherProductCurrencies } from "@/lib/fulfillment/config";
import { readCourierAccounts } from "@/lib/couriers/accounts";
import { readOrderSettings } from "@/lib/settings/store";
import { loadDashboardProfile } from "@/lib/dashboard/profile/service";
import { loadAgentBehavior } from "@/lib/agents/behavior";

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
  const [{ localOrders, questions }, config, couriers, profile, behavior, ordersWebsite, currencies] = await Promise.all([
    readOrderSettings(access.business.id),
    readFulfillmentConfig(access.business.id),
    readCourierAccounts(access.business.id).catch(() => [] as Awaited<ReturnType<typeof readCourierAccounts>>),
    loadDashboardProfile(access.business.id),
    loadAgentBehavior(access.business.id),
    // undefined: the link could not be read, so neither the editor nor the website's note is shown as fact.
    readOrdersWebsite(access.business.id).catch(() => undefined),
    readOtherProductCurrencies(access.business.id).catch(() => [] as string[]),
  ]);
  const website = fromWebsite(config);
  const elitePost = couriers.find(c => c.provider === "elite_post") ?? null;
  const express24 = couriers.find(c => c.provider === "express24") ?? null;
  const deliveryCard = { id: "fulfillment-methods-title", icon: "car", title: "Dorëzimi dhe pagesa" };
  const deliveryRules = "Agjenti u përgjigjet pyetjeve vetëm nga këto rregulla, dhe porosia llogarit tarifën dhe totalin me to. Pa asnjë mënyrë, porositë kërkojnë emrin, telefonin, qytetin dhe adresën.";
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
        description="Pas produktit, para përmbledhjes. Çdo produkt zgjedh cilat bën.">
        <div className="grid gap-4">
          <AgentBehaviorSetting slug={slug} kind="nameFromChannel" value={behavior.nameFromChannel} />
          {questions === null ? <p className="muted-copy">Pyetjet nuk u lexuan. Rifresko faqen.</p> : <CustomerQuestionsEditor slug={slug} questions={questions} />}
        </div>
      </SettingsCard></div>
      <div id="delivery">{ordersWebsite === null && !website
        ? <FulfillmentEditor slug={slug} initial={config} currencies={currencies} card={{ ...deliveryCard, description: deliveryRules }}/>
        : <SettingsCard {...deliveryCard} body description={ordersWebsite ? "Si dorëzohen dhe paguhen porositë që merr webi i biznesit." : deliveryRules}>
          {ordersWebsite === undefined ? <p className="muted-copy">Lidhja me webin nuk u lexua. Rifresko faqen.</p>
            : ordersWebsite ? <OrdersOnWebsite website={ordersWebsite} config={config} slug={slug}/> : <WebsiteFulfillment config={config}/>}
        </SettingsCard>}</div>
      {/* A courier connected before the orders went to the website stays visible, so it can be disconnected. */}
      {(ordersWebsite === null || elitePost) && <div id="courier"><SettingsCard id="fulfillment-courier-title" icon="orders" image="/brand/elite-post.png" title="Korrieri: Elite Post" body collapsible open={Boolean(elitePost)}>
        <CourierConnection slug={slug} provider="elite_post" initial={elitePost}/>
      </SettingsCard></div>}
      {(ordersWebsite === null || express24) && <div id="courier-express24"><SettingsCard id="fulfillment-express24-title" icon="orders" title="Korrieri: Express 24" body collapsible open={Boolean(express24)}>
        <CourierConnection slug={slug} provider="express24" initial={express24}/>
      </SettingsCard></div>}
      <SettingsCard id="order-related-title" icon="settings" title="Të lidhura">
        <SettingsRow label="Si flet Agjenti për porositë" href={`/b/${slug}/agents/process?tab=orders`}>Sjellja → Porositë, me provën e Agjentit</SettingsRow>
        {products && <SettingsRow label="Cilësimet e produkteve" href={`/b/${slug}/products/structure`}>Llojet, fushat, zgjedhjet e klientit dhe stoku</SettingsRow>}
        {products && <SettingsRow label="Lidhja me webin" href={`/b/${slug}/products?detail=website`}>Produktet, mënyrat e dorëzimit dhe porositë nga faqja e biznesit</SettingsRow>}
      </SettingsCard>
    </div>
  </>;
}
