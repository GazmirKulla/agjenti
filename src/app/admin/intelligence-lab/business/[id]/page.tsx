import { notFound } from "next/navigation";
import { BackLink, PageHeading } from "@/components/dashboard/ui";
import { loadTest } from "@/lib/agent-testing/store";
import { LabTabs } from "../../tabs";
import { requireLabAdmin, when } from "../../shared";
import { ROOT } from "../../presentation";
import { cancelTestAction } from "../actions";
import { KeepFresh, Submit } from "../client";
import { available } from "../flow";
import { OPEN } from "../labels";
import { TestProgress } from "../progress";
import lab from "../../lab.module.css";

export const metadata = { title: "Testi i një biznesi | Intelligence Lab" };
export default async function BusinessTestPage({ params }: { params: Promise<{ id: string }> }) {
  await requireLabAdmin();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const loaded = await available(() => loadTest(id));
  if (!loaded.ok) return <div className={lab.page}><LabTabs current="business" /><div className={lab.notice} role="status"><strong>Testi nuk u lexua.</strong><small>Provo përsëri pas pak.</small></div></div>;
  if (!loaded.data) notFound();
  const { run, snapshot, titles, groups, results, live, same } = loaded.data, open = OPEN.includes(run.status);
  return <div className={lab.page}>
    <BackLink href={`${ROOT}/business?business=${run.businessId}`}>Testimi i bizneseve</BackLink>
    <PageHeading eyebrow="Intelligence Lab" title={`Testi i ${run.business}`} description={`${when(run.createdAt)} · kopja e konfigurimit e ${when(snapshot.createdAt)}${run.runnerCommit ? ` · kodi ${run.runnerCommit}` : ""}`} />
    {open && <KeepFresh seconds={2} />}
    <TestProgress run={run} titles={titles} groups={groups} results={results} live={live} same={same} stop={open && !run.cancelRequested && <form action={cancelTestAction}><input type="hidden" name="id" value={run.id} /><Submit busy="Po ndalet…">Ndalo</Submit></form>} />
  </div>;
}
