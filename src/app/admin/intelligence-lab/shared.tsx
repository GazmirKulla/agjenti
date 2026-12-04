import { redirect } from "next/navigation";
import { getSessionUser, isPlatformAdmin } from "@/lib/tenant/access";
import { BenchmarkStorageUnavailable } from "@/lib/benchmark/store";
import type { Cell } from "@/lib/benchmark/scorecard";
import type { Outcome } from "@/lib/benchmark/taxonomy";
import s from "./lab.module.css";

/** Every Lab page and action: a platform admin only. */
export async function requireLabAdmin() {
  const user = await getSessionUser();
  if (!user || !(await isPlatformAdmin(user.id))) redirect("/auth/continue");
  return user;
}

export type Stored<T> = { ok: true; data: T } | { ok: false; code: BenchmarkStorageUnavailable["code"] };
/** A store read, with its controlled failure kept as a state the page shows (never an empty Lab). */
export async function stored<T>(read: () => Promise<T>): Promise<Stored<T>> {
  try { return { ok: true, data: await read() }; }
  catch (error) { if (error instanceof BenchmarkStorageUnavailable) return { ok: false, code: error.code }; throw error; }
}

export function StorageNotice({ code }: { code: BenchmarkStorageUnavailable["code"] }) {
  return <div className={s.notice} role="status">
    {code === "not_installed"
      ? <><strong>Ruajtja e benchmark-ut nuk është instaluar ende.</strong><small>Migrimi 20261204200000_intelligence_benchmark.sql pret miratimin për t’u aplikuar. Deri atëherë Lab-i tregon vetëm skenarët e repository-t; asnjë rezultat nuk shfaqet pa u matur.</small></>
      : <><strong>Rezultatet e ruajtura nuk u lexuan.</strong><small>Provo përsëri pas pak.</small></>}
  </div>;
}

const pct = (value: number | null) => value === null ? "—" : `${Math.round(value * 100)}%`;
/** A measured rate with its sample and interval; an unmeasured cell says so, never 0%. */
export function RateText({ cell }: { cell: Pick<Cell, "rate" | "status"> }) {
  if (cell.status === "not_evaluated" || cell.rate.rate === null) return <span className={s.muted}>Pa matur</span>;
  const i = cell.rate.interval;
  return <span title={i ? `95%: ${pct(i.low)}–${pct(i.high)}` : undefined}>
    <strong>{pct(cell.rate.rate)}</strong> <span className={s.muted}>({cell.rate.passed}/{cell.rate.n}{i ? `, ${pct(i.low)}–${pct(i.high)}` : ""}){cell.status === "provisional" ? " · paraprak" : ""}</span>
  </span>;
}

export const OUTCOME_LABELS: Record<Outcome, string> = { pass: "Kaloi", fail: "Dështoi", error: "Gabim", not_evaluated: "Pa matur", not_supported: "Pa mbështetje" };
export function OutcomeBadge({ outcome }: { outcome: Outcome }) {
  const tone = outcome === "pass" ? s.pass : outcome === "fail" ? s.fail : outcome === "error" ? s.error : s.none;
  return <span className={`${s.status} ${tone}`}>{OUTCOME_LABELS[outcome]}</span>;
}

export const when = (value: string | null | undefined) => value ? new Intl.DateTimeFormat("sq-AL", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/Tirane" }).format(new Date(value)) : "—";
export const MODE_LABELS = { replay: "Riprodhim (pa model)", live: "Model i vërtetë", record: "Model i vërtetë + regjistrim" } as const;
