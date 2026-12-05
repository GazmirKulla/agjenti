import Link from "next/link";
import { compareRuns, type ScenarioComparison } from "@/lib/benchmark/compare";
import { scenarioHash, type Scenario } from "@/lib/benchmark/scenario";
import type { RunResult } from "@/lib/benchmark/run";
import { ROOT, attemptAnchor, type pairedSamples, pct, points, runHref } from "./presentation";
import { OutcomeBadge, when } from "./shared";
import { panel } from "./visuals";
import s from "./lab.module.css";

type Matches = ReturnType<typeof pairedSamples>;
type Requirement = Matches["requirements"][number];
type Direction = "up" | "down";

const scenarioDirection = ({ change }: ScenarioComparison): Direction | "same" =>
  change === "newly_passing" || change === "improved" ? "up"
    : change === "newly_failing" || change === "regressed" ? "down" : "same";

const evidenceHref = (runId: string, scenarioId: string, attempt: number) => `${runHref(runId)}#${attemptAnchor(scenarioId, attempt)}`;

function BeforeAfter({ label, base, head, count }: { label: string; base: number; head: number; count: number }) {
  return <div className={s.beforeAfter}>
    <div className={s.barLabel}><strong>{label}</strong><span>{count ? points((head - base) / count) : "Pa matur"}</span></div>
    {count > 0 && ([["Baza", base, "base"], ["Tani", head, "head"]] as const).map(([caption, value, series]) =>
      <div className={s.beforeAfterRow} key={series} data-pair-series={series}>
        <span>{caption}</span><div className={s.track} aria-hidden="true"><div className={s.fill} style={{ width: `${value / count * 100}%` }} /></div>
        <span>{value}/{count} · {pct(value / count)}</span>
      </div>)}
  </div>;
}

