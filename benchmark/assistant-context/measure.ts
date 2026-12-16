/**
 * Deterministic measurement of the Assistant planner's first-call context under the architecture candidates of
 * docs/research/business-assistant-intelligence-reuse-and-context-architecture.md §9 (README.md). Every size is read from
 * the production code that builds the request (the prompt, the operation registry, the reader catalog, the schema), with
 * JSON.stringify as askModel serializes it. Only the request's dynamic tail is a fixture (request-tail.fixture.json: a
 * characterization input of the fixture business). No model, database or network.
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
import { moduleRegistry } from "@/lib/dashboard/modules/registry";
import { CONTEXT_SCENARIOS, OPERATIONAL_KINDS, type ContextScenario } from "./scenarios";

export const ARCHITECTURES = ["A", "B", "C", "D", "F"] as const;
export type Architecture = typeof ARCHITECTURES[number];
const ALL_MODULES = Object.keys(moduleRegistry);
const size = (value: unknown) => JSON.stringify(value).length;
/** The repo's own estimate (readers.ts tokensOf): characters ÷ 4. Not a tokenizer. */
export const tokensEstimate = (chars: number) => Math.ceil(chars / 4);

/** The actions askModel offers on a first attempt without repairs (service.ts: the legacy single-record actions are filtered). */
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

const switches = (on: boolean) => Object.fromEntries([...new Set(Object.values(READER_CONTRACTS)
  .flatMap(c => { const contract = c as { switch?: ReaderSwitch; limitedWithout?: { switch: ReaderSwitch } }; return [contract.switch, contract.limitedWithout?.switch]; })
  .filter((x): x is ReaderSwitch => Boolean(x)))].map(key => [key, on])) as Record<ReaderSwitch, boolean>;

type Reader = ReturnType<typeof readerCatalog>[number];
type Op = ReturnType<typeof assistantOperationCatalog>[number];
const compactOp = (o: Op) => ({ key: o.key, title: o.title, module: o.module });
const compactReader = (r: Reader) => ({ kind: r.kind, ...("off" in r ? { off: r.off } : {}) });

export function staticParts() {
  const ops = assistantOperationCatalog();
  const capabilityDefinitions = Object.values(capabilityRegistry).map(({ key, description }) => ({ key, description }));
  const tail = JSON.parse(readFileSync(path.resolve(__dirname, "request-tail.fixture.json"), "utf8")) as Record<string, unknown>;
  // The first-call tail: the fixture plus "now" (an ISO time, 24 characters) as askModel adds it.
  const dynamic = size({ ...tail, now: "2026-12-16T10:00:00.000Z" });
  return { ops, capabilityDefinitions, authoring: workflowAuthoring(), dynamic,
    schema: size(proposalModelSchema(FIRST_ATTEMPT_ACTIONS, false, undefined)), editor: workflowEditorInstructions().length };
}

export type Row = { scenario: string; category: string; architecture: Architecture; instructions: number; input: number; chars: number; tokens: number;
  fullOperations: boolean; fullReaders: boolean; discoverable: boolean; extraSteps: number };

