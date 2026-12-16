/**
 * Deterministic measurement of the Assistant planner's first-call context under the candidates of
 * docs/research/business-assistant-intelligence-reuse-and-context-architecture.md §9 (README.md). Every size is read from
 * the production code that builds the request (the prompt, the operation registry, the reader catalog, the schema) and
 * serialized with JSON.stringify as askModel does. Only the request's dynamic tail is a fixture. No model, database or
 * network.
 *
 * The filter key is the package entitlement, which is what access.modules already is (loadDashboardProfile applies
 * allowed_business_modules; access-trace.eval.ts). Sections the owner hid never change what a candidate offers.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { OWNER_ASSISTANT_PROMPT } from "@/lib/business-assistant/service";
import { actions, proposalModelSchema } from "@/lib/business-assistant/model";
import { workflowEditorInstructions } from "@/lib/business-assistant/prompts";
import { readerCatalog } from "@/lib/business-assistant/readers";
import { READER_CONTRACTS, type ReaderSwitch } from "@/lib/business-assistant/reader-contracts";
import { assistantOperationCatalog } from "@/lib/actions/operations/catalog";
import { capabilityRegistry } from "@/lib/capabilities/registry";
import { automaticOnlyNodeKinds, emptyVisualGraph, nodeLabels, outputPorts } from "@/lib/workflows/visual/model";
import type { VisualNodeKind } from "@/lib/workflows/visual/types";
import { ALL, CONTEXT_SCENARIOS, OPERATIONAL_KINDS, type ContextScenario, type Profile } from "./scenarios";

export const CANDIDATES = ["A", "B", "C", "F", "B+F"] as const;
export type Candidate = typeof CANDIDATES[number];
const size = (value: unknown) => JSON.stringify(value).length;
/** The repo's own estimate (readers.ts tokensOf): characters ÷ 4. Not a tokenizer. */
export const tokensEstimate = (chars: number) => Math.ceil(chars / 4);

const LEGACY = ["product_create", "product_update", "service_create", "service_update", "knowledge_create", "knowledge_update", "agent_update"];
const FIRST_ATTEMPT_ACTIONS = actions.filter(action => !LEGACY.includes(action));

/** data.workflowAuthoring as plannerGuides builds it; its resetBehavior sentence is read from service.ts (not exported). */
function workflowAuthoring() {
  const source = readFileSync(path.resolve(__dirname, "../../src/lib/business-assistant/service.ts"), "utf8");
  const match = /resetBehavior: ("(?:[^"\\]|\\.)*")/.exec(source);
  if (!match) throw new Error("service.ts: resetBehavior not found; update the benchmark with plannerGuides");
  return {
    resetGraph: emptyVisualGraph(),
    nodePorts: Object.fromEntries((Object.keys(nodeLabels) as VisualNodeKind[]).filter(kind => !automaticOnlyNodeKinds.has(kind)).map(kind => [kind, outputPorts(kind)])),
    resetBehavior: JSON.parse(match[1]) as string,
  };
}

const SWITCHES = [...new Set(Object.values(READER_CONTRACTS).flatMap(c => {
  const contract = c as { switch?: ReaderSwitch; limitedWithout?: { switch: ReaderSwitch } };
  return [contract.switch, contract.limitedWithout?.switch];
}).filter((x): x is ReaderSwitch => Boolean(x)))];
const switchesOf = (state: Profile["switches"]) => state === "unverified" ? null : Object.fromEntries(SWITCHES.map(key => [key, state === "on"])) as Record<ReaderSwitch, boolean>;

type Reader = ReturnType<typeof readerCatalog>[number];
type Op = ReturnType<typeof assistantOperationCatalog>[number];

/** Where the tenant's own text sits in the instructions: "Enabled modules: … External catalog: …." */
function tenantLabel(prompt: string) {
  const start = prompt.indexOf("Enabled modules: "), endMark = "External catalog: ", end = prompt.indexOf(".", prompt.indexOf(endMark, start) + endMark.length) + 1;
  if (start < 0 || end <= start) throw new Error("prompt: tenant label not found; update the benchmark");
  return { start, end, text: prompt.slice(start, end) };
}

