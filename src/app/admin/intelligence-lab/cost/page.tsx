import Link from "next/link";
import { PageHeading } from "@/components/dashboard/ui";
import { loadDataset } from "@/lib/benchmark/dataset";
import { scenarioHash } from "@/lib/benchmark/scenario";
import { listRuns, loadRun } from "@/lib/benchmark/store";
import { SUBSYSTEM_LABELS } from "@/lib/benchmark/taxonomy";
import { LabTabs } from "../tabs";
import { MODE_LABELS, StorageNotice, requireLabAdmin, stored, when } from "../shared";
import { isMeasuredRun, number, runHref, scenarioHref, usd } from "../presentation";
import { Kpi, panel } from "../visuals";
import s from "../lab.module.css";

export const metadata = { title: "Kostoja | Intelligence Lab" };
type Usage = { calls: number; input: number; cached: number; output: number };
type Cost = { cost: number; known: boolean; attempts: number };
const empty = (): Usage => ({ calls: 0, input: 0, cached: 0, output: 0 });
function add<K>(map: Map<K, Cost>, key: K, cost: number | null) {
  const sum = map.get(key) ?? { cost: 0, known: true, attempts: 0 };
  sum.cost += cost ?? 0;
  sum.known &&= cost !== null;
  sum.attempts++;
  map.set(key, sum);
}

