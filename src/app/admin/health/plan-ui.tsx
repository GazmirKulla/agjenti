import type { ReactNode } from "react";
import s from "./health.module.css";
import m from "./mesimi/learning.module.css";

/** Shared building blocks of the written plans under Shëndeti i Agjentit (Agjenti që mëson, Diçka shkoi keq). */
export type PlanStatus = "po" | "pjes" | "jo";
const statusLabel: Record<PlanStatus, string> = { po: "Po", pjes: "Pjesërisht", jo: "Jo" };

export const Status = ({ status, label }: { status: PlanStatus; label?: string }) =>
  <span className={`${s.status} ${s[status]}`}>{label ?? statusLabel[status]}</span>;

export function Section({ id, title, intro, children }: { id: string; title: string; intro?: ReactNode; children?: ReactNode }) {
  return <section className={`panel section-pad ${m.section}`} aria-labelledby={id}>
    <h2 id={id}>{title}</h2>
    {intro && <p className="muted-copy">{intro}</p>}
    {children}
  </section>;
}

export function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return <div className="table-scroll">
    <table className={`data-table ${m.table}`}>
      <thead><tr>{head.map(h => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}</tbody>
    </table>
  </div>;
}

export function Lanes({ lanes }: { lanes: { title: ReactNode; tone: "success" | "warning" | "accent"; items: ReactNode[] }[] }) {
  return <div className={m.lanes}>
    {lanes.map((lane, i) => <div key={i} className={`${m.lane} ${m[lane.tone]}`}>
      <h3>{lane.title}</h3>
      <ul>{lane.items.map((item, j) => <li key={j}>{item}</li>)}</ul>
    </div>)}
  </div>;
}

export const Note = ({ title, tone = "accent", children }: { title: string; tone?: "accent" | "warning"; children: ReactNode }) =>
  <div className={`${m.note} ${m[tone]}`} role="note"><strong>{title}</strong><p>{children}</p></div>;

export type Phase = { label: string; title: string; area: string; changes: ReactNode[]; accept?: ReactNode[] };
export function Phases({ phases }: { phases: Phase[] }) {
  return <div className={m.phases}>
    {phases.map((phase, i) => <details key={phase.label} className={m.phase} open={i === 0}>
      <summary><span className={m.phaseLabel}>{phase.label}</span><strong>{phase.title}</strong><small>{phase.area}</small></summary>
      <div className={m.phaseBody}>
        <div><h4>Çfarë ndryshon</h4><ul>{phase.changes.map((c, j) => <li key={j}>{c}</li>)}</ul></div>
        {phase.accept && <div><h4>Kriteret e pranimit</h4><ul>{phase.accept.map((c, j) => <li key={j}>{c}</li>)}</ul></div>}
      </div>
    </details>)}
  </div>;
}
