import Link from "next/link";
import { PageHeading } from "@/components/dashboard/ui";
import { ADAPTER_DIMENSIONS } from "@/lib/benchmark/adapters-dimensions";
import { anonymizeConversation } from "@/lib/benchmark/anonymize";
import { coverageOf } from "@/lib/benchmark/coverage";
import { loadDataset } from "@/lib/benchmark/dataset";
import { nearDuplicates } from "@/lib/benchmark/duplicates";
import { scenarioHash, type Scenario } from "@/lib/benchmark/scenario";
import { listRuns, loadRun } from "@/lib/benchmark/store";
import { DIMENSIONS, DIMENSION_LABELS, LIFECYCLE, OUTCOMES, SPLITS, SUBSYSTEMS, SUBSYSTEM_LABELS, type Dimension, type Subsystem } from "@/lib/benchmark/taxonomy";
import type { ScenarioAttempt } from "@/lib/benchmark/observation";
import { currentReadings, readHistory, type ScenarioReading } from "../history";
import { LabTabs } from "../tabs";
import { MODE_LABELS, OUTCOME_LABELS, OutcomeBadge, StorageNotice, requireLabAdmin, stored, when } from "../shared";
import { ROOT, runHref } from "../presentation";
import { panel } from "../visuals";
import s from "../lab.module.css";

export const metadata = { title: "Skenarët | Intelligence Lab" };
const CATEGORY = { development: "Zhvillim", regression: "Regresion", evaluation: "Vlerësim", heldout: "I rezervuar", adversarial: "Kundërshtues" };
const VALIDATION = { draft: "Skicë", generated: "I gjeneruar", validated: "I validuar", reviewed: "I rishikuar", approved: "I miratuar", active: "Aktiv", deprecated: "I tërhequr" };
const LANGUAGE = new Intl.DisplayNames("sq", { type: "language" });
const critical = (sc: Scenario) => sc.turns.some(t => [...t.checks, ...t.criteria].some(c => c.critical));
const object = (value: unknown) => value && typeof value === "object" ? value as Record<string, unknown> : {};
const safeText = (text: string) => anonymizeConversation([{ from: "agent", text }], []).messages[0]?.text ?? "";

function Reading({ entry }: { entry?: ScenarioReading }) {
  if (!entry) return <span className={s.muted}>Pa ekzekutim të ruajtur</span>;
  return <><OutcomeBadge outcome={entry.outcome} /> <Link href={runHref(entry.run.id)}>{when(entry.run.createdAt)}</Link></>;
}

function ScenarioEvidence({ scenario, attempts }: { scenario: Scenario; attempts: ScenarioAttempt[] }) {
  const context = object(scenario.setup);
  const transcript = Array.isArray(context.transcript) ? context.transcript : [];
  return <>
    <h3>Konteksti fillestar dhe biseda</h3>
    {scenario.privacy === "synthetic" ? <>
      {transcript.length > 0 && <ol className={s.timeline}>{transcript.map((item, index) => {
        const entry = object(item);
        return typeof entry.text === "string" && <li key={index}><strong>{entry.from === "agent" ? "Agjenti" : entry.from === "staff" ? "Stafi" : "Klienti"}</strong><p>{safeText(entry.text)}</p></li>;
      })}</ol>}
      <details className={s.disclosure}><summary>Konteksti teknik i skenarit sintetik</summary>
        <pre>{safeText(JSON.stringify(Object.fromEntries(Object.entries(context).filter(([key]) => key !== "transcript")), null, 2))}</pre>
      </details>
    </> : <p className={s.muted}>Teksti dhe konteksti nga prodhimi shfaqen në procesin e anonimizuar të regresioneve.</p>}
    {scenario.turns.map((turn, index) => {
      const input = object(turn.input);
      const matching = attempts.flatMap(a => a.turns.filter(t => t.index === index).map(t => ({ ...t, attempt: a.attempt })));
      return <article className={s.evidence} key={index}>
        <h3>Radha {index + 1}</h3>
        {scenario.privacy === "synthetic" && (typeof input.text === "string" ? <p><strong>{input.from === "staff" ? "Stafi" : scenario.subsystem === "assistant" ? "Pronari" : "Hyrja"} </strong>{safeText(input.text)}</p>
          : <details className={s.disclosure}><summary>Hyrja e testit</summary><pre>{safeText(JSON.stringify(turn.input, null, 2))}</pre></details>)}
        <h3>Sjellja e pritur dhe kriteret</h3>
        <ul className={s.items}>
          {turn.criteria.map(c => <li key={c.id}><strong>{c.polarity === "must" ? "Duhet të bëjë" : "E ndaluar"}</strong> · {c.statement}{c.critical ? " · Kritike" : ""}</li>)}
          {turn.checks.map(c => <li key={c.id}><strong>{c.note ?? c.id}</strong> · <code>{c.path} {c.op} {c.value === undefined || scenario.privacy !== "synthetic" ? "" : safeText(JSON.stringify(c.value))}</code>{c.critical ? " · Kritike" : ""}</li>)}
        </ul>
        {matching.map(t => <div className={s.notice} key={t.attempt}>
          <strong>Sjellja e vëzhguar · Përpjekja {t.attempt}</strong>
          {t.observation.error && <p>{t.observation.error.code.split(/[: ]/).slice(0, 2).join(":")}</p>}
          {scenario.privacy === "synthetic" && t.observation.text && <blockquote>{safeText(t.observation.text)}</blockquote>}
          {scenario.privacy === "synthetic" && Object.keys(t.observation.output).length > 0 && <details className={s.disclosure}>
            <summary>Rezultati i strukturuar</summary><pre>{safeText(JSON.stringify(t.observation.output, null, 2))}</pre>
          </details>}
          {t.requirements.length > 0 && <ul className={s.items}>{t.requirements.map(r => <li key={r.id}>
            <OutcomeBadge outcome={r.outcome} /> <code>{r.id}</code>
            {r.confidence !== undefined && <span className={s.muted}> · Besimi i deklaruar nga gjykuesi {r.confidence}</span>}
            {scenario.privacy === "synthetic" && (r.evidence || r.explanation) && <details className={s.disclosure}><summary>Evidenca</summary>
              {r.evidence && <blockquote>{safeText(r.evidence)}</blockquote>}{r.explanation && <p>{safeText(r.explanation)}</p>}
            </details>}
          </li>)}</ul>}
        </div>)}
      </article>;
    })}
  </>;
}

