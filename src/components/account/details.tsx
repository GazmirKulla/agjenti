import { redirect } from "next/navigation";
import { ThemeSwitch } from "@/components/dashboard/theme-switch";
import { signOut } from "@/lib/auth/actions";
import { getSessionUser, listMemberships } from "@/lib/tenant/access";
import { PageHeading } from "@/components/dashboard/ui";
import { SettingsCard, SettingsRow } from "@/components/settings/card";

export async function AccountDetails({ profileOnly = false }: { profileOnly?: boolean } = {}) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const access = await listMemberships(user.id);
  const displayName =
    (typeof user.user_metadata?.full_name === "string" && user.user_metadata.full_name) ||
    (typeof user.user_metadata?.name === "string" && user.user_metadata.name) ||
    user.email?.split("@")[0] || "Përdorues";

  return (
    <div className="account-page-inner account-panel">
      <PageHeading title={profileOnly ? "Profili" : "Profili dhe cilësimet"}
        description={profileOnly ? "Të dhënat e llogarisë me të cilën je identifikuar." : "Menaxho të dhënat dhe preferencat e llogarisë tënde."} />
      <div className="grid gap-6">
        <SettingsCard id="account-details-title" icon="customers" title="Të dhënat e llogarisë">
          <SettingsRow label="Emri">{displayName}</SettingsRow>
          <SettingsRow label="Email">{user.email || undefined}</SettingsRow>
          <SettingsRow label="Roli">{access.admin ? "Administrator i platformës" : "Përdorues biznesi"}</SettingsRow>
          {!access.admin && access.businesses.length > 0 && (
            <SettingsRow label="Bizneset">{access.businesses.map((business) => business.name).join(", ")}</SettingsRow>
          )}
        </SettingsCard>
        {!profileOnly && <>
          <SettingsCard id="account-appearance-title" icon="display" title="Pamja">
            <SettingsRow label="Tema" hint="Si shfaqet Agjenti.app në këtë pajisje."><ThemeSwitch /></SettingsRow>
          </SettingsCard>
          <SettingsCard id="account-session-title" icon="clock" title="Sesioni">
            <SettingsRow label="Kjo pajisje" hint="Dil nga llogaria në këtë pajisje."
              action={<form action={signOut}><button type="submit" className="btn btn-ghost">Dil nga llogaria</button></form>} />
          </SettingsCard>
        </>}
      </div>
    </div>
  );
}
