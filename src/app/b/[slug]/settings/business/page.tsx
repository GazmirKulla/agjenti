import { setupGateMessage } from "@/lib/setup/model";
import { loadSetupStatus } from "@/lib/setup/status";
import { setBusinessAutoReply } from "@/lib/agents/auto-reply";
import { ActionForm } from "@/components/dashboard/action-form";
import { loadItemSetup } from "@/lib/items/business";
import { PageHeading } from "@/components/dashboard/ui";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getSessionUser, requireBusinessAccess } from "@/lib/tenant/access";
import { loadBusinessSettings } from "@/lib/businesses/settings";
import { BusinessLogoSettings } from "@/components/settings/business-logo";
import { SettingsCard, SettingsRow, settingsRowClass, settingsRowParts as part } from "@/components/settings/card";

export default async function SettingsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug: requestedSlug } = await params;
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const access = await requireBusinessAccess(user.id, requestedSlug);
  if (!access) redirect("/auth/continue");
  const slug = access.business.slug;

  async function saveBusiness(formData: FormData) {
    "use server";
    const session = await getSessionUser();
    if (!session) return { error: "Sesioni ka skaduar. Hyr përsëri." };
    const acc = await requireBusinessAccess(session.id, slug);
    if (!acc) return { error: "Nuk ke qasje në këtë biznes." };
    try { await setBusinessAutoReply(acc.business.id, formData.get("auto_reply") === "on", acc.business.auto_reply); }
    catch (error) { return { error: (error as Error).message }; }
    revalidatePath(`/b/${slug}`, "layout");
    return { success: "Cilësimet e biznesit u ruajtën." };
  }

  const { catalogLinked: linked, logo, instagramConnected } = await loadBusinessSettings(access.business.id);
  const items = await loadItemSetup(access.business.id);
  const autoReplyBlocked = access.business.auto_reply
    ? null
    : setupGateMessage(await loadSetupStatus(access.business.id));
  return (
    <>
      <PageHeading
        title="Emri dhe logoja"
        description="Si shfaqet biznesi dhe a u përgjigjet Agjenti klientëve vetë."
      />
      <div className="grid gap-6">
        <SettingsCard id="settings-business-title" icon="store" title="Të dhënat e biznesit">
          <SettingsRow label="Emri i biznesit">{access.business.name}</SettingsRow>
          <BusinessLogoSettings slug={slug} name={access.business.name} logoUrl={logo?.url ?? null} source={logo?.source ?? null}
            instagramConnected={instagramConnected} available={Boolean(logo)} />
          <SettingsRow label="Katalogu">{linked ? "Lidhur me API të jashtme" : "Produkte të krijuara në panel"}</SettingsRow>
          <ActionForm action={saveBusiness} className={settingsRowClass}>
            <label className={part.label} htmlFor="settings-auto-reply">Përgjigje automatike
              <small>Agjenti u përgjigjet mesazheve të reja në bisedat aktive.</small>
              {autoReplyBlocked && <small role="status">{autoReplyBlocked} <a className="soft-link" href={`/b/${slug}`}>Hap Kreun →</a></small>}
            </label>
            <span className={part.value}>
              <input id="settings-auto-reply" type="checkbox" name="auto_reply" className="switch-input" defaultChecked={access.business.auto_reply} />
            </span>
            <span className={part.action}><button className="btn btn-primary" type="submit">Ruaj</button></span>
          </ActionForm>
        </SettingsCard>
        {/* What the agent tells customers is edited in the Agjenti topics, in one place each. */}
        <SettingsCard id="settings-agent-links-title" icon="agents" title="Çfarë u thotë Agjenti klientëve"
          description="Këto ndryshohen te Agjenti; Agjenti i lexon direkt nga aty.">
          <SettingsRow label="Profili publik" href={`/b/${slug}/agents/business`}>Përshkrimi, kontaktet, adresa dhe orari</SettingsRow>
          <SettingsRow label="Njohuritë" href={`/b/${slug}/knowledge`}>Çmimet, faktet dhe pyetjet e shpeshta</SettingsRow>
        </SettingsCard>
        <SettingsCard id="product-structure-link-title" icon="products" title="Produktet dhe porositë"
          description="Cilësimet e tyre janë te faqet e veta, te butoni Cilësimet.">
          <SettingsRow label={`${items.names.plural} → Cilësimet`} href={`/b/${slug}/products/structure`}>Fushat, zgjedhjet e klientit dhe stoku</SettingsRow>
          <SettingsRow label="Cilësimet e porosive" href={`/b/${slug}/orders/settings`}>Marrja, pyetjet, dorëzimi, pagesa dhe korrieri</SettingsRow>
        </SettingsCard>
      </div>
    </>
  );
}
