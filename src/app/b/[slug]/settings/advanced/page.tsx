import { redirect } from "next/navigation";
import { getSessionUser, requireBusinessAccess } from "@/lib/tenant/access";
import { loadDashboardProfile } from "@/lib/dashboard/profile/service";
import { buildNavigationItems } from "@/lib/dashboard/navigation/builder";
import { organizeWorkspace } from "@/lib/dashboard/navigation/workspace";
import { DeleteBusinessPanel } from "@/components/dashboard/delete-business";
import { PageHeading } from "@/components/dashboard/ui";
import { SettingsCard, SettingsRow } from "@/components/settings/card";

export default async function AdvancedPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const access = await requireBusinessAccess(user.id, slug);
  if (!access) redirect("/auth/continue");
  const profile = await loadDashboardProfile(access.business.id);
  const navigation = organizeWorkspace(buildNavigationItems(profile, "desktop"));
  // Provo Agjentin is in the menu and the first steps are the "Gati për klientët" card on Kreu: only the editor is here.
  const editor = navigation.search.find(item => item.id === "workflows");
  return <>
    <PageHeading title="Mjete të avancuara" description="Mjete për bizneset që e përshtatin vetë procesin, dhe fshirja e biznesit." />
    <div className="grid gap-6">
      {editor && <SettingsCard id="advanced-editor-title" icon="workflows" title="Editori i proceseve"
        description="Për bizneset që vizatojnë procesin e vet. Hapja e tij nuk ndryshon dhe nuk publikon asnjë proces.">
        <SettingsRow label="Editori i proceseve" href={`/b/${access.business.slug}/${editor.path}`}>Rrjedhat, hapat dhe publikimi</SettingsRow>
      </SettingsCard>}
      <DeleteBusinessPanel businessId={access.business.id} slug={access.business.slug} businessName={access.business.name} redirectTo="/auth/continue"/>
    </div>
  </>;
}
