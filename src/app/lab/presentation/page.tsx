import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { modelJsonSchema } from "@/lib/ai/model-schema";
import { parseBlocks } from "@/lib/business-assistant/blocks";
import { compositionContract, surfaceFromComposition } from "@/lib/presentation/composition";
import { LAB_ATTACKS, LAB_BUSINESS, LAB_COMPOSITION, LAB_DATA, LAB_ESCAPE, LAB_REPORT, LAB_SCENARIOS, LAB_V1_BLOCKS } from "@/lib/presentation/lab";
import { blockReply } from "@/lib/business-assistant/blocks";
import { orderReportSurface } from "@/lib/business-assistant/report-surface";
import { surfaceText } from "@/lib/presentation/text";
import { upcastBlocks } from "@/lib/presentation/upcast";
import { readSurface } from "@/lib/presentation/validate";
import { PresentationLab, type LabCase, type LabReplyCase } from "./lab";
import { answerContract, composedSurface } from "@/lib/presentation/composition";
import { LAB_OFFER, LAB_REPLIES } from "./lab-compositions";
import { INTERACTIVE_REPLIES, interactiveOffer, syntheticAnswers } from "./lab-interactive";
import { READINESS_REPLIES, RICH_REPLIES } from "./lab-rich";
import { integratedReplies } from "./lab-integrated";
import { ACTION_REPLIES, LAB_CALCULATIONS } from "./lab-actions";
import { formatOwnerReply } from "@/lib/business-assistant/format-reply";
import type { DataBlock } from "@/lib/business-assistant/blocks";

export const metadata: Metadata = { title: "Presentation lab (sintetike)", robots: { index: false, follow: false } };

/**
 * Isolated prototype of the presentation surface, on synthetic data only. It exists in development and is a 404 in
 * every production build; it reads no business, calls no model and writes nothing.
 */
