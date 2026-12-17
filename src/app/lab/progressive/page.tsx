import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { readFileSync } from "node:fs";
import path from "node:path";
import { isReadDataReader, withReadData, type ReadDataReader } from "@/lib/business-assistant/read-data";
import type { Dataset } from "@/lib/presentation/protocol";
import { ProgressiveLab } from "./lab";
import { labScenarios } from "./scenarios";
import { encodeEvent } from "@/lib/business-assistant/stream-protocol";

export const metadata: Metadata = { title: "Progressive data lab (sintetike)", robots: { index: false, follow: false } };

/** The reader a synthetic dataset names; one this code does not send (discovery) is offered as analytics, whose shapes
 * cover it, so the lab still shows how the section holds it. */
const readerOf = (d: Dataset): ReadDataReader => { const kind = d.provenance.reader.replace("assistant.reader.", ""); return isReadDataReader(kind) ? kind : "analytics"; };
type H1 = { units: { unit: string; surface: { data: Record<string, Dataset> } }[]; script: () => [number, string][] };

/**
 * Isolated check of progressive verified data on synthetic data only (Stage 1 closure, Part A of
 * docs/research/progressive-tool-results-stage2-spec.md): the waiting bubble fed by the H1 stream through the panel's
 * real reader, then the stored reply the server would build from the same units. Development only (a 404 in any
 * production build); it reads no business, calls no model, opens no connection and writes nothing.
 */
export default async function ProgressiveLabPage({ searchParams }: { searchParams: Promise<{ scenario?: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  // Stage 2a scenarios (scenarios.ts), made by the server's own builders; the default is Stage 1's H1 stream.
  const asked = (await searchParams).scenario;
  const all = labScenarios();
  const scenario = asked && Object.hasOwn(all, asked) ? all[asked] : undefined;
  if (asked && !scenario) notFound();
  if (scenario) return <ProgressiveLab frames={scenario.frames} end={scenario.end} skipped={scenario.skipped}
    message={scenario.final?.message ?? ""} blocks={scenario.final?.blocks ?? []} dispositions={scenario.final?.dispositions ?? {}} />;
  const window: Record<string, unknown> = {};
  new Function("window", "location", "console", readFileSync(path.join(process.cwd(), "e2e/progressive-data/h1-synthetic-stream.js"), "utf8"))(
    window, { hostname: "localhost" }, { info: () => {}, warn: () => {} });
  const h1 = window.__h1 as H1;
  const datasets = Object.assign({}, ...h1.units.map(u => u.surface.data)) as Record<string, Dataset>;
  const businessId = Object.values(datasets)[0].provenance.businessId;
  // The answer binds the first reading; the server's own finish rule places the rest in the supplementary section.
  const answer = { type: "surface", version: 2, root: "root", components: [{ id: "root", type: "stack", direction: "vertical", children: ["m"] },
    { id: "m", type: "metric", data: "syn_orders_count", delta: false }], data: { syn_orders_count: datasets.syn_orders_count } };
  const message = "SINTETIKE · Porositë e këtij muaji janë në kartën më poshtë.";
  const final = withReadData({ message, blocks: [answer] as never }, {
    units: h1.units.map(u => ({ kind: readerOf(datasets[u.unit.split(",")[0]]), ids: u.unit.split(","), at: 0 })), datasets, businessId, modelStarted: 1, language: "sq" });
  // H1 ends with an error so that a real panel never accepts it; here the stored reply is shown, so it ends as done.
  const frames = h1.script().map(([, frame]) => frame).filter(frame => !frame.startsWith("event: error")).join("")
    + encodeEvent({ type: "done", result: { message: final.reply.message } }, 99);
  return <ProgressiveLab frames={frames} end="done" skipped={[]} message={final.reply.message}
    blocks={final.reply.blocks ?? []} dispositions={final.outcome.dispositions} />;
}
