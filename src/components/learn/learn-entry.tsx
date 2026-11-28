import Link from "next/link";
import { Icon } from "@/components/dashboard/icon";
import { sourcesState } from "@/lib/discovery/sources-step";

/** On Oferta: sources, conversations and the proposals waiting are in Mëso Agjentin; this says where, with the count. */
export async function LearnEntry({ slug, businessId }: { slug: string; businessId: string }) {
  const pending = await sourcesState(businessId).then(state => state.review?.knowledge.length ?? 0).catch(() => 0);
  const base = `/b/${encodeURIComponent(slug)}/agents/learn`;
  return <Link className="settings-agent-link" href={pending ? `${base}?tab=shqyrtim` : `${base}?tab=burimet`}>
    <Icon name={pending ? "check" : "globe"} size={18} />
    <span>
      <b>{pending ? `${pending === 1 ? "1 propozim pret" : `${pending} propozime presin`} shqyrtimin tënd` : "Nga ku mëson Agjenti"}</b>
      <small>{pending ? "Krahasoji me ofertën aktuale, provoji dhe publikoji te Mëso Agjentin." : "Website-i, Instagram-i dhe bisedat me klientët, te Mëso Agjentin."}</small>
    </span>
    <span aria-hidden="true">→</span>
  </Link>;
}
