import { DashboardLanguageSwitch } from "@/components/dashboard/language";
import { ThemeSwitch } from "@/components/dashboard/theme-switch";
import { PageHeading } from "@/components/dashboard/ui";
import { SettingsCard, SettingsRow } from "@/components/settings/card";
import { manualCommandActor } from "@/lib/actions/command-actor";
import { loadAttentionPreference } from "@/lib/business-assistant/attention-preference";
import { OperationButton } from "@/components/dashboard/operation-button";

export default async function PreferencesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const actor = await manualCommandActor(slug);
  const { enabled, member, members, following } = await loadAttentionPreference(actor.business.id, actor.userId);
  return <>
    <PageHeading title="Preferencat" description="Pamja ruhet në këtë shfletues. Gjuha zbatohet në panelin tënd." />
    <div className="grid gap-6">
      <SettingsCard id="language" icon="display" title="Pamja dhe gjuha">
        <SettingsRow label="Tema" hint="Çelët, e errët ose si sistemi."><ThemeSwitch/></SettingsRow>
        <SettingsRow label="Gjuha / Language" hint="Nuk ndryshon gjuhën e agjentit që u përgjigjet klientëve."><DashboardLanguageSwitch/></SettingsRow>
      </SettingsCard>
      <SettingsCard id="preferences-attention-title" icon="clock" title="Ndjekja e punëve"
        description="Kontroll ditor për punët e pambaruara, bisedat e stafit dhe gabimet e sinkronizimit. Njoftimet shfaqen te Aktiviteti kur ka ndryshime që kërkojnë vëmendje. Veprimet mbeten në pritje të konfirmimit tënd.">
        {member ? <SettingsRow label="Gjendja" action={<OperationButton slug={actor.business.slug} operation="attention.configure" input={{ enabled: !enabled }}>{enabled ? "Çaktivizo njoftimet" : "Aktivizo njoftimet"}</OperationButton>}>
          {enabled ? "Aktive" : "Joaktive"}
        </SettingsRow>
          // A platform admin who is not a member: the switch is each member's own, so show theirs instead of one that would be refused.
          : <SettingsRow label="Gjendja" hint="E sheh këtë biznes si administrator. Njoftimet i ndez çdo anëtar i biznesit për vete.">
            {`Aktive për ${following} nga ${members} ${members === 1 ? "anëtar" : "anëtarë"}`}
          </SettingsRow>}
      </SettingsCard>
    </div>
  </>;
}
