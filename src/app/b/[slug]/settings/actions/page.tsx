import "@/components/dashboard/actions.css";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser, requireBusinessAccess } from "@/lib/tenant/access";
import { loadActionSettingsView, loadProvisionInvitations } from "@/lib/actions/settings-view";
import { actionCatalog } from "@/lib/actions/catalog";
import {
  saveBusinessActionSettings,
  changeInvitation,
} from "@/lib/actions/manage";
import { decryptSecret } from "@/lib/crypto/tokens";
import { ActionForm } from "@/components/dashboard/action-form";
import { ProvisionBusinessForm } from "@/components/dashboard/provision-business-form";
import { PageHeading } from "@/components/dashboard/ui";
export default async function BusinessActionsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params,
    user = await getSessionUser(),
    access = user ? await requireBusinessAccess(user.id, slug) : null;
  if (!user || !access) redirect("/login");
  const id = access.business.id;
  const view = await loadActionSettingsView(id, user.id);
  if (!view)
    return (
      <p role="alert">
        Nuk u ngarkuan veprimet. Kontrollo migrimin dhe lidhjen me databazën.
      </p>
    );
  const configure = access.admin || view.role === "owner",
    canProvision = view.allowed["business.provision"] === true;
  // Owners without this partner capability have nothing here; their sections live under Modulet.
  if (!canProvision && !access.admin) redirect(`/b/${access.business.slug}/settings/modules`);
  const invitations = canProvision ? await loadProvisionInvitations(id) : null;
  return (
    <>
      <PageHeading
        title="Krijimi i bizneseve për klientë"
        description="Përgatit një biznes për një klient dhe dërgoja ftesën e pronësisë me email. Seksionet e panelit menaxhohen te Modulet."
      />
      <div className="grid gap-6">
        {Object.entries(actionCatalog).filter(([key]) => key === "business.provision").map(([key, a]) => {
          const s = view.settings.find((x) => x.action_key === key),
            allowed = view.allowed[key] === true;
          return (
            <section className="detail-block" key={key}>
              <h2>{a.name}</h2>
              <p>{a.description}</p>
              <p>
                {allowed
                  ? "I disponueshëm për ty"
                  : "Kjo aftësi nuk është e lejuar për ty në këtë biznes."}
              </p>
              {!allowed && access.admin && <Link className="soft-link" href={`/admin/businesses/${id}/permissions`}>Konfiguro lejen për këtë biznes →</Link>}
              {configure && allowed && (
                <ActionForm
                  action={saveBusinessActionSettings.bind(null, slug)}
                  className="grid gap-3"
                >
                  <input type="hidden" name="action_key" value={key} />
                  {a.automated && (
                    <>
                      <label>
                        <input
                          type="checkbox"
                          name="automation_allowed"
                          defaultChecked={s?.automation_allowed ?? false}
                        />{" "}
                        Lejo workflow-t e publikuara
                      </label>
                      <label>
                        Afati i ftesës në ditë
                        <input
                          className="field"
                          type="number"
                          name="invitation_days"
                          min="1"
                          max="30"
                          defaultValue={s?.invitation_days ?? 7}
                        />
                      </label>
                    </>
                  )}
                  <button className="btn btn-ghost">Ruaj konfigurimin</button>
                </ActionForm>
              )}
            </section>
          );
        })}
        {canProvision && (
          <section className="detail-block">
            <h2>Krijo biznes dhe ftesë pronësie</h2>
            <p>Biznesi i ri bëhet i marrësit kur ai pranon ftesën me emailin e përcaktuar. Krijimi nuk të jep akses në biznesin e tij.</p>
            <ProvisionBusinessForm slug={slug} />
          </section>
        )}
        {canProvision && (
          <section className="detail-block">
            <h2>Ftesat e fundit</h2>
            {!invitations ? (
              <p role="alert">Ftesat nuk u ngarkuan.</p>
            ) : !invitations.length ? (
              <p>Ende nuk ka ftesa.</p>
            ) : (
              invitations.map((i) => {
                const active =
                  i.status === "pending" && new Date(i.expires_at) > new Date();
                let url = "";
                try {
                  if (active)
                    url = `${process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") ?? ""}/join?request=${decryptSecret(i.token_ciphertext)}`;
                } catch {}
                return (
                  <article className="detail-block" key={i.id}>
                    <h3>{i.details?.name ?? "Biznes"}</h3>
                    <p>
                      {i.email} ·{" "}
                      {i.status === "accepted"
                        ? "Pranuar"
                        : i.status === "revoked"
                          ? "Anuluar"
                          : active
                            ? "Në pritje"
                            : "Skaduar"}
                    </p>
                    {url && (
                      <a className="soft-link" href={url}>
                        {url}
                      </a>
                    )}
                    {i.status !== "accepted" && (
                      <ActionForm action={changeInvitation.bind(null, slug)}>
                        <input
                          type="hidden"
                          name="invitation_id"
                          value={i.id}
                        />
                        <button
                          className="btn btn-ghost"
                          name="operation"
                          value="rotate"
                        >
                          Rigjenero linkun
                        </button>
                        <button
                          className="btn btn-ghost"
                          name="operation"
                          value="revoke"
                        >
                          Anulo ftesën
                        </button>
                      </ActionForm>
                    )}
                  </article>
                );
              })
            )}
          </section>
        )}
      </div>
    </>
  );
}
