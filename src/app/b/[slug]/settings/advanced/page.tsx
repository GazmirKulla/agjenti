import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser, requireBusinessAccess } from "@/lib/tenant/access";
import { loadDashboardProfile } from "@/lib/dashboard/profile/service";
import { buildNavigationItems } from "@/lib/dashboard/navigation/builder";
import { organizeWorkspace } from "@/lib/dashboard/navigation/workspace";
import { DeleteBusinessPanel } from "@/components/dashboard/delete-business";
import s from "@/components/settings/settings.module.css";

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
    {editor && <section className={s.section}><h2>Mjete të avancuara</h2><p>Editori i proceseve, për bizneset që vizatojnë procesin e vet. Hapja e tij nuk ndryshon dhe nuk publikon asnjë proces.</p>
      <nav className={s.links} aria-label="Mjete të avancuara">
        <Link href={`/b/${access.business.slug}/${editor.path}`}>Editori i proceseve →</Link>
      </nav>
    </section>}
    <DeleteBusinessPanel businessId={access.business.id} slug={access.business.slug} businessName={access.business.name} redirectTo="/auth/continue"/>
  </>;
}