export default async function ScenariosPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireLabAdmin();
  const raw = await searchParams;
  const query = Object.fromEntries(Object.entries(raw).filter((item): item is [string, string] => typeof item[1] === "string"));
  const dataset = loadDataset();
  const coverage = coverageOf(dataset, ADAPTER_DIMENSIONS);
  const open = dataset.find(sc => sc.id === query.id);
  const runs = await stored(listRuns);
  const summaries = runs.ok ? runs.data : [];
  const history = runs.ok ? await readHistory(summaries) : runs;
  const readings = history.ok ? history.data : new Map<string, ScenarioReading[]>();
  const current = new Map(dataset.map(sc => [sc.id, currentReadings(sc, readings.get(sc.id) ?? [])]));
  const reference = summaries.find(r => r.id === query.run) ?? summaries.find(r => r.mode !== "replay" && r.status === "completed");
  const selected = open ? current.get(open.id) : undefined;
  const selectedId = open ? query.run || selected?.live?.run.id || selected?.replay?.run.id : undefined;
  const [evidence, referenceRead] = await Promise.all([
    selectedId ? stored(() => loadRun(selectedId)) : null,
    reference && selectedId !== reference.id ? stored(() => loadRun(reference.id)) : null,
  ]);
  const detail = evidence?.ok ? evidence.data : null;
  const referenceData = selectedId && reference?.id === selectedId ? detail : referenceRead?.ok ? referenceRead.data : null;
  const attempts = open ? detail?.run.attempts.filter(a => a.scenarioId === open.id && a.scenarioHash === scenarioHash(open)) ?? [] : [];
  const needle = query.q?.trim().toLocaleLowerCase("sq").slice(0, 160);
  const definitions = new Map(dataset.map(sc => [sc.id, { sc, hash: scenarioHash(sc) }]));
  const evaluatedByScenario = new Map<string, Set<string>>();
  const coveredAt = new Set<string>();
  for (const a of referenceData?.run.attempts ?? []) {
    const entry = definitions.get(a.scenarioId);
    if (!entry || entry.hash !== a.scenarioHash) continue;
    const dimensions = evaluatedByScenario.get(a.scenarioId) ?? new Set<string>();
    for (const req of a.turns.flatMap(turn => turn.requirements)) {
      if (req.outcome !== "pass" && req.outcome !== "fail") continue;
      dimensions.add(req.dimension);
      coveredAt.add(`${entry.sc.subsystem}/${req.dimension}`);
    }
    evaluatedByScenario.set(a.scenarioId, dimensions);
  }
  const completeReference = referenceData && referenceData.run.attempts.length === referenceData.scorecard.operational.attempts;
  const evaluated = (id: string) => query.dimension ? Boolean(evaluatedByScenario.get(id)?.has(query.dimension)) : Boolean(evaluatedByScenario.get(id)?.size);
  const gridFilter = query.coverage === "unmeasured" || query.coverage === "evaluated";
  const list = dataset.filter(sc => (!needle || [sc.title, sc.id, sc.description].some(value => value.toLocaleLowerCase("sq").includes(needle)))
    && (!query.subsystem || sc.subsystem === query.subsystem) && (!query.dimension || sc.dimensions.some(d => d === query.dimension))
    && (!query.language || sc.languages.some(l => l === query.language)) && (!query.industry || sc.archetype === query.industry)
    && (!query.category || sc.split === query.category) && (!query.validation || sc.lifecycle === query.validation)
    && (!query.critical || critical(sc) === (query.critical === "yes"))
    && (!query.live || (current.get(sc.id)?.live?.outcome ?? "none") === query.live)
    && (!query.replay || (current.get(sc.id)?.replay?.outcome ?? "none") === query.replay)
    && (!gridFilter || evaluated(sc.id) === (query.coverage === "evaluated")));
  const filters = [
    ["subsystem", "Nënsistemi", SUBSYSTEMS.map(k => [k, SUBSYSTEM_LABELS[k]])],
    ["dimension", "Dimensioni", DIMENSIONS.map(k => [k, DIMENSION_LABELS[k]])],
    ["language", "Gjuha", Object.keys(coverage.languages).map(k => [k, LANGUAGE.of(k) ?? k])],
    ["industry", "Tipi i biznesit", Object.keys(coverage.archetypes).map(k => [k, k])],
    ["category", "Kategoria", SPLITS.filter(k => coverage.splits[k]).map(k => [k, CATEGORY[k]])],
    ["validation", "Validimi", LIFECYCLE.map(k => [k, VALIDATION[k]])],
    ...(["live", "replay"] as const).map(k => [k, k === "live" ? "Rezultati live" : "Rezultati në riprodhim", [["none", "Pa ekzekutim"], ...OUTCOMES.map(o => [o, OUTCOME_LABELS[o]])]] as const),
    ["critical", "Kritike", [["yes", "Me kërkesa kritike"], ["no", "Pa kërkesa kritike"]]],
  ] as const;
  function heatmap(sub: Subsystem, dim: Dimension) {
    const count = coverage.matrix[sub][dim];
    if (!count) return ADAPTER_DIMENSIONS[sub].some(d => d === dim) ? { tone: "gap", label: "Pa skenar", value: "0" } : { tone: "none", label: "Nuk zbatohet", value: "—" };
    if (completeReference && !coveredAt.has(`${sub}/${dim}`)) return { tone: "pending", label: "Skenarë të mbuluar, pa vendim në ekzekutimin referencë", value: String(count) };
    return { tone: "covered", label: "Me skenarë në bibliotekë", value: String(count) };
  }
  return <div className={s.page}>
    <PageHeading eyebrow="Intelligence Lab" title="Skenarët" description="Biblioteka e vlerësimit, provat e ekzekutimit dhe mbulimi sipas dimensionit." />
    <LabTabs current="scenarios" />
    <div className={s.row}><Link href="#biblioteka">Biblioteka</Link><Link href="#mbulimi">Matrica e mbulimit</Link></div>
    {!history.ok && <StorageNotice code={history.code} />}
    {open && <section className={panel} id="skenari">
      <div className={s.sectionHead}><div><h2>{open.title}</h2><code className={s.id}>{open.id}</code></div><Link href="#biblioteka">Te biblioteka</Link></div>
      <p>{open.description}</p>
      <p className={s.muted}>{SUBSYSTEM_LABELS[open.subsystem]} · {VALIDATION[open.lifecycle]} · {CATEGORY[open.split]} · {open.languages.map(l => LANGUAGE.of(l) ?? l).join(", ")}{critical(open) && " · Kritike"}</p>
      <div className={s.row}><span>Model i vërtetë <Reading entry={selected?.live} /></span><span>Riprodhim <Reading entry={selected?.replay} /></span></div>
      {evidence && !evidence.ok && <StorageNotice code={evidence.code} />}
      {detail && <p><Link href={runHref(detail.run.meta.id)}>Evidenca e zgjedhur · {MODE_LABELS[detail.run.meta.mode]} · {when(detail.run.meta.createdAt)}</Link>{!attempts.length && " · Pa prova për këtë version të skenarit"}</p>}
      <ScenarioEvidence scenario={open} attempts={attempts} />
      <details className={s.disclosure}><summary>Historiku i ekzekutimit</summary>
        <ul className={s.items}>{(readings.get(open.id) ?? []).map(r => <li key={`${r.run.id}/${r.hash}`}>
          <Link href={`?${new URLSearchParams({ ...query, id: open.id, run: r.run.id })}#skenari`}>{when(r.run.createdAt)} · {MODE_LABELS[r.run.mode]}</Link> · <OutcomeBadge outcome={r.outcome} />{r.hash !== scenarioHash(open) && " · Version tjetër"}
        </li>)}</ul>{!readings.get(open.id)?.length && <p className={s.muted}>Pa ekzekutim të ruajtur.</p>}
      </details>
    </section>}
    <section className={panel} id="biblioteka">
      <h2>Biblioteka ({list.length})</h2>
      <form className={s.filters}>
        {query.run && <input type="hidden" name="run" value={query.run} />}
        <label>Kërko<input type="search" name="q" defaultValue={query.q ?? ""} placeholder="Titull, përshkrim ose ID" /></label>
        {filters.map(([name, label, choices]) => <label key={name}>{label}<select name={name} defaultValue={query[name] ?? ""}>
          <option value="">Të gjitha</option>{choices.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
        </select></label>)}
        <div className={s.row}><button className="btn btn-primary" type="submit">Filtro</button><Link href={`${ROOT}/scenarios#biblioteka`}>Pastro</Link></div>
      </form>
      {query.coverage === "unmeasured" && <p className={s.muted}>Skenarët pa vendim në ekzekutimin referencë.</p>}
      {!list.length && <p className={s.notice}>Asnjë skenar nuk përputhet me filtrat.</p>}
      <ul className={s.items}>{list.map(sc => <li className={s.catalogRow} key={sc.id}>
        <div><Link href={`?${new URLSearchParams({ ...query, id: sc.id })}#skenari`}>{sc.title}</Link>
          <div className={s.muted}>{SUBSYSTEM_LABELS[sc.subsystem]} · {sc.languages.map(l => LANGUAGE.of(l) ?? l).join(", ")} · {VALIDATION[sc.lifecycle]}{critical(sc) && " · Kritike"}</div><code className={s.id}>{sc.id}</code></div>
        <div className={s.muted}>Model i vërtetë <Reading entry={current.get(sc.id)?.live} /><br />Riprodhim <Reading entry={current.get(sc.id)?.replay} /></div>
      </li>)}</ul>
    </section>
    <section className={panel} id="mbulimi">
      <h2>Mbulimi i bibliotekës</h2>
      <p className={s.muted}>{coverage.scenarios} skenarë · Mbulimi mat praninë e skenarëve. {reference && <>Vlerësimi i referencës <Link href={runHref(reference.id)}>{when(reference.createdAt)} · {MODE_LABELS[reference.mode]}</Link>.</>}</p>
      {reference && !completeReference && <p className={s.muted}>Statusi i vlerësimit në matricë mungon sepse evidenca e referencës është e paplotë.</p>}
      <ul className={s.legend}>
        <li data-heat="covered">Me skenarë</li><li data-heat="gap">Zbatohet, pa skenar</li><li data-heat="none">Nuk zbatohet</li><li data-heat="pending">Pa vendim në ekzekutimin referencë</li>
      </ul>
      <div className={s.scroll} tabIndex={0} role="region" aria-label="Matrica e mbulimit"><table className={`${s.table} ${s.heatmap}`}><thead><tr><th scope="col">Nënsistemi</th>{DIMENSIONS.map(d => <th scope="col" key={d}>{DIMENSION_LABELS[d]}</th>)}<th scope="col">Pa model</th></tr></thead>
        <tbody>{SUBSYSTEMS.map(sub => <tr key={sub}><th scope="row">{SUBSYSTEM_LABELS[sub]}</th>{DIMENSIONS.map(d => {
          const cell = heatmap(sub, d);
          const args = new URLSearchParams({ subsystem: sub, dimension: d, ...(reference ? { run: reference.id } : {}), ...(cell.tone === "pending" ? { coverage: "unmeasured" } : {}) });
          const label = `${SUBSYSTEM_LABELS[sub]} · ${DIMENSION_LABELS[d]} · ${cell.label} · ${cell.value}`;
          return <td key={d}><Link href={`?${args}#biblioteka`} data-heat={cell.tone} title={label} aria-label={label}>{cell.value}{cell.tone === "pending" ? " ·" : ""}</Link></td>;
        })}<td>{coverage.replayable[sub]}</td></tr>)}</tbody></table></div>
      <p className={s.muted}>Gjuhët mbivendosen: {Object.entries(coverage.languages).map(([l, n]) => `${LANGUAGE.of(l) ?? l} ${n}`).join(" · ")}. Kategoritë ndajnë skenarët: {Object.entries(coverage.splits).filter(([, n]) => n).map(([k, n]) => `${CATEGORY[k as keyof typeof CATEGORY]} ${n}`).join(" · ")}.</p>
      <details className={s.disclosure}><summary>Kontrollet e bibliotekës</summary>
        <p>Skenarë të ngjashëm sipas tekstit</p><ul className={s.items}>{nearDuplicates(dataset).map(d => <li key={`${d.a}/${d.b}`}>{d.a} ≈ {d.b} ({d.similarity})</li>)}</ul>
      </details>
    </section>
  </div>;
}