export function staticParts() {
  const ops = assistantOperationCatalog();
  const capabilityDefinitions = Object.values(capabilityRegistry).map(({ key, description }) => ({ key, description }));
  const tail = JSON.parse(readFileSync(path.resolve(__dirname, "request-tail.fixture.json"), "utf8")) as Record<string, unknown>;
  const editor = workflowEditorInstructions();
  if (!OWNER_ASSISTANT_PROMPT([...ALL], false).includes(editor)) throw new Error("prompt: workflow editor part not found; update the benchmark");
  return { ops, capabilityDefinitions, authoring: workflowAuthoring(), editor,
    // The first-call tail: the fixture plus "now" (an ISO time) as askModel adds it.
    dynamic: size({ ...tail, now: "2026-12-16T10:00:00.000Z" }),
    schema: size(proposalModelSchema(FIRST_ATTEMPT_ACTIONS, false, undefined)) };
}
type Parts = ReturnType<typeof staticParts>;

/** The instruction text a candidate sends. A/C/F keep today's order; B and B+F move the tenant label out (to the tenant
 * block); C/F/B+F drop the workflow editor part when workflows is not entitled (the server refuses drafts then), and
 * B+F moves it, when sent, after the cross-tenant prefix. */
function instructions(c: Candidate, entitled: readonly string[], parts: Parts) {
  const prompt = OWNER_ASSISTANT_PROMPT([...entitled], false), label = tenantLabel(prompt);
  const workflows = entitled.includes("workflows"), gated = c === "C" || c === "F" || c === "B+F";
  const noLabel = prompt.slice(0, label.start) + prompt.slice(label.end);
  // universal: the characters every business shares, whatever its entitlements (the module list differs by them).
  if (c === "A" || c === "C" || c === "F") {
    const text = gated && !workflows ? prompt.replace(parts.editor, "") : prompt;
    const universal = gated ? Math.min(label.start, prompt.indexOf(parts.editor)) : label.start;
    return { text, universal, tenantChars: label.text.length };
  }
  if (c === "B") return { text: noLabel, universal: noLabel.length, tenantChars: label.text.length };
  const base = noLabel.replace(parts.editor, "");
  return { text: base + (workflows ? parts.editor : ""), universal: base.length, tenantChars: label.text.length };
}

/** What a candidate offers for one business profile: full contracts, compact explanations, and the static part. */
export function surface(c: Candidate, profile: Profile, parts = staticParts()) {
  const entitled = profile.entitled;
  const readers = readerCatalog({ modules: [...entitled] }, switchesOf(profile.switches));
  const denied = new Set(profile.denied ?? []);
  const entitledOps = parts.ops.filter(o => entitled.includes(o.module));
  const notEntitled = parts.ops.filter(o => !entitled.includes(o.module));
  const available = readers.filter(r => !("off" in r));
  const off = readers.filter(r => "off" in r);
  const ins = instructions(c, entitled, parts);
  const capDefs = size(parts.capabilityDefinitions), authoring = size(parts.authoring), workflows = entitled.includes("workflows");
  const compactOp = (o: Op, reason: string) => ({ key: o.key, title: o.title, module: o.module, reason });
  const compactReader = (r: Reader) => ({ kind: r.kind, reason: (r as { off?: string }).off, ...("switch" in r ? { switch: (r as { switch?: string }).switch } : {}) });

  let fullOps: Op[], fullReaders: Reader[], compact: unknown[] = [], staticInput = 0, input: number;
  if (c === "A" || c === "B") {
    fullOps = parts.ops; fullReaders = readers;
    input = size(parts.ops) + capDefs + authoring + size(readers) + parts.dynamic;
    // B: the operation library, capability definitions, workflow authoring and the readers' contracts (without their
    // per-business states) are static and come first; states, records and the request follow.
    if (c === "B") staticInput = size(parts.ops) + capDefs + authoring + size(readers.map(r => ({ kind: r.kind, about: r.about, ...("args" in r ? { args: r.args } : {}) })));
  } else {
    // C: entitlement and switches only. F and B+F: also what a known permission refuses, and a compact list with reasons.
    const explain = c !== "C";
    fullOps = entitledOps.filter(o => !explain || !denied.has(o.key));
    fullReaders = available;
    if (explain) compact = [...notEntitled.map(o => compactOp(o, "not_entitled")), ...entitledOps.filter(o => denied.has(o.key)).map(o => compactOp(o, "not_permitted")), ...off.map(compactReader)];
    input = size(fullOps) + capDefs + (workflows ? authoring : 0) + size(fullReaders) + (explain ? size(compact) : 0) + parts.dynamic;
    if (c === "B+F") staticInput = capDefs;
  }
  return { instructions: ins, input, staticInput, fullOps: new Set(fullOps.map(o => o.key)), fullReaders: new Set(fullReaders.map(r => r.kind)),
    explainedOps: new Set(c === "A" || c === "B" || c === "C" ? [] : [...notEntitled.map(o => o.key), ...[...denied].filter(k => entitledOps.some(o => o.key === k))]),
    explainedReaders: new Set(c === "C" ? [] : off.map(r => r.kind)), offeredOffReaders: new Set(c === "A" || c === "B" ? off.map(r => r.kind) : []),
    availableOps: new Set(entitledOps.filter(o => !denied.has(o.key)).map(o => o.key)), availableReaders: new Set(available.map(r => r.kind)), readers };
}

