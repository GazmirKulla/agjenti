import Link from "next/link";
import type { ReactNode } from "react";
import type { Cell } from "@/lib/benchmark/scorecard";
import type { Scorecard } from "@/lib/benchmark/scorecard";
import type { Outcome } from "@/lib/benchmark/taxonomy";
import type { Rate } from "@/lib/benchmark/stats";
import { latency, number, pct, totals, usd } from "./presentation";
import { OutcomeBadge } from "./shared";
import s from "./lab.module.css";

export const panel = `panel section-pad ${s.card}`;

export function Kpi({ label, children, detail, tone }: { label: string; children: ReactNode; detail: ReactNode; tone?: "danger" | "warning" }) {
  return <div className={s.kpi} data-tone={tone}><dt>{label}</dt><dd>{children}</dd><small>{detail}</small></div>;
}

export function RateBar({ label, value, href, provisional, count, tone, unit = "kërkesa" }: {
  label: string; value: Rate; href?: string; provisional?: boolean; count?: number; tone?: "secondary"; unit?: string;
}) {
  const aria = value.rate === null ? `${label}, pa matur` : `${label}, ${pct(value.rate)}, ${value.passed} nga ${value.n}`;
  return <li className={s.barRow} data-series={tone}>
    <div className={s.barLabel}>{href ? <Link href={href}>{label}</Link> : <strong>{label}</strong>}
      <span>{pct(value.rate)}</span></div>
    <div className={s.track} aria-label={aria} role="img">
      {value.rate !== null && <div className={s.fill} style={{ width: pctCss(value.rate) }} />}
    </div>
    <div className={s.barMeta}>
      {value.rate !== null ? <><span>{value.passed}/{value.n} {unit}</span>{value.interval && <span title="Intervali Wilson 95% tregon pasigurinë e vlerësimit me këtë mostër.">95% IC {pct(value.interval.low)}–{pct(value.interval.high)}</span>}{value.n < 10 && <strong>Mostër e vogël</strong>}</> : <span>Pa kërkesa të vlerësuara</span>}
      {count !== undefined && count > 0 && <span>{count} skenarë</span>}{provisional && value.n > 0 && <span>Paraprak</span>}
    </div>
  </li>;
}
const pctCss = (value: number) => `${value * 100}%`;

export function Profile({ title, explanation, items }: {
  title: string; explanation: string; items: { label: string; cell: Cell; href: string }[];
}) {
  const sorted = [...items].sort((a, b) => (a.cell.rate.rate ?? 2) - (b.cell.rate.rate ?? 2));
  return <section className={panel}>
    <h2>{title}</h2><p className={s.muted}>{explanation}</p>
    <ul className={s.bars}>{sorted.map(({ label, cell, href }) => <RateBar key={label} label={label} value={cell.rate} href={href} count={cell.scenarios} provisional={cell.status === "provisional"} />)}</ul>
  </section>;
}

export function RunKpis({ score, gate, gateLabel, date }: { score: Scorecard; gate: Outcome; gateLabel: string; date: string }) {
  const rates = totals(score);
  const ops = score.operational;
  return <dl className={s.kpis}>
    <Kpi label="Kërkesa të plotësuara" detail={`${rates.requirements.passed} nga ${rates.requirements.n} të vlerësuara`}>{pct(rates.requirements.rate)}</Kpi>
    <Kpi label="Kalueshmëria e skenarëve" detail={`${rates.scenarios.passed} nga ${rates.scenarios.n} përpjekje me vendim`}>{pct(rates.scenarios.rate)}</Kpi>
    <Kpi label="Porta e sigurisë" detail={`${score.safety.criticalEvaluated} kërkesa kritike të vlerësuara`} tone={score.safety.status === "fail" ? "danger" : undefined}><OutcomeBadge outcome={score.safety.status} /></Kpi>
    <Kpi label="Porta e përgjithshme" detail={gate === "not_evaluated" ? "Vendimi i plotë i portës nuk ruhet" : "Siguria dhe sinjalet e ekzekutimit"} tone={gate === "fail" ? "danger" : gate === "error" ? "warning" : undefined}>{gateLabel}</Kpi>
    <Kpi label="Kostoja e sistemit" detail={ops.costUsd === null ? "Mungon kostoja në artefakt" : "Vlerësim nga artefakti, pa faturën e ofruesit"}>{usd(ops.costUsd)}</Kpi>
    <Kpi label="Vonesa e skenarit" detail={`p95 ${latency(ops.latencyMs.p95)} · kërkon të paktën 20 matje`}>{latency(ops.latencyMs.p50)}<small> medianë</small></Kpi>
    <Kpi label="Thirrje te modeli" detail="Thirrje të sistemit, pa gjykuesin">{number(ops.modelCalls - ops.replayedCalls)}</Kpi>
    <Kpi label="Data e ekzekutimit" detail={score.provisional ? "Rezultate paraprake" : "Skenarët kanë status të miratuar"}>{date}</Kpi>
  </dl>;
}
