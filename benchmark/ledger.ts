import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { costOf, loadPrices, type PriceTable } from "./prices";

/**
 * The research ledger: every paid model call any benchmark harness makes (system, judge, retries, failed requests,
 * scenario generation) is appended here, one JSON line per call, and checked against cumulative limits BEFORE the
 * call is sent. It hooks the benchmark transport (host/transport.ts), the one door every harness's model calls pass.
 *
 * Active only when AIB_LEDGER names the ledger file. Then a live call also needs:
 *   AIB_EXPERIMENT   the experiment label (E0, E1, E6, ...)
 *   AIB_PHASE        the approved spending phase (e.g. "initial"); AIB_PHASE_LIMIT_USD caps that phase
 *   AIB_LEDGER_LIMIT_USD   the absolute cumulative cap over every phase
 * A call is refused when the ledger total plus a conservative estimate of the call would pass either cap, when the
 * model has no price, or when a label is missing. A call that fails still lands in the ledger with what it cost.
 */
export type LedgerEntry = {
  at: string; experiment: string; phase: string; kind: "system" | "judge" | "generation";
  model: string; format: string; ok: boolean; inputTokens: number; cachedTokens: number; outputTokens: number; usd: number;
};
export class LedgerRefused extends Error { constructor(reason: string) { super(`ledger_refused: ${reason}`); } }

const JUDGE_FORMATS = new Set(["aib_judgement"]);
const GENERATION_FORMATS = new Set(["aib_variations"]);
export const kindOf = (format: string): LedgerEntry["kind"] => JUDGE_FORMATS.has(format) ? "judge" : GENERATION_FORMATS.has(format) ? "generation" : "system";

export function readLedger(file: string): LedgerEntry[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line) as LedgerEntry);
}

export type LedgerTotals = { usd: number; calls: number; byExperiment: Record<string, { usd: number; calls: number; failed: number; byKind: Record<string, number> }>; byPhase: Record<string, number> };
export function totalsOf(entries: readonly LedgerEntry[]): LedgerTotals {
  const totals: LedgerTotals = { usd: 0, calls: 0, byExperiment: {}, byPhase: {} };
  for (const e of entries) {
    totals.usd += e.usd; totals.calls++;
    const x = totals.byExperiment[e.experiment] ??= { usd: 0, calls: 0, failed: 0, byKind: {} };
    x.usd += e.usd; x.calls++; if (!e.ok) x.failed++;
    x.byKind[e.kind] = (x.byKind[e.kind] ?? 0) + e.usd;
    totals.byPhase[e.phase] = (totals.byPhase[e.phase] ?? 0) + e.usd;
  }
  return totals;
}

/** A conservative cost of one request before it is sent: every input character as a token, the full output allowance. */
export function estimateRequest(model: string, body: { input?: unknown; instructions?: unknown; max_output_tokens?: unknown }, prices: PriceTable): number | null {
  const price = prices[model] ?? prices[model.replace(/-\d{4}-\d{2}-\d{2}$/, "")];
  if (!price) return null;
  const chars = JSON.stringify(body.input ?? "").length + String(body.instructions ?? "").length;
  const out = typeof body.max_output_tokens === "number" ? body.max_output_tokens : 4000;
  return (chars * price.input + out * price.output) / 1e6;
}

type Config = { file: string; experiment: string; phase: string; phaseLimit: number; totalLimit: number; prices: PriceTable };
function config(): Config | null {
  const file = process.env.AIB_LEDGER?.trim();
  if (!file) return null;
  const experiment = process.env.AIB_EXPERIMENT?.trim() ?? "", phase = process.env.AIB_PHASE?.trim() ?? "";
  const phaseLimit = Number(process.env.AIB_PHASE_LIMIT_USD), totalLimit = Number(process.env.AIB_LEDGER_LIMIT_USD);
  return { file: path.resolve(file), experiment, phase, phaseLimit, totalLimit, prices: loadPrices() };
}

let cache: { file: string; entries: LedgerEntry[] } | null = null;
const entriesOf = (file: string) => (cache?.file === file ? cache.entries : (cache = { file, entries: readLedger(file) }).entries);

/** Called before a live request. Throws LedgerRefused when the call must not be sent. No-op without AIB_LEDGER. */
export function reserveCall(model: string, body: Parameters<typeof estimateRequest>[1]): void {
  const c = config();
  if (!c) return;
  if (!c.experiment || !c.phase) throw new LedgerRefused("AIB_EXPERIMENT and AIB_PHASE are required");
  if (!(c.phaseLimit > 0) || !(c.totalLimit > 0)) throw new LedgerRefused("AIB_PHASE_LIMIT_USD and AIB_LEDGER_LIMIT_USD are required");
  const estimate = estimateRequest(model, body, c.prices);
  if (estimate === null) throw new LedgerRefused(`no price for ${model}`);
  const totals = totalsOf(entriesOf(c.file));
  if (totals.usd + estimate > c.totalLimit) throw new LedgerRefused(`cumulative ${totals.usd.toFixed(4)} + ${estimate.toFixed(4)} > ${c.totalLimit}`);
  const phase = totals.byPhase[c.phase] ?? 0;
  if (phase + estimate > c.phaseLimit) throw new LedgerRefused(`phase ${c.phase} ${phase.toFixed(4)} + ${estimate.toFixed(4)} > ${c.phaseLimit}`);
}

/** Called after a live request, whatever its result. */
export function recordCall(call: { model: string; format: string; ok: boolean; inputTokens: number; cachedTokens: number; outputTokens: number }): void {
  const c = config();
  if (!c) return;
  const usd = costOf([{ ...call, role: "unknown", latencyMs: 0, replayed: false } as never], c.prices) ?? 0;
  const entry: LedgerEntry = { at: new Date().toISOString(), experiment: c.experiment, phase: c.phase, kind: kindOf(call.format), model: call.model,
    format: call.format, ok: call.ok, inputTokens: call.inputTokens, cachedTokens: call.cachedTokens, outputTokens: call.outputTokens, usd };
  mkdirSync(path.dirname(c.file), { recursive: true });
  appendFileSync(c.file, JSON.stringify(entry) + "\n");
  entriesOf(c.file).push(entry);
}