export type Row = { scenario: string; category: string; candidate: Candidate; instructions: number; input: number; chars: number; tokens: number;
  /** Stable prefix shared by every business with the same entitlements and switch states (no tenant or request byte
   * before it). Today every business is entitled to every module, so this is every business with the same switches. */
  classPrefix: number;
  /** Stable prefix shared by every business whatever its entitlements and switches. */
  universalPrefix: number;
  availableNeeds: number; availableWithFullContract: number; unavailableNeeds: number; unavailableExplained: number;
  /** Needs offered as callable although unavailable (A/B: off readers keep their contracts; C: refused operations). */
  callableUnavailable: number;
  /** Searches the request would spend on a reader that answers unavailable when read (current semantics: each costs one). */
  chargedRefusals: number;
  extraModelCalls: number; safetyTextIntact: boolean };

/** The instruction text every candidate must keep unchanged: today's prompt without the tenant label and the editor part. */
function invariantText(entitled: readonly string[], parts: Parts) {
  const prompt = OWNER_ASSISTANT_PROMPT([...entitled], false), label = tenantLabel(prompt);
  return (prompt.slice(0, label.start) + prompt.slice(label.end)).replace(parts.editor, "");
}

export function measure(sc: ContextScenario, c: Candidate, parts = staticParts()): Row {
  const s = surface(c, sc.profile, parts);
  const allOps = new Set(parts.ops.map(o => o.key)), allReaders = new Set(s.readers.map(r => r.kind));
  const readerNeeds = sc.reads.filter(k => !OPERATIONAL_KINDS.has(k));
  for (const key of sc.operations) if (!allOps.has(key)) throw new Error(`${sc.id}: unknown operation ${key}`);
  for (const kind of readerNeeds) if (!allReaders.has(kind)) throw new Error(`${sc.id}: unknown reader ${kind}`);
  const opAvailable = sc.operations.filter(k => s.availableOps.has(k)), opUnavailable = sc.operations.filter(k => !s.availableOps.has(k));
  const rdAvailable = readerNeeds.filter(k => s.availableReaders.has(k)), rdUnavailable = readerNeeds.filter(k => !s.availableReaders.has(k));
  const text = s.instructions.text;
  const label = tenantLabel(OWNER_ASSISTANT_PROMPT([...sc.profile.entitled], false)).text;
  const stripped = text.replace(label, "").replace(parts.editor, "");
  const chars = text.length + (c === "B" || c === "B+F" ? s.instructions.tenantChars : 0) + s.input;
  return { scenario: sc.id, category: sc.category, candidate: c, instructions: text.length, input: s.input, chars, tokens: tokensEstimate(chars),
    // A, C, F: the input starts {"assistant":{"name":"…  (the business's own assistant name, then now): the class
    // prefix ends 22 characters into the input. B, B+F: every block before the tenant block (records, name, request).
    classPrefix: c === "B" || c === "B+F" ? chars - parts.dynamic : text.length + '{"assistant":{"name":"'.length,
    universalPrefix: s.instructions.universal + s.staticInput,
    availableNeeds: opAvailable.length + rdAvailable.length,
    availableWithFullContract: opAvailable.filter(k => s.fullOps.has(k)).length + rdAvailable.filter(k => s.fullReaders.has(k)).length,
    unavailableNeeds: opUnavailable.length + rdUnavailable.length,
    unavailableExplained: opUnavailable.filter(k => s.explainedOps.has(k)).length + rdUnavailable.filter(k => s.explainedReaders.has(k)).length,
    callableUnavailable: opUnavailable.filter(k => s.fullOps.has(k)).length + rdUnavailable.filter(k => s.offeredOffReaders.has(k)).length,
    chargedRefusals: readerNeeds.filter(k => (sc.profile.runtimeUnavailable ?? []).includes(k)).length,
    extraModelCalls: 0,
    safetyTextIntact: stripped === invariantText(sc.profile.entitled, parts) };
}