/** One scenario under one architecture: what the first call carries and whether the scenario's needs are in it. */
export function measure(sc: ContextScenario, a: Architecture, parts = staticParts()): Row {
  const workflows = sc.modules.includes("workflows");
  const readers = readerCatalog({ modules: sc.modules }, switches(sc.switchesOn));
  const available = readers.filter(r => !("off" in r)), unavailable = readers.filter(r => "off" in r);
  const opsOn = parts.ops.filter(o => sc.modules.includes(o.module)), opsOff = parts.ops.filter(o => !sc.modules.includes(o.module));
  const prompt = OWNER_ASSISTANT_PROMPT(sc.modules, false).length;
  const capDefs = size(parts.capabilityDefinitions), authoring = size(parts.authoring);
  const full = a === "A" || a === "B";
  const filtered = a === "C" || a === "F";
  const instructions = filtered && !workflows ? prompt - parts.editor : prompt;
  const input =
    full ? size(parts.ops) + capDefs + authoring + size(readers) + parts.dynamic
    : a === "D" ? size(parts.ops.map(compactOp)) + capDefs + authoring + size(readers.map(compactReader)) + parts.dynamic
    : size(opsOn) + (a === "F" ? size(opsOff.map(compactOp)) : 0) + capDefs + (workflows ? authoring : 0)
      + size(available) + (a === "F" ? size(unavailable.map(compactReader)) : 0) + parts.dynamic;

  const opKeys = new Set(parts.ops.map(o => o.key)), onKeys = new Set(opsOn.map(o => o.key));
  const readerKinds = new Set(readers.map(r => r.kind)), availableKinds = new Set(available.map(r => r.kind));
  const contractOps = full ? opKeys : filtered ? onKeys : new Set<string>();
  const listedOps = a === "C" ? onKeys : opKeys;
  const contractReaders = full ? readerKinds : filtered ? availableKinds : new Set<string>();
  const listedReaders = a === "C" ? availableKinds : readerKinds;
  const readerNeeds = sc.reads.filter(kind => !OPERATIONAL_KINDS.has(kind));
  for (const key of sc.operations) if (!opKeys.has(key)) throw new Error(`${sc.id}: unknown operation ${key}`);
  for (const kind of readerNeeds) if (!readerKinds.has(kind)) throw new Error(`${sc.id}: unknown reader ${kind}`);
  // D: each needed contract that is available but not in the first call costs one more planner attempt (a model call).
  const extraSteps = a === "D" ? sc.operations.filter(k => onKeys.has(k)).length + readerNeeds.filter(k => availableKinds.has(k)).length : 0;
  return { scenario: sc.id, category: sc.category, architecture: a, instructions, input, chars: instructions + input, tokens: tokensEstimate(instructions + input),
    fullOperations: sc.operations.every(k => contractOps.has(k)), fullReaders: readerNeeds.every(k => contractReaders.has(k)),
    discoverable: sc.operations.every(k => listedOps.has(k)) && readerNeeds.every(k => listedReaders.has(k)), extraSteps };
}

/** The cross-tenant stable prefix of the first call, in characters: A ends where tenant text starts in the instructions;
 * B (static first) runs through every static block, reader contracts without their per-business states. */
export function stablePrefix(a: "A" | "B", parts = staticParts()) {
  const prompt = OWNER_ASSISTANT_PROMPT(ALL_MODULES, false);
  const tenantAt = prompt.indexOf("Enabled modules: ");
  if (a === "A") return tenantAt;
  const contracts = readerCatalog({ modules: ALL_MODULES }, switches(true)).map(r => ({ kind: r.kind, about: r.about, ...("args" in r ? { args: r.args } : {}) }));
  return tenantAt + size(parts.ops) + size(parts.capabilityDefinitions) + size(parts.authoring) + size(contracts);
}

const median = (values: number[]) => { const s = [...values].sort((x, y) => x - y); return s[Math.floor((s.length - 1) / 2)]; };

export function summarize(parts = staticParts()) {
  const rows = ARCHITECTURES.flatMap(a => CONTEXT_SCENARIOS.map(sc => measure(sc, a, parts)));
  const by = (a: Architecture) => rows.filter(r => r.architecture === a);
  const summary = Object.fromEntries(ARCHITECTURES.map(a => {
    const r = by(a), chars = r.map(x => x.chars);
    return [a, { medianChars: median(chars), minChars: Math.min(...chars), maxChars: Math.max(...chars), medianTokensEstimate: tokensEstimate(median(chars)),
      fullOperations: r.filter(x => x.fullOperations).length, fullReaders: r.filter(x => x.fullReaders).length,
      discoverable: r.filter(x => x.discoverable).length, extraSteps: r.reduce((n, x) => n + x.extraSteps, 0), scenarios: r.length }];
  })) as Record<Architecture, { medianChars: number; minChars: number; maxChars: number; medianTokensEstimate: number; fullOperations: number; fullReaders: number; discoverable: number; extraSteps: number; scenarios: number }>;
  return { summary, rows, stablePrefix: { A: stablePrefix("A", parts), B: stablePrefix("B", parts) },
    parts: { instructionsAllModules: OWNER_ASSISTANT_PROMPT(ALL_MODULES, false).length, instructionsNoModules: OWNER_ASSISTANT_PROMPT([], false).length,
      workflowEditor: parts.editor, operationsFull: size(parts.ops), operationsCompact: size(parts.ops.map(compactOp)), operations: parts.ops.length,
      capabilityDefinitions: size(parts.capabilityDefinitions), workflowAuthoring: size(parts.authoring), readersAllOn: size(readerCatalog({ modules: ALL_MODULES }, switches(true))),
      readersAllOff: size(readerCatalog({ modules: ALL_MODULES }, switches(false))), requestTail: parts.dynamic, schemaFirstAttempt: parts.schema } };
}