export function RunChanges({
  base, head, matches, scenarios, compact, showCompareLink = true,
}: {
  base: RunResult; head: RunResult; matches: Matches; scenarios: readonly Scenario[]; compact?: boolean; showCompareLink?: boolean;
}) {
  const pairedBase = matches.scenarios.map(([a]) => a);
  const pairedHead = matches.scenarios.map(([, b]) => b);
  const comparison = compareRuns({ ...base, attempts: pairedBase }, { ...head, attempts: pairedHead });
  const results = new Map(comparison.scenarios.map(row => [row.scenarioId, row]));
  const priorByScenario = new Map(base.attempts.map(a => [a.scenarioId, a]));
  const currentByScenario = new Map(head.attempts.map(a => [a.scenarioId, a]));
  const allIds = new Set([...priorByScenario.keys(), ...currentByScenario.keys()]);
  const unmatched = [...allIds].filter(id => !results.has(id));
  const definitions = new Map(scenarios.map(sc => [sc.id, sc]));
  const requirementLabels = new Map<string, Map<string, string>>();
  for (const id of results.keys()) {
    const sc = definitions.get(id);
    if (!sc || scenarioHash(sc) !== currentByScenario.get(id)?.scenarioHash) continue;
    requirementLabels.set(id, new Map(sc.turns.flatMap(t => [
      ...t.criteria.map(c => [c.id, c.statement] as const),
      ...t.checks.map(c => [c.id, c.note ?? c.id] as const),
    ])));
  }
  const requirementGroups = new Map<string, Record<Direction, Requirement[]>>();
  for (const req of matches.requirements) {
    if (req.base === req.head) continue;
    const group = requirementGroups.get(req.scenarioId) ?? { up: [], down: [] };
    group[req.head ? "up" : "down"].push(req);
    requirementGroups.set(req.scenarioId, group);
  }
  const segments = [
    { key: "down", label: "Regresion", count: comparison.scenarios.filter(row => scenarioDirection(row) === "down").length },
    { key: "up", label: "Përmirësim", count: comparison.scenarios.filter(row => scenarioDirection(row) === "up").length },
    { key: "same", label: "Rezultat i njëjtë", count: comparison.scenarios.filter(row => scenarioDirection(row) === "same").length },
    { key: "unmatched", label: "Pa çift të vlerësuar", count: unmatched.length },
  ] as const;
  const changedRequirements = matches.requirements.filter(req => req.base !== req.head);
  const recovered = changedRequirements.filter(req => req.head).length;
  const compareHref = `${ROOT}/compare?${new URLSearchParams({ a: base.meta.id, b: head.meta.id })}`;
  return <section className={panel} id="ndryshimet">
    <div className={s.sectionHead}>
      <div>
        <h2>{showCompareLink ? "Ndryshimet nga ekzekutimi i mëparshëm" : "Ndryshimet ndërmjet ekzekutimeve"}</h2>
        <p className={s.muted}>{head.meta.mode === "replay" ? "Riprodhim" : "Matje me model"} · Baza <Link href={runHref(base.meta.id)}>{when(base.meta.createdAt)}</Link> · {head.meta.tier}</p>
      </div>
      {showCompareLink && <Link className="btn" href={compareHref}>Hap krahasimin</Link>}
    </div>
    {base.meta.datasetVersion !== head.meta.datasetVersion &&
      <p className={s.muted}>Versioni i bibliotekës ndryshoi. Mostra e ekzekutuar ka të njëjtin hash.</p>}
    <div className={s.dual}>
      <figure className={s.changeFigure}>
        <figcaption>Kalueshmëria në provat me vendim në të dyja matjet</figcaption>
        <BeforeAfter label="Kërkesa" base={matches.requirements.filter(r => r.base).length} head={matches.requirements.filter(r => r.head).length} count={matches.requirements.length} />
        {changedRequirements.length > 0 && <p className={s.muted}>{recovered} kërkesa kaluan këtë herë · {changedRequirements.length - recovered} kërkesa dështuan këtë herë</p>}
        <BeforeAfter label="Përpjekje skenarësh" base={pairedBase.filter(a => a.outcome === "pass").length} head={pairedHead.filter(a => a.outcome === "pass").length} count={pairedHead.length} />
      </figure>
      <figure className={s.changeFigure}>
        <figcaption>Ndryshimet në {allIds.size} skenarë unikë</figcaption>
        {allIds.size > 0 && <div className={s.changeSegments} aria-hidden="true">{segments.filter(segment => segment.count > 0)
          .map(segment => <span key={segment.key} data-change={segment.key} style={{ flex: segment.count }} />)}</div>}
        <ul className={s.changeLegend}>{segments.map(({ key, label, count }) =>
          <li key={key}><span><i data-change={key} aria-hidden="true" />{label}</span><strong>{count}</strong></li>)}</ul>
      </figure>
    </div>
    {!matches.scenarios.length && <p className={s.notice}>Nuk ka përpjekje që morën vendim në të dyja matjet.</p>}
    {(["down", "up"] as const).map(direction => {
      const rows = comparison.scenarios.filter(row => scenarioDirection(row) === direction || requirementGroups.get(row.scenarioId)?.[direction].length)
        .sort((a, b) => Number(Boolean(requirementGroups.get(b.scenarioId)?.[direction].some(r => r.critical))) -
          Number(Boolean(requirementGroups.get(a.scenarioId)?.[direction].some(r => r.critical))));
      const limit = compact ? 3 : rows.length;
      if (!rows.length) return null;
      const improving = direction === "up";
      return <div key={direction} className={s.changeList}>
        <h3>{improving ? "Çfarë u përmirësua" : "Ku pati regresion"} · {rows.length}</h3>
        <ul className={s.items}>{rows.slice(0, limit).map(row => {
          const changed = requirementGroups.get(row.scenarioId)?.[direction] ?? [];
          const trial = changed[0]?.attempt ?? pairedHead.find(a => a.scenarioId === row.scenarioId)!.attempt;
          const total = row.head?.n ?? 0;
          return <li key={row.scenarioId}>
            <Link href={evidenceHref(head.meta.id, row.scenarioId, trial)}>{definitions.get(row.scenarioId)?.title ?? row.scenarioId}</Link>
            <span className={s.muted}> · {row.base?.passed}/{total} → {row.head?.passed}/{total} përpjekje</span>
            {changed.length > 0 && <ul className={s.requirementChanges}>{changed.map(req => <li key={`${req.attempt}/${req.turn}/${req.id}`}>
              {req.critical && <strong className={improving ? s.pass : s.fail}>Kritike</strong>}{" "}
              {requirementLabels.get(req.scenarioId)?.get(req.id) ?? req.id}
              {head.meta.repeats > 1 && <span className={s.muted}> · Përpjekja {req.attempt}</span>}
            </li>)}</ul>}
          </li>;
        })}</ul>
        {rows.length > limit && <Link href={`${runHref(head.meta.id)}#ndryshimet`}>Shih të gjitha ({rows.length})</Link>}
      </div>;
    })}
    {unmatched.length > 0 && !compact && <details className={s.disclosure}><summary>Pa çift të vlerësuar ({unmatched.length})</summary>
      <p className={s.muted}>Këta skenarë nuk hynë në krahasimin e kalueshmërisë. Këtu përfshihen gabimet, rezultatet pa vendim dhe skenarët pa provë të njëjtë në të dyja matjet.</p>
      <ul className={s.items}>{unmatched.map(id => {
        const prior = priorByScenario.get(id);
        const current = currentByScenario.get(id);
        return <li key={id}>{current ? <Link href={evidenceHref(head.meta.id, id, current.attempt)}>{definitions.get(id)?.title ?? id}</Link> : (definitions.get(id)?.title ?? id)}
          {" · "}{prior ? <OutcomeBadge outcome={prior.outcome} /> : "Mungon"} <span aria-hidden="true">→</span><span className="sr-only"> në </span> {current ? <OutcomeBadge outcome={current.outcome} /> : "Mungon"}</li>;
      })}</ul>
    </details>}
  </section>;
}

export function RunChangesUnavailable({ message }: { message?: string }) {
  return <section className={panel} id="ndryshimet">
    <h2>Ndryshimet nga ekzekutimi i mëparshëm</h2>
    <p className={s.muted}>{message ?? "Matje bazë. Grafiku i ndryshimeve shfaqet kur ka një ekzekutim të mëparshëm me të njëjtën mostër dhe konfigurim vlerësimi."}</p>
  </section>;
}