const median = (values: number[]) => { const s = [...values].sort((x, y) => x - y); return s[Math.floor((s.length - 1) / 2)]; };
export const GROUPS = { "today, switches off (26)": "today-off:", "today, switches on (26)": "today-on:", "access cases (11)": "" } as const;
const inGroup = (row: Row, prefix: string) => prefix ? row.scenario.startsWith(prefix) : !row.scenario.startsWith("today-");

export function summarize(parts = staticParts()) {
  const rows = CANDIDATES.flatMap(c => CONTEXT_SCENARIOS.map(sc => measure(sc, c, parts)));
  const sum = (r: Row[], k: keyof Row) => r.reduce((n, x) => n + (x[k] as number), 0);
  const summary = Object.fromEntries(Object.entries(GROUPS).map(([group, prefix]) => [group, Object.fromEntries(CANDIDATES.map(c => {
    const r = rows.filter(x => x.candidate === c && inGroup(x, prefix)), chars = r.map(x => x.chars);
    return [c, { medianChars: median(chars), minChars: Math.min(...chars), maxChars: Math.max(...chars), medianTokensEstimate: tokensEstimate(median(chars)),
      medianClassPrefix: median(r.map(x => x.classPrefix)), medianUniversalPrefix: median(r.map(x => x.universalPrefix)), availableWithFullContract: `${sum(r, "availableWithFullContract")}/${sum(r, "availableNeeds")}`,
      unavailableExplained: `${sum(r, "unavailableExplained")}/${sum(r, "unavailableNeeds")}`, callableUnavailable: sum(r, "callableUnavailable"),
      chargedRefusals: sum(r, "chargedRefusals"), extraModelCalls: sum(r, "extraModelCalls"), safetyTextIntact: r.every(x => x.safetyTextIntact) }];
  }))]));
  const all = OWNER_ASSISTANT_PROMPT([...ALL], false);
  return { summary, rows, parts: { instructionsAllModules: all.length, instructionsNoModules: OWNER_ASSISTANT_PROMPT([], false).length,
    tenantLabelAt: tenantLabel(all).start, workflowEditorAt: all.indexOf(parts.editor), workflowEditor: parts.editor.length,
    operationsFull: size(parts.ops), operations: parts.ops.length, capabilityDefinitions: size(parts.capabilityDefinitions), workflowAuthoring: size(parts.authoring),
    readersAllOn: size(readerCatalog({ modules: [...ALL] }, switchesOf("on"))), readersAllOff: size(readerCatalog({ modules: [...ALL] }, switchesOf("off"))),
    readersUnverified: size(readerCatalog({ modules: [...ALL] }, null)), requestTail: parts.dynamic, schemaFirstAttempt: parts.schema } };
}