export default async function CostPage({ searchParams }: { searchParams: Promise<{ run?: string }> }) {
  await requireLabAdmin();
  const [query, runs] = await Promise.all([searchParams, stored(listRuns)]);
  const selection = runs.ok ? query.run ?? (runs.data.find(isMeasuredRun) ?? runs.data[0])?.id : undefined;
  const loaded = selection ? await stored(() => loadRun(selection)) : undefined;
  const result = loaded?.ok ? loaded.data : null;
  const models = new Map<string, Usage>();
  const modelCosts = new Map<string, Cost>();
  const scenarios = new Map<string, Cost>();
  const subsystems = new Map<string, Cost>();
  const definitions = new Map(loadDataset().map(sc => [sc.id, sc]));
  const total = empty();
  for (const a of result?.run.attempts ?? []) {
    const sc = definitions.get(a.scenarioId);
    add(scenarios, a.scenarioId, a.costUsd);
    add(subsystems, sc && scenarioHash(sc) === a.scenarioHash ? SUBSYSTEM_LABELS[sc.subsystem] : "Pa taksonomi të përputhur", a.costUsd);
    const calls = a.turns.flatMap(t => t.observation.modelCalls).filter(c => !c.replayed);
    const callModels = new Set(calls.map(c => c.model));
    for (const model of callModels) add(modelCosts, model, callModels.size === 1 ? a.costUsd : null);
    for (const c of calls) {
      const model = models.get(c.model) ?? empty();
      for (const usage of [model, total]) {
        usage.calls++;
        usage.input += c.inputTokens;
        usage.cached += c.cachedTokens;
        usage.output += c.outputTokens;
      }
      models.set(c.model, model);
    }
  }
  const complete = result && result.run.attempts.length === result.scorecard.operational.attempts;
  const noJudge = result?.run.meta.judgeModel === null;
  return <div className={s.page}>
    <PageHeading eyebrow="Intelligence Lab" title="Kostoja e vlerësimit" description="Thirrjet, njësitë e tekstit dhe vlerësimi i kostos për secilin ekzekutim." />
    <LabTabs current="cost" />
    {!runs.ok && <StorageNotice code={runs.code} />}
    {loaded && !loaded.ok && <StorageNotice code={loaded.code} />}
    {runs.ok && runs.data.length > 0 && <form className={`panel section-pad ${s.filters}`}>
      <label>Ekzekutimi<select name="run" defaultValue={selection}>{runs.data.map(r => <option value={r.id} key={r.id}>{when(r.createdAt)} · {MODE_LABELS[r.mode]} · {r.tier}</option>)}</select></label>
      <div><button className="btn" type="submit">Shih koston</button></div>
    </form>}
    {!result && runs.ok && (!loaded || loaded.ok) && <p className={s.notice}>{selection ? "Ekzekutimi i kërkuar nuk u gjet." : "Ende nuk ka ekzekutime për të zbërthyer koston."}</p>}
    {result && <>
      <section className={s.hero}><div className={s.sectionHead}><h2>{when(result.run.meta.createdAt)} · {MODE_LABELS[result.run.meta.mode]}</h2><Link href={runHref(result.run.meta.id)}>Hap ekzekutimin</Link></div>
        <dl className={s.kpis}>
          <Kpi label="Kostoja e vlerësuar e sistemit" detail="Sipas artefaktit">{usd(result.scorecard.operational.costUsd)}</Kpi>
          <Kpi label="Kostoja e faturuar" detail="Nuk ka faturë në artefakt">E panjohur</Kpi>
          <Kpi label="Thirrjet e sistemit" detail={`${number(result.scorecard.operational.replayedCalls)} lexime të riprodhuara`}>{number(result.scorecard.operational.modelCalls - result.scorecard.operational.replayedCalls)}</Kpi>
          <Kpi label="Të gjitha thirrjet me pagesë" detail="Përfshin gjykuesin kur telemetria e lejon">{noJudge ? number(result.scorecard.operational.modelCalls - result.scorecard.operational.replayedCalls) : "Të panjohura"}</Kpi>
          <Kpi label="Thirrjet e gjykuesit" detail={result.run.meta.judgeModel ?? "Pa gjykues të konfiguruar"}>{noJudge ? 0 : "Të panjohura"}</Kpi>
          <Kpi label="Riprovime" detail="Mungon shënimi i riprovës në artefakt">Të panjohura</Kpi>
          <Kpi label="Hyrje" detail={complete ? `${number(total.cached)} nga memoria e përkohshme` : "Evidenca është e paplotë"}>{complete ? number(total.input) : "E panjohur"}</Kpi>
          <Kpi label="Dalje" detail="Njësi teksti të thirrjeve të sistemit">{complete ? number(total.output) : "E panjohur"}</Kpi>
        </dl>
      </section>
      <section className={panel}><h2>Sipas modelit</h2>
        {!complete ? <p className={s.notice}>Evidenca e ruajtur është e paplotë për ndarjen sipas modelit.</p> : models.size ? <div className={s.scroll}><table className={s.table}>
          <thead><tr><th>Modeli</th><th>Thirrje</th><th>Hyrje</th><th>Nga memoria</th><th>Dalje</th><th>Kosto</th></tr></thead>
          <tbody>{[...models].map(([model, m]) => {
            const cost = modelCosts.get(model);
            return <tr key={model}><th scope="row">{model}</th><td>{number(m.calls)}</td><td>{number(m.input)}</td><td>{number(m.cached)}</td><td>{number(m.output)}</td><td>{usd(cost?.known ? cost.cost : null)}</td></tr>;
          })}</tbody>
        </table></div> : <p className={s.muted}>Pa thirrje te një model i vërtetë.</p>}
        <p className={s.muted}>Një kosto i atribuohet modelit kur përpjekja e ruajtur ka kosto dhe thirrjet e saj përdorën vetëm atë model.</p>
      </section>
      <div className={s.dual}>{([["Nënsistemi", subsystems], ["Skenari", scenarios]] as const).map(([name, group]) => <section className={panel} key={String(name)}><h2>Kostoja sipas {name === "Skenari" ? "skenarit" : "nënsistemit"}</h2>
        {complete ? <ul className={s.items}>{[...group].map(([id, amount]) => <li className={s.catalogRow} key={id}>
          {name === "Skenari" ? <Link href={scenarioHref(id, result.run.meta.id)}>{definitions.get(id)?.title ?? id}</Link> : <strong>{id}</strong>}
          <span>{usd(amount.known ? amount.cost : null)} · {amount.attempts} përpjekje</span>
        </li>)}</ul> : <p className={s.muted}>Evidenca është e paplotë.</p>}
      </section>)}</div>
      <p className={s.notice}>Buxheti i regjistruar në CLI {usd(result.run.meta.budget.maxCostUsd)}. Ky prag kontrollohet mes grupeve të përpjekjeve me çmime të njohura. Thirrjet e gjykuesit mbeten jashtë këtij kontrolli.</p>
    </>}
  </div>;
}