export default async function PresentationLabPage({ searchParams }: { searchParams: Promise<{ case?: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const only = (await searchParams).case ?? null;
  const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
  const read = (key: string, title: string, note: string, raw: unknown): LabCase => {
    const result = readSurface(raw, LAB_BUSINESS);
    return result.ok ? { key, title, note, bytes: bytes(raw), surface: result.surface, text: surfaceText(result.surface) }
      : { key, title, note, bytes: bytes(raw), issues: result.issues };
  };
  const scenarios = LAB_SCENARIOS.map(s => read(s.key, s.title, s.note, s.surface));

  const contract = compositionContract(LAB_DATA);
  const parsed = contract.safeParse(LAB_COMPOSITION);
  const composed = parsed.success
    ? read("contract", "Kompozim në formën e kontratës së modelit", "Dalja e strukturuar që një model do të kthente (e shkruar me dorë: asnjë thirrje modeli). Lidhjet janë enum-e të të dhënave të ofruara.",
      surfaceFromComposition(parsed.data as typeof LAB_COMPOSITION, LAB_DATA))
    : { key: "contract", title: "Kompozim në formën e kontratës së modelit", note: "Kontrata e refuzoi.", bytes: 0, issues: [{ code: "contract_rejected" }] };
  const literal = contract.safeParse({ ...LAB_COMPOSITION, components: LAB_COMPOSITION.components.map(c => c.id === "m_orders" ? { ...c, data: 999999 } : c) }).success;

  const upcast = upcastBlocks(LAB_V1_BLOCKS, LAB_BUSINESS);
  const compatibility = {
    v1: LAB_V1_BLOCKS,
    upcast: upcast ? read("upcast", "Blloqet v1 si sipërfaqe v2", "I njëjti përmbajtje, e lexuar nga përshtatësi; ruajtja nuk ndryshon.", upcast) : null,
    // A surface stored next to v1 blocks is read; a refused one is left out and the message keeps its text.
    readsSurfaces: parseBlocks([...LAB_V1_BLOCKS, scenarios[0].surface ?? {}]).length === LAB_V1_BLOCKS.length + 1
      && parseBlocks([...LAB_V1_BLOCKS, LAB_ATTACKS[0].surface]).length === LAB_V1_BLOCKS.length,
  };
  // The Assistant's order report as it is stored and shown, built by the production function from synthetic data.
  const reportSurface = orderReportSurface(LAB_BUSINESS, LAB_REPORT, 30, "line");
  const assistant = reportSurface ? blockReply("Raporti i porosive për 30 ditët e fundit (të dhëna sintetike).", [reportSurface], LAB_BUSINESS) : null;
  const attacks = LAB_ATTACKS.map(a => {
    const result = readSurface(a.surface, LAB_BUSINESS);
    return { key: a.key, tries: a.tries, refused: !result.ok, codes: result.ok ? [] : result.issues.slice(0, 3).map(i => i.at ? `${i.code} @ ${i.at}` : i.code) };
  });
  // Phase 2: replies as the answer call returns them, through the production composition check, reply format and renderer.
  const replies: LabReplyCase[] = LAB_REPLIES.map(r => {
    const offer = r.offer ?? LAB_OFFER;
    const made = r.composition ? composedSurface(r.composition, offer, LAB_BUSINESS) : null;
    const sources: DataBlock[] = r.offer ? [{ type: "metrics", version: 1, title: "Burimet", items: [{ label: "1. Porosia #1060", value: null, note: "Fakt i verifikuar", href: "/b/lab/orders" }] }] : [];
    const reply = formatOwnerReply(r.message, [...(made?.ok ? [made.surface] : []), ...sources], LAB_BUSINESS);
    return { key: r.key, title: r.title, question: r.question, note: r.note, message: reply.message, blocks: reply.blocks ?? [],
      outcome: !r.composition ? "declined" : made!.ok ? "composed" : `rejected: ${made!.issues.map(i => i.code).join(", ")}` };
  });
  const answerSchemaBytes = bytes(modelJsonSchema(answerContract(LAB_OFFER)));
  // Phase 3: replies with controls, composed with the lab's synthetic query descriptors; answers precomputed here.
  const interactive = interactiveOffer();
  const interactiveReplies: LabReplyCase[] = INTERACTIVE_REPLIES.map(r => {
    const made = composedSurface(r.composition, interactive.offer, LAB_BUSINESS, t => t, interactive.queries);
    const reply = formatOwnerReply(r.message, made.ok ? [made.surface] : [], LAB_BUSINESS);
    return { key: r.key, title: r.title, question: r.question, note: r.note, message: reply.message, blocks: reply.blocks ?? [],
      outcome: made.ok ? "composed" : `rejected: ${made.issues.map(i => i.code).join(", ")}`, ...(r.failFirst ? { failFirst: true } : {}) };
  });
  // Phase 4a: rich components through the same production path; the stored form is read back as after a reload.
  // Then the integration cases: datasets built by the production adapters from reader-shaped output.
  const rich: LabReplyCase[] = [...RICH_REPLIES, ...READINESS_REPLIES, ...integratedReplies()].map(r => {
    const made = r.composition ? composedSurface(r.composition, r.offer!, LAB_BUSINESS, t => t, {}, "parts" in r ? r.parts as Record<string, string[]> : {}) : null;
    const reply = formatOwnerReply(r.message, made?.ok ? [made.surface] : [], LAB_BUSINESS);
    const stored = JSON.parse(JSON.stringify(reply)) as typeof reply;
    return { key: r.key, title: r.title, question: r.question, note: r.note, message: stored.message, blocks: stored.blocks ?? [],
      outcome: !made ? "declined" : made.ok ? "composed" : `rejected: ${made.issues.map(i => i.code).join(", ")}`, stored: true };
  });
  // Phase 4b: calculators and forms through the same production path; each case carries the mock adapter's script.
  const actions = ACTION_REPLIES.map(r => {
    const made = composedSurface(r.composition, r.offer, LAB_BUSINESS);
    const reply = formatOwnerReply(r.message, made.ok ? [made.surface] : [], LAB_BUSINESS);
    const stored = JSON.parse(JSON.stringify(reply)) as typeof reply;
    return { key: r.key, title: r.title, question: r.question, note: r.note, message: stored.message, blocks: stored.blocks ?? [],
      outcome: made.ok ? "composed" : `rejected: ${made.issues.map(i => i.code).join(", ")}`, stored: true, script: r.script,
      calculations: Object.fromEntries(Object.keys(r.offer).filter(k => k in LAB_CALCULATIONS).map(k => [k, LAB_CALCULATIONS[k] as unknown as Record<string, unknown>])) };
  });
  return <PresentationLab only={only} actions={actions} rich={rich} replies={replies} interactiveReplies={interactiveReplies} answers={syntheticAnswers()} answerSchemaBytes={answerSchemaBytes} assistant={assistant} scenarios={scenarios} composed={composed} compatibility={compatibility} attacks={attacks}
    escape={read("escape", "Prozë me markup", "Skripti dhe imazhi shfaqen si tekst.", LAB_ESCAPE)}
    contract={{ schemaBytes: bytes(modelJsonSchema(contract)), literalRejected: !literal }} />;
}
