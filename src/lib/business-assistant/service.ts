import { Temporal } from "temporal-polyfill";
import { businessClock } from "./analytics/periods";
import { containsAuthoredContent } from "./context-content";
import { withOutcome } from "@/lib/actions/operations/outcome";
import { prompt } from "@/lib/ai/prompts/files";
import { settingsContext } from "@/lib/settings/store";
import { OperationError } from "@/lib/actions/operations/error";
import { markPossibleEffect, possibleEffect } from "@/lib/tracking/assistant-request";
import { timed, timingOf } from "./turn-timing";
import { applyRequestedWorkflow } from "./workflow-apply";
import { assertEnabled, openTicket, type Access, type Ticket } from "./ticket";
import { configurationInstructions, workflowPlanningContract, automationInstructions, actionPlanInstructions, workflowEditorInstructions as baseWorkflowInstructions } from "./prompts";
import { ConfigurationClarification, reviewConfigurationRequest } from "./configuration-review";
import { parseConfigurationSteps } from "@/lib/actions/operations/configuration-policy";
import { prepareConfigurationPlan, executeConfigurationPlan, loadConfigurationPlan, renewConfigurationPlan, type ConfigurationPlan } from "@/lib/actions/operations/plans";
import { prepareOperationPlan, resumeOperationPlan, executeOperationPlan, type PreparedPlan } from "@/lib/actions/operations/plans";
import { isOperationalSearch, OPERATIONAL_SEARCH_FIELDS, searchOperations } from "@/lib/actions/operations/search";
import { operationCatalog, type OperationKey, assistantOperationCatalog } from "@/lib/actions/operations/catalog";
import { prepareOperation, executeOperation, type PreparedOperation } from "@/lib/actions/operations/service";
import { requireActionAccess } from "@/lib/actions/access";
import { observeAgentEffect, requireAgentConfigurationAccess } from "@/lib/agents/configuration";
import { configurationEffectMessage, type AgentConfigurationEffect } from "@/lib/agents/configuration-contract";
import { defaultPersonalAssistantName, readPersonalAssistantName } from "./identity";
import { modelPlanContext, type PlanningPreferences, type RecoverablePlan } from "./persistence-model";
import { openImportSource } from "@/lib/products/import-service";
import { importFields, type ImportField, type ImportSource } from "@/lib/products/import-model";
import type { AssistantMaterial } from "./materials";
import { loadAssistantWorkflow, prepareWorkflow, executeWorkflow, simulateAutomation } from "./workflow-service";
import { buildAutomationProposal, automationMessage, type AutomationProposal } from "./automation-proposal";
import { summarizeWorkflowChanges } from "./semantic-summary";
import { toActionPlan, type ActionPlan } from "./action-plan";
import { callFailureKind, failureKindOf, isHarmlessRestriction, restrictionCode, withFailureKind } from "./failure-kind";
import { failureCode } from "@/lib/tracking/failure";
import { stageOf } from "./failure-stage";
import { PLANNER_CACHE_SETTINGS, reconcilePlannerCalls, recordCall, type PlannerCall } from "./planner-calls";
/** Prompt text: prompts/asistenti/pjeset/workflow-rregullat (bashkë me pjesët e workflow-t).md */
export const workflowInstructions = () => `${workflowPlanningContract()} ${automationInstructions()} ${baseWorkflowInstructions()} ${actionPlanInstructions()} ${prompt("asistenti/pjeset/workflow-rregullat")}`;

/** Prompt text: prompts/asistenti/prompti-kryesor.md */
export const OWNER_ASSISTANT_PROMPT = (modules: string[], external: boolean) => prompt("asistenti/prompti-kryesor", { konfigurimi: configurationInstructions(), workflow: workflowInstructions(), fushat: JSON.stringify(fields), modulet: modules.join(","), katalogu_i_jashtem: String(external) });
import { applyWorkflowOperations, workflowProblems, WorkflowProposalError, type WorkflowCard } from "./workflow";
import { automaticOnlyNodeKinds, emptyVisualGraph, nodeLabels, outputPorts, validateVisualGraph } from "@/lib/workflows/visual/model";
import type { VisualNodeKind } from "@/lib/workflows/visual/types";
import { parseUIContext, type AssistantUIContext } from "./context";
import { catalogEntry, describeProducts, loadProductSetup, productSchema, readVariantOptions, scanCatalog, unknownProductSetup, withEffectivePrice, type ProductSetup } from "./product-fields";
import { parseProductQuery, queryFields, runProductQuery } from "./product-query";
import { searchBlocks } from "./search-blocks";
import { openConversationForm } from "./conversation-form";
import { appOrigin } from "@/lib/auth/app-origin";
import { MAX_BLOCKS, PREFERRED_BLOCKS, narrativeFits, narrativeProseLength, storableBlocks, type DataBlock, type MessageBlock } from "./blocks";
import { formatOwnerReply, replySummary, shownSummary } from "./format-reply";
import { allowed, dispositionCounts, eligibility, emitUnit, isReadDataReader, unitsOf, withReadData, type ReadResult, type ReadUnit } from "./read-data";
import { streamedPlannerCall, type PlannerStreamRecord } from "./planner-stream";
import OpenAI from "@/lib/ai/openai";
import type { ResponseCreateParamsNonStreaming } from "openai/resources/responses/responses";
import { randomUUID } from "node:crypto";
import { createServiceSupabase } from "@/lib/supabase/service";
import { customProcessRefusal } from "./custom-process-policy";
import { assistantCapability, proposalOperationKey, trackAssistantExecution, trackAssistantPreparation } from "@/lib/tracking/assistant-events";
import { encryptSecret } from "@/lib/crypto/tokens";
import { modelFor } from "@/lib/ai/model-roles";
import { assessBusinessCapabilities, summarizeCapabilityAssessments } from "@/lib/capabilities/assessment";
import { capabilityRegistry } from "@/lib/capabilities/registry";
import {
  availableSlots,
  persistBooking,
  bookingColumns,
} from "@/lib/calendar/service";
import { defaultSettings, zonedParts } from "@/lib/calendar/model";
import { serviceColumns } from "@/lib/services/model";
import { atStage } from "./failure-stage";
import { isReaderKind, newReaderTurn, trackQuietly, operationalSearchModule, readerArgs, readerCatalog, runReader, searchIdentity, type ReaderTurn } from "./readers";
import { knowledgeEvidence } from "./knowledge-evidence";
import { fitsOneBlock, applyCitations, currencyParts, currencyPartsInSurface, partsWithSources, referencedEvidence, valuesRead } from "./citations";
import { answerContract, composedSurface } from "@/lib/presentation/composition";
import { describeOffer, searchDatasets } from "./reader-datasets";
import { activeViewContext, viewNotice } from "./interaction-view";
const withoutView = <T extends { activeView?: unknown }>(ui: T): Omit<T, "activeView"> => { const { activeView: _view, ...rest } = ui; void _view; return rest; };
import { LIMITS } from "@/lib/presentation/protocol";
import { interactionsOn, signDescriptor, signQuery } from "./interaction-descriptor";
import { isFormOperation, operationForm, TARGETED, type OperationFormDescriptor } from "./operation-forms";
import { formSurface } from "./action-datasets";
import type { CalculationDescriptor } from "./calculation-reader";
import type { Surface } from "@/lib/presentation/protocol";
import { assistantDisplay } from "./report-surface";
import type { ReaderSwitches } from "./reader-contracts";
import {
  actions,
  fields,
  moduleFor,
  readProposal,
  proposalModelSchema,
  valuesFor,
  previewFor,
  AssistantError,
  PROPOSAL_LIMITS,
  type Action,
  type ContractIssue,
  type Row,
  type Proposal,
  type Preview,
} from "./model";

export { assertEnabled, openTicket, type Access, type Ticket };

const tables: Record<string, string> = {
  product: "products",
  agent: "ai_agents",
  service: "booking_services",
  knowledge: "knowledge_entries",
  profile: "businesses",
  booking: "bookings",
};
const columns: Record<string, string> = {
  agent: "id,name,instructions,is_active,updated_at,communication,configuration_revision,configuration_draft",
  product: "id,name,description,sku,image_url,price_amount,price_mode,price_max,price_unit,currency,is_active,archived_at,updated_at,item_kind,attributes,availability",
  service: serviceColumns,
  knowledge: "id,title,body,intent_key,is_active,updated_at",
  profile: "id,name,updated_at",
  booking: bookingColumns,
};
export type PlanResult = { calculations?: Record<string, CalculationDescriptor & { signature: string }>; form?: OperationFormDescriptor; reportChart?: boolean; saved?: boolean; outcome?: {status: string; action: string; reference: {table: string; id?: string; request_key?: string}}; configuration?: {planId: string; state: "blocked" | "completed"; completed: string[]; total: number}; replacePlan?: boolean; briefing?: import("./briefing-model").Briefing; actionPlan?: ActionPlan; automation?: AutomationProposal; productImport?: ImportSource; clarifying?: boolean; choices?: string[]; message: string; token?: string; preview?: Preview; workflow?: WorkflowCard; editableFlow?: boolean; slots?: string[]; bookingOffer?: { serviceId: string; serviceName: string; date: string; timezone: string };
  /** Cards and tables built by the server from data it read for this reply; display only. */
  blocks?: MessageBlock[] };
/**
 * S2: a record this read found changed has its facts in earlier results of the request marked standing "superseded"
 * (their cite marker is the record's), so the model never takes the earlier reading for the record as it is now.
 * Deterministic, from the turn's own record of what was replaced (collectDatasets); the current result is untouched.
 */
function markSuperseded(planning: Planning) {
  const replaced = planning.readers.superseded.splice(0);
  const markers = new Set(replaced.flatMap(key => planning.readers.citations.get(key)?.marker ?? []));
  if (!markers.size) return;
  const mark = (result: unknown) => {
    const facts = (result as { facts?: { cite?: unknown; standing?: string }[] } | undefined)?.facts;
    if (!Array.isArray(facts)) return result;
    return { ...(result as object), facts: facts.map(f => typeof f.cite === "string" && markers.has(f.cite) ? { ...f, standing: "superseded" } : f) };
  };
  if (planning.context.searchResult) planning.context.searchResult = mark(planning.context.searchResult);
  if (Array.isArray(planning.context.earlierSearchResults)) planning.context.earlierSearchResults = planning.context.earlierSearchResults.map(mark);
}

async function loadRow(access: Access, kind: string, id: string) {
  const db = createServiceSupabase();
  let query = db
    .from(tables[kind])
    .select(columns[kind])
    .eq("id", kind === "profile" ? access.businessId : id);
  if (kind !== "profile") query = query.eq("business_id", access.businessId);
  const result = await query.returns<Row[]>().maybeSingle();
  if (result.error || !result.data)
    throw new AssistantError(
      "Elementi nuk u gjet në këtë biznes. Specifiko emrin e saktë.",
    );
  if (kind === "knowledge" && result.data.intent_key === "service")
    throw new AssistantError(
      "Këto njohuri përditësohen nga shërbimi. Ndrysho shërbimin përkatës.",
    );
  return result.data as Row;
}
async function timezoneFor(businessId: string) {
  const result = await createServiceSupabase()
    .from("business_calendar_settings")
    .select("timezone")
    .eq("business_id", businessId)
    .maybeSingle();
  if (result.error)
    throw new AssistantError("Cilësimet e kalendarit nuk u lexuan.");
  return result.data?.timezone ?? defaultSettings.timezone;
}
/** The server runs the model's structured product query over the whole catalog and returns
 * exact counts and the matching products; the model then works only with this result. */
async function productQuery(access: Access, search: Record<string, string>, setup: ProductSetup) {
  const base = { kind: "product", mode: "filter" };
  let scan: Awaited<ReturnType<typeof scanCatalog>>;
  try { scan = await scanCatalog(access.businessId); }
  catch { return { ...base, status: "unavailable", reason: "catalog_read_failed", rows: [] }; }
  const schema = productSchema(setup, scan.rows.map(r => typeof r.item_kind === "string" ? r.item_kind : "product"));
  const defined = new Set(schema.fields.map(f => f.key));
  const unmapped = new Set(scan.rows.flatMap(r => r.attributes && typeof r.attributes === "object" ? Object.keys(r.attributes as Row) : []).filter(key => !defined.has(key)));
  const fields = queryFields(schema, unmapped);
  const parsed = parseProductQuery(search, fields);
  if ("error" in parsed) return { ...base, status: "invalid_query", error: parsed.error, fields: [...fields.keys()], rows: [] };
  const { query } = parsed;
  const used = [...query.filters.map(f => f.field), query.groupBy, query.sort?.field];
  let variants: Awaited<ReturnType<typeof readVariantOptions>> | undefined;
  const byPrice = used.some(key => key && PRICE_FIELDS.has(key));
  if (byPrice || used.some(key => key && fields.get(key)?.variant)) {
    try { variants = await readVariantOptions(access.businessId); }
    catch { return { ...base, status: "unavailable", reason: "variants_read_failed", rows: [] }; }
  }
  const outcome = runProductQuery(byPrice && variants ? scan.rows.map(row => withEffectivePrice(row, variants.prices.get(String(row.id)))) : scan.rows, query, fields, variants?.options);
  const page = outcome.matched.slice(query.offset, query.offset + query.limit);
  const described = await describeProducts(access.businessId, setup, page, PRODUCT_SEARCH_BUDGET);
  const complete = scan.complete && (variants?.complete ?? true) && schema.status === "read";
  return { ...base, status: complete ? "complete" : "partial",
    ...(complete ? {} : { reason: !scan.complete ? "catalog_scan_limit" : schema.status !== "read" ? "fields_unavailable" : "variant_scan_limit" }),
    query, scanned: outcome.scanned, matchedCount: outcome.matched.length, uncomparable: outcome.uncomparable,
    ...(outcome.groups ? { groups: outcome.groups } : {}),
    offset: query.offset, returnedCount: described.rows.length, more: outcome.matched.length > query.offset + described.rows.length,
    ...(described.cut ? { rowsCut: "context_budget" } : {}), rows: described.rows };
}
const PRODUCT_SEARCH_BUDGET = 30_000;
/** The price columns a product's variants decide: a query on them reads the variants too. */
const PRICE_FIELDS = new Set(["price_amount", "price_max", "price_mode"]);
export async function searchContext(access: Access, p: Proposal, productSetup?: ProductSetup) {
  const search = Object.fromEntries(p.changes.map((c) => [c.field, c.value]));
  const kind = search.kind;
  if (isOperationalSearch(kind)) {
    // Filters, grouping and sorting exist for products only: refused here, so the model is told instead of reading an
    // unfiltered page as if it were filtered (a period, a ranking).
    // An empty value ("", "[]", "{}", "null") asks for nothing and is not a refused filter.
    const unsupported = Object.entries(search).filter(([field, value]) => !(OPERATIONAL_SEARCH_FIELDS as readonly string[]).includes(field)
      && !["", "[]", "{}", "null"].includes(String(value ?? "").replace(/\s+/g, ""))).map(([field]) => field);
    if (unsupported.length) throw new OperationError(`A ${kind} search reads only ${OPERATIONAL_SEARCH_FIELDS.join(", ")}; ${unsupported.join(", ")} is not available for it (no date range, grouping or sorting).`, "invalid_input");
    // A section turned off for this business is not read for the Assistant either (it was read before Step 1a).
    const section = operationalSearchModule(kind);
    if (section && !access.modules.includes(section)) return { kind, status: "module_off", module: section, rows: [], note: "This section is turned off for the business: nothing was read." };
    return searchOperations(access.businessId, access.userId, search as { kind: string; query?: string }, access.accessToken);
  }
  if (kind === "product" && (search.filters || search.group_by || search.sort)) {
    if (!access.modules.includes(moduleFor("product_update"))) throw new AssistantError("Ky funksion nuk është aktiv në hapësirën e biznesit.");
    return productQuery(access, search, productSetup ?? unknownProductSetup());
  }
  if (
    !["product", "service", "knowledge", "booking", "agent"].includes(kind) ||
    !search.query?.trim() ||
    search.query.length > 120
  )
    throw new AssistantError(
      "Specifiko emrin e produktit, shërbimit ose klientit.",
    );
  // Searching an externally managed catalog is read-only; only catalog mutations are blocked.
  if (!access.modules.includes(moduleFor(`${kind}_update` as Action)))
    throw new AssistantError("Ky funksion nuk është aktiv në hapësirën e biznesit.");
  const nameColumn =
    kind === "knowledge"
      ? "title"
      : kind === "booking"
        ? "customer_name"
        : "name";
  const pattern = search.query.trim().replace(/[\\%_]/g, "\\$&");
  const { data, error } = await createServiceSupabase()
    .from(tables[kind])
    .select(columns[kind])
    .eq("business_id", access.businessId)
    .ilike(nameColumn, `%${pattern}%`)
    .order(kind === "booking" ? "starts_at" : "updated_at", {
      ascending: false,
    })
    .limit(61)
    .returns<Row[]>();
  if (error) throw new AssistantError("Kërkimi nuk përfundoi. Provo përsëri.");
  if (kind === "product") {
    const described = await describeProducts(access.businessId, productSetup ?? unknownProductSetup(), (data ?? []).slice(0, 60), PRODUCT_SEARCH_BUDGET);
    return { kind, query: search.query, partial: (data?.length ?? 0) > 60 || described.cut, rows: described.rows };
  }
  return {
    kind,
    query: search.query,
    partial: (data?.length ?? 0) > 60,
    rows: (data ?? [])
      .slice(0, 60)
      .filter((r) => kind !== "knowledge" || r.intent_key !== "service")
      .map((r) =>
        Object.fromEntries(
          Object.entries(r).filter(
            ([key]) => !["google_event_id", "google_calendar_id"].includes(key),
          ),
        ),
      ),
  };
}
export async function loadSelectedContext(access: Access, context?: AssistantUIContext) {
  if (!context?.entityType || !context.entityId) return undefined;
  if(!access.modules.includes(moduleFor(`${context.entityType}_update` as Action))) throw new AssistantError("Ky funksion nuk është aktiv në hapësirën e biznesit.");
  const row = await loadRow(access, context.entityType, context.entityId);
  return Object.fromEntries(Object.entries(row).filter(([key]) => !["google_event_id", "google_calendar_id"].includes(key)));
}
/** Everything one request reads before asking the model, and what its attempts learn along the way. */
type Planning = {
  access: Access; text: string; history: { role: "user" | "assistant"; content: string }[]; materials: AssistantMaterial[]; assistantName?: string;
  ui: AssistantUIContext | undefined; recoveredPlan?: RecoverablePlan; pendingWorkflow?: Ticket;
  /** The business data the model plans from; repairs and search results are added to it between attempts. */
  context: Record<string, unknown>;
  selected?: Row; selectedForModel?: Row; selectedProducts: Row[]; productSetup?: ProductSetup; timezone: string;
  repairs: { workflow: number; proposal: number };
  /** Every search this request ran, by its normalized changes: none runs twice, and their number is bounded. */
  searchKeys: string[]; resultBlocks: DataBlock[];
  /** Step 1a: the evidence this turn's readers returned and what the turn cost (codes and numbers only, for tracking). */
  readers: ReaderTurn; usage: { calls: number; input: number; output: number; cached: number; reasoning: number };
  /** Planner model calls begun (usage.calls counts those that returned a response). */
  modelStarted: number;
  /** Each planner call as begun, in order: attempt, duration, model, fingerprints and its own usage (planner-calls.ts). */
  calls: PlannerCall[];
  /** Progressive Verified Data (read-data.ts): the allowlisted readings whose datasets this request collected, in order. */
  readUnits: ReadUnit[];
  /** T0 (planner-stream.ts): per planner call received as a stream, when the first answer character and delta arrived. */
  streamed?: PlannerStreamRecord[];
  /** Why planning stopped without an answer, as a code (never text): set where it gives up, recorded by trackPlanning. */
  failure?: { reason: string; issues?: ContractIssue[]; kind?: string; restriction?: true };
  /** A proposal of this turn could prepare, save or execute (handleProposal): no partial answer is made after it. */
  effectPossible?: true;
  /** Dataset ids of readings the evidence budget cut (readers.ts fit): kept from partial answers (their datasets rest on the fitted facts only). */
  cutReads: string[];
  /** P0-3: while the partial reply is built, the single analytics values it may show (fitted, not cut; recoverFromReadings). */
  recoveryValues?: string[];
  /** P0-3: the reply is only the readings already collected (recoverFromReadings); `failure` keeps why planning stopped. */
  recovered?: "partial_from_readings";
  /** An answer whose line breaks came as visible backslash-n, kept while one repair is asked (escapedLineBreaks): used
   * unchanged when the repair does not return a valid answer. `asked` stays set, so it is asked at most once. */
  escapedAnswer?: { asked: true; original?: Proposal };
  /** Generative UI: whether this business sees composed surfaces (businesses.assistant_surfaces), and what the last answer call offered. */
  surfaces: boolean; offered?: string[]; presentation?: "composed" | "declined" | "rejected";
  /** The per-business reader switches as read with the display row (null: unreadable), for the planner's reader catalog. */
  switches?: ReaderSwitches;
  /** The verified view of an earlier answer the owner changed (Phase 3): its checked analytics arguments, no values. */
  activeView?: Record<string, unknown>;
};
/**
 * How the answer may compose the offered datasets. Kept short and in the request, not the cached instructions: it is
 * sent only on attempts that offer datasets.
 */
export const PRESENTATION_GUIDE = "Choose the form from the shape of the data you read: a value over time (series) reads best as a chart; a ranking as ranked bars (plot) or, with several fields, a table; two to four records compared on the same fields as a comparison; parts of a whole as a status; several related totals as metrics side by side; an order's path as a timeline; secondary detail in a collapsed section. "
  + "Parts whose split is exclusive may be a donut (slices with shares); parts that overlap have no total: show them as a status or ranking and never as one whole. "
  + "Records of products, customers or orders can be entity cards: a collection (carousel to browse a few with photos, grid for many, list when compact) or one record in detail (entity) when the question is about that record. "
  + "A checklist shows defined steps and progress how many are done; a suggestion is not a step, and nothing is done unless the data marks it done. A diagram's origin says whether it is the business's published process or only an illustration: say which. "
  + "When the owner asks for a form (a table, a chart, a list, side by side), use it if the data you read can hold it, and say so in prose when it cannot; never refuse a form the data supports. "
  + "One number, a yes or no, or a fact that fits in a sentence stays a sentence: leave presentation null. "
  + "Bind only the offered dataset ids, fields and rows; every number shown comes from them. Use as few components as the answer needs. "
  + "A dataset with partsWith is one part of a result split by currency: show every part (one component each, side by side), never one currency as the whole; if you show one, the server adds the others. A label in parentheses (only ALL, a status, a channel) names the subset the query counted: keep it when you name the number. "
  + "A dataset with supersededBy is an earlier reading of a record that changed during this request (the server labels it so, and its facts have standing superseded); supersededBy names the latest reading, which is the record as last read, not necessarily more complete (each says partial for itself). Present the latest as the current state; bind an earlier reading only to show what changed, never as the current state. "
  + "A composed surface replaces your message only when its prose components carry everything the message says (every explanation, caveat, cite and quote marker), in reading order around the data they explain; otherwise the message is shown with the surface under it. message stays the plain answer used if the surface cannot be shown. "
  + "Headings carry no digits (a dataset's own label names it). Do not restate in prose every value a component already shows. "
  + "A calculation dataset is shown with a calculator (the owner changes its editable inputs; its formula is the server's), a form dataset with a form (the owner fills it, then sees the change before confirming): place them only when offered, next to the prose that explains them, and never present a hypothetical result as the business's figure.";

/** Phase 3 controls, offered only while interactions are on. The model chooses them; none is added by default. */
const CONTROLS_GUIDE = "Controls are optional and few: adjust (period, compare, limit) only on a component bound to an adjustable dataset when the owner may want another period or comparison of it; "
  + "sort and filter only on a table with many rows; collapsed only for a section of secondary detail. Leave them null otherwise.";

/** Searches one request may run; then the model answers from what they returned. */
export const MAX_SEARCHES = 3;
/** The attempt ends without a result: the model is asked again with what the server added to the context. */
const RETRY = Symbol("retry");
type Step = PlanResult | typeof RETRY;

/** The guides the model plans with: a recovered plan as description, the owner's operations, workflow authoring, capabilities. */
function plannerGuides(context: Record<string, unknown>, recoveredPlan: RecoverablePlan | undefined, planningPreferences: PlanningPreferences) {
  // Recovery is descriptive context, never an approval or a sealed ticket.
  if (recoveredPlan) {
    try { context.recoveredPlan = modelPlanContext(recoveredPlan, planningPreferences); }
    catch (error) { throw new AssistantError((error as Error).message); }
  }
  context.ownerOperations = assistantOperationCatalog();
  context.workflowAuthoring = {
    resetGraph: emptyVisualGraph(),
    // Only the steps an owner's process may have: orders and bookings belong to the automatic process.
    nodePorts: Object.fromEntries((Object.keys(nodeLabels) as VisualNodeKind[]).filter(kind => !automaticOnlyNodeKinds.has(kind)).map(kind => [kind, outputPorts(kind)])),
    resetBehavior: "reset produces exactly resetGraph with your requested name. Add only desired nodes and flows. Do not remove old nodes after reset; they are already gone. Preserve the start-to-end scaffold for the hub unless deliberately replacing it. Every new process needs put_flow. Terminal handoff/end nodes have NO outgoing edges.",
  };
  context.capabilityDefinitions = Object.values(capabilityRegistry).map(({ key, description }) => ({ key, description }));
}

async function readCapabilities(access: Access, context: Record<string, unknown>) {
  try {
    const capabilityAssessments = await assessBusinessCapabilities(access.businessId, { userId: access.userId });
    context.capabilities = summarizeCapabilityAssessments(capabilityAssessments);
  } catch {
    // Capability metadata is advisory planner context. Existing action-specific
    // authorization and validation remain authoritative if readiness is unavailable.
    context.capabilities = Object.keys(capabilityRegistry).map((capabilityKey) => ({
      capabilityKey,
      status: "needs_clarification" as const,
      reasonCode: "assessment_unavailable",
      missingRequirements: ["capability_assessment"],
    }));
  }
}

/** The records of the page's kinds (all kinds on other pages), at most 60 each, never credentials or another business's rows. */
async function readRecords(access: Access, ui: AssistantUIContext | undefined, context: Record<string, unknown>) {
  const db = createServiceSupabase();
  const relevant: Record<string,string[]> = {products:["product","profile"],services:["service","profile"],knowledge:["knowledge","profile"],agents:["agent","knowledge","profile"],bookings:["booking","service","profile"],calendar:["booking","service","profile"]};
  const kinds = relevant[ui?.page ?? ""] ?? [
    "product",
    "service",
    "knowledge",
    "profile",
    "booking",
    "agent",
  ];
  await Promise.all(
    kinds.map(async (kind) => {
      const action = `${kind}_update` as Action;
      if (!access.modules.includes(moduleFor(action))) return;
      // Knowledge: its stored source too, only to derive its evidence class below (the source's own text never leaves here).
      let query = db.from(tables[kind]).select(kind === "knowledge" ? `${columns[kind]},source,owner_edited_at` : columns[kind], { count: "exact" });
      query =
        kind === "profile"
          ? query.eq("id", access.businessId)
          : query.eq("business_id", access.businessId);
      if (kind === "booking")
        query = query
          .gte("starts_at", new Date(Date.now() - 30 * 86400000).toISOString())
          .order("starts_at");
      else query = query.order("updated_at", { ascending: false });
      const { data, error, count } = await query.limit(61).returns<Row[]>();
      if (error)
        throw new AssistantError(
          "Të dhënat nuk u lexuan. Provo përsëri pas pak.",
        );
      // The planner never receives credentials or cross-tenant rows. The limit is explicit, not a claim that the catalog is complete.
      context[kind] = {
        total: count ?? null,
        returnedCount: Math.min(data?.length ?? 0, 60),
        partial: (count ?? data?.length ?? 0) > 60,
        rows: (data ?? [])
          .slice(0, 60)
          .filter((r) => kind !== "knowledge" || r.intent_key !== "service")
          .map((r) => {
            const row = Object.fromEntries(
              Object.entries(r).filter(
                ([k]) => !["google_event_id", "google_calendar_id", "source", "owner_edited_at"].includes(k),
              ),
            );
            if (kind !== "knowledge") return row;
            // Per entry, never per group: one group can mix the owner's own entries and imported ones.
            const { evidence, origin, stale } = knowledgeEvidence(r.source, r.owner_edited_at);
            return { ...row, ...(evidence ? { evidence } : {}), ...(origin ? { origin } : {}), ...(stale ? { stale: true } : {}) };
          }),
      };
    }),
  );
}

/** What the owner selected on the page comes first in its group. */
function selectedFirst(context: Record<string, unknown>, ui: AssistantUIContext | undefined, selected: Row | undefined, selectedProducts: Row[]) {
  if (selected && ui?.entityType) {
    const group = context[ui.entityType] as {rows: Row[]};
    group.rows = [selected, ...group.rows.filter(row => row.id !== selected.id)];
  }
  if (selectedProducts.length) {
    const group = context.product as {rows:Row[]};
    group.rows = [...selectedProducts, ...group.rows.filter(row => !selectedProducts.some(p => p.id === row.id))];
  }
}

/** Products are described with the business's own fields and variants; returns the selected product as the model sees it. */
async function describeProductContext(access: Access, context: Record<string, unknown>, ui: AssistantUIContext | undefined, productSetup: ProductSetup | undefined, selected: Row | undefined, selectedProducts: Row[] = []) {
  if (!productSetup) return selected;
  const group = context.product as { rows: Row[]; returnedCount: number; partial: boolean; reason?: string; details?: string } | undefined;
  // In full only what the owner selected on the page; every other product is a catalog entry to find it by.
  const chosen = new Set([...(selected && ui?.entityType === "product" ? [selected] : []), ...selectedProducts].map(row => String(row.id)));
  const productRows = group?.rows ?? (selected && ui?.entityType === "product" ? [selected] : []);
  const described = await describeProducts(access.businessId, productSetup, productRows.filter(row => chosen.has(String(row.id))));
  context.productFields = { ...described.schema, variants: described.variants };
  if (group) {
    const full = new Map(described.rows.map(row => [String(row.id), row]));
    group.rows = productRows.map(row => full.get(String(row.id)) ?? catalogEntry(row));
    group.returnedCount = group.rows.length;
    group.details = "Catalog entries only: a product's price, photo, variants and description are read (product_detail by its id, or a product search), never taken from this list.";
    if (described.cut) { group.partial = true; group.reason = "context_budget"; }
  }
  if (selected && ui?.entityType === "product")
    return described.rows.find(row => row.id === selected.id) ?? (await describeProducts(access.businessId, productSetup, [selected])).rows[0] ?? selected;
  return selected;
}

/** The workflow on its page, or the draft waiting for review, checked against the stored revision. */
async function readWorkflowContext(access: Access, ui: AssistantUIContext | undefined, context: Record<string, unknown>, pendingWorkflow: Ticket | undefined, recoveredPlan: RecoverablePlan | undefined) {
  if (ui?.page === "workflows" && access.modules.includes("workflows")) context.workflow = await loadAssistantWorkflow(access);
  if (pendingWorkflow) {
    const card = await loadAssistantWorkflow(access);
    if (card.workspace.revision !== pendingWorkflow.before?.revision) throw new AssistantError("Rrjedha ndryshoi. Përgatite propozimin përsëri.");
    context.workflow = { ...card, workspace: { ...card.workspace, graph: pendingWorkflow.values.graph }, pendingDraft: true };
  } else if (recoveredPlan?.visualDraft) {
    const card = await loadAssistantWorkflow(access);
    if (card.workspace.revision !== recoveredPlan.visualDraft.revision) throw new AssistantError("Rrjedha ndryshoi. Rishqyrto draftin në editor.");
    context.workflow = { ...card, workspace: { ...card.workspace, graph: recoveredPlan.visualDraft.graph }, pendingDraft: true };
  }
}

/** Reads everything the model plans from, in this order: selections, guides, capabilities, a pending draft, records, settings, products, workflow, timezone. */
async function readPlanning(access: Access, ui: AssistantUIContext | undefined, pendingToken: string | undefined, recoveredPlan: RecoverablePlan | undefined, planningPreferences: PlanningPreferences) {
  // A failed read leaves the definitions marked unavailable; it never reads as "no fields".
  const productSetupRead = access.modules.includes("products")
    ? loadProductSetup(access.businessId).catch(() => unknownProductSetup()) : Promise.resolve(undefined);
  const selectedProducts = ui?.selectedEntityIds?.length && ui.selectedEntityIds.length > 1
    ? await Promise.all(ui.selectedEntityIds.map(id => {
      if (!access.modules.includes("products")) throw new AssistantError("Produktet nuk janë aktivë në këtë biznes.");
      return loadRow(access,"product",id);
    })) : [];
  const selected = await loadSelectedContext(access, ui);
  const context: Record<string, unknown> = {};
  plannerGuides(context, recoveredPlan, planningPreferences);
  // The view of an earlier reply the owner changed (Phase 3), verified; only its checked arguments reach the planner.
  const activeView = ui?.activeView ? await activeViewContext(access.businessId, ui.activeView) : null;
  await readCapabilities(access, context);
  let pendingWorkflow: Ticket | undefined;
  if (pendingToken) {
    const ticket = openTicket(pendingToken, access);
    if (ticket.action === "workflow_draft") pendingWorkflow = ticket;
    else throw new AssistantError("Ky propozim nuk është rrjedhë.");
  }
  await readRecords(access, ui, context);
  selectedFirst(context, ui, selected, selectedProducts);
  const productSetup = await productSetupRead;
  // The settings the owner can ask to change (stock, fields, questions, kind, sections, integrations), as stored.
  try { context.businessSettings = await settingsContext(access.businessId, access.modules); } catch { context.businessSettings = { status: "unavailable" }; }
  const selectedForModel = await describeProductContext(access, context, ui, productSetup, selected, selectedProducts);
  await readWorkflowContext(access, ui, context, pendingWorkflow, recoveredPlan);
  const timezone = access.modules.includes("bookings")
    ? await timezoneFor(access.businessId)
    : defaultSettings.timezone;
  return { context, selected, selectedForModel, selectedProducts, productSetup, timezone, pendingWorkflow, ...(activeView ? { activeView } : {}) };
}

/**
 * The planner's clock in the business's zone: businesses.timezone (not null, default Europe/Tirane), read with the
 * turn's display row, else the turn's planning zone. A zone that cannot be resolved falls back to the next, never to a
 * silent UTC date: UTC is the last resort, and then the clock says so.
 */
function plannerClock(planning: Pick<Planning, "readers" | "timezone">, now = Temporal.Now.instant()) {
  for (const zone of [planning.readers.timezone, planning.timezone]) {
    if (!zone) continue;
    try { return businessClock(zone, now); } catch { /* next zone */ }
  }
  return businessClock("UTC", now);
}

/** A workflow draft that failed its checks goes back to the model with the diagnostic, at most twice. */
function repairWorkflow(planning: Planning, diagnostic: string, rejected: unknown) {
  if (planning.repairs.workflow >= 2) {
    planning.failure = { reason: "invalid_workflow", kind: "model_contract" };
    throw withFailureKind(new AssistantError("Nuk arrita të përgatis një ndryshim të vlefshëm pas korrigjimit automatik. Asgjë nuk u ruajt. Mund të vazhdojmë nga i njëjti propozim duke sqaruar rezultatin e dëshiruar."), "model_contract", "invalid_workflow");
  }
  planning.repairs.workflow++;
  planning.context.workflowRepair = { diagnostic, rejected, instruction: "Correct this proposal against the original loaded graph; do not execute it." };
}

// A proposal that breaks the action contract (a malformed search, an unregistered operation key, a broken limit of
// the proposal contract) goes back to the model with the server's diagnostic, at most twice. A refusal that names what
// it broke (AssistantError.contract) is sent as codes and numbers, with the owner's text kept for the final refusal.
function repairProposal(planning: Planning, diagnostic: string, rejected: unknown, refusal?: AssistantError) {
  const issues = refusal?.contract;
  if (planning.repairs.proposal >= 2) {
    planning.failure = { reason: issues?.length ? failureReason(issues[0]) : diagnostic.split(":")[0], ...(issues?.length ? { issues } : {}), kind: "model_contract" };
    // The model's proposals broke the contract after every repair: a model contract failure, never a business restriction.
    throw withFailureKind(new AssistantError(refusal ? refusal.message
      : ["invalid_search", "repeated_search", "search_limit"].includes(diagnostic) ? "Kërkimi nuk u formulua saktë. Provo ta shprehësh ndryshe."
      : diagnostic.startsWith("unsupported_search: ") ? "Këtë nuk mund ta llogaris me të dhënat që lexoj tani (p.sh. sipas periudhës ose renditjes). Provo një pyetje më të thjeshtë."
      : "Veprimi i propozuar nuk mbështetet. Provo ta shprehësh ndryshe.", undefined, issues), "model_contract", issues?.length ? issues[0].code : diagnostic.split(":")[0]);
  }
  planning.repairs.proposal++;
  planning.context.proposalRepair = { diagnostic, rejected, instruction: diagnostic === "repeated_search"
    ? "This exact search already ran for this request; its result is in data.searchResult or data.earlierSearchResults. Answer the request from it now with action clarify and the answer in message, or run a different search only if that result cannot answer it."
    : diagnostic === "conversation_form_target" ? "conversation.form needs input {conversationId, form}: conversationId is the id of THIS business's conversation from a conversation search result (search kind conversation, query the customer's name or @username), form is order or booking. Search for the conversation if you have not, then propose it again; when no conversation matches, answer with action clarify asking the owner for the customer's name or @username."
    : diagnostic === "search_limit" ? "This request has used all its searches. Answer now from data.searchResult and data.earlierSearchResults with action clarify, saying plainly what they do not contain."
    : diagnostic.startsWith("unsupported_search: ")
    ? "The server cannot run this search as asked (see diagnostic). Run a search the diagnostic allows only if it can answer the request; otherwise answer now with action clarify from data you already have, saying plainly what cannot be computed. Never present an unfiltered result as filtered."
    : issues?.length ? repairInstruction(issues)
    : "Return a corrected proposal that follows the action contract. Searches use action search with changes kind, query, filters, group_by, sort, offset; operation keys must come from ownerOperations. choices holds at most 4 short options of at most 160 characters each (or [])." };
}

const ESCAPED_LINE_BREAKS: ContractIssue = { code: "escaped_line_breaks", field: "message" };
/**
 * An answer written with its line breaks as the visible two characters backslash and n: no real line break, and that
 * sequence at least twice (one alone may be a path or code). Detection only: the text is never decoded here, because the
 * same characters are legitimate in a path, a code sample or an escaped value; the model is asked once to write it again
 * (askModel), within the existing repair and attempt budget, and the original stands if that repair fails.
 */
export function escapedLineBreaks(message: string): boolean {
  return !message.includes("\n") && message.split("\\n").length > 2;
}

/** A broken limit as the model reads it: the code, the field and, for a length or count, actual > limit. Never a value. */
function contractDiagnostic(issues: ContractIssue[]) {
  return `invalid_proposal: ${issues.map(i => `${i.code} (${i.field}${i.actual !== undefined && i.limit !== undefined ? `: ${i.actual} > ${i.limit}` : ""})`).join("; ")}`;
}
/** The same, as a telemetry reason (capability_events.reason: ^[A-Za-z0-9_.:-]{1,80}$). */
function failureReason(issue: ContractIssue) {
  return `invalid_proposal:${issue.code}:${issue.field}${issue.actual !== undefined && issue.limit !== undefined ? `:${issue.actual}:${issue.limit}` : ""}`
    .replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 80);
}
/** What to change, for the limits the proposal broke (never "move it into presentation prose": composed prose is
 * stored without this bound, see the implementation report §3); the rest of the proposal stays as the contract and the request ask. */
function repairInstruction(issues: ContractIssue[]) {
  const lines = issues.map(i =>
    i.code === "message_too_long" ? `Rewrite message in at most ${i.limit} characters (it had ${i.actual}): keep every point the request asks for and its evidence, cut repetition and wording, not substance.`
    : i.code === "shown_message_too_long" ? `message as shown, with each quote marker replaced by the customer's quoted words, had ${i.actual} characters; at most ${i.limit} are allowed. Use fewer quote markers or a shorter message, keeping every point the request asks for.`
    : i.code === "escaped_line_breaks" ? "message has its line breaks as the visible characters backslash and n: return the same answer, unchanged in content, with real line breaks; keep any backslash that belongs to a path, code or quoted value."
    : i.code === "id_not_uuid" ? "id is the UUID of a record from data, or null when the action targets no existing record; never a name or a made-up id."
    : i.code === "too_many_changes" ? `changes holds at most ${i.limit} entries (it had ${i.actual}).`
    : i.code === "too_many_choices" ? `choices holds at most ${i.limit} options (it had ${i.actual}), or [].`
    : i.code === "choice_too_long" ? `each choice is at most ${i.limit} characters (${i.field} had ${i.actual}).`
    : i.code === "value_too_long" ? `${i.field} is at most ${i.limit} characters (it had ${i.actual}).`
    : i.code === "field_not_allowed" ? `${i.field} is not a field of this action: use only its fields.`
    : `${i.field} does not follow the action contract (${i.code}).`);
  return `Return the corrected proposal. ${lines.join(" ")}`;
}

/** One attempt's question to the model: the proposal it returns, or RETRY after a repair was added to the context. */
async function askModel(planning: Planning, client: OpenAI, attempt: number): Promise<Proposal | typeof RETRY> {
  const { access, context, ui, text } = planning;
  let rawProposal: unknown;
  // Generative UI: once readers returned datasets, the answer may compose them (one schema field, no other call).
  const offer = planning.surfaces ? planning.readers.datasets : {};
  const offered = Object.keys(offer).length ? offer : null;
  planning.offered = offered ? Object.keys(offered) : undefined;
  try {
    planning.modelStarted++;
    // Telemetry (planner-calls.ts) only observes: the request is built and sent inside the same planner_model window as
    // before, and nothing recorded about it can fail the call (recordCall never throws).
    const call: PlannerCall = { attempt, ms: 0, model: null, status: "failed", schema: "", instructions: "",
      cache: { ...PLANNER_CACHE_SETTINGS }, input: null, cached: null, output: null, reasoning: null };
    planning.calls.push(call);
    let sent: ResponseCreateParamsNonStreaming | undefined, begun = 0;
    const response = await timed(access, "planner_model", () => {
      const request: ResponseCreateParamsNonStreaming = {
        model: modelFor("assistant"),
        store: false,
        max_output_tokens: 9000,
        instructions: OWNER_ASSISTANT_PROMPT(access.modules, access.catalogSource === "external"),
        input: JSON.stringify({
          assistant: { name: readPersonalAssistantName(planning.assistantName) ?? defaultPersonalAssistantName },
          // The business's own clock (businesses.timezone, as analytics reads it); timezone stays the zone of bookings.
          now: plannerClock(planning),
          timezone: planning.timezone,
          data: context,
          // The read-only sources this request may search (readers.ts), described from their contracts; none is read yet.
          readers: readerCatalog(access, planning.switches ?? null),
          // The changed view is given as activeView, next to the request, and as the last event of the history, once
          // verified; its signed query never reaches the model. As a field alone it lost to the earlier answer in the history
          // and the recovered plan (live at Zana Store, 2026-12-12).
          uiContext: ui ? {...withoutView(ui), selectedEntity: planning.selectedForModel} : undefined,
          history: planning.activeView ? [...planning.history, viewNotice(planning.activeView)] : planning.history,
          ...(planning.activeView ? { activeView: planning.activeView } : {}),
          request: text,
          ...(offered ? { presentation: { datasets: describeOffer(offered, new Set(interactionsOn() ? Object.keys(planning.readers.queries) : []), planning.readers.parts, planning.readers.versions),
            guide: interactionsOn() ? `${PRESENTATION_GUIDE} ${CONTROLS_GUIDE}` : PRESENTATION_GUIDE } } : {}),
          materials: planning.materials.map(m => /\.csv$/i.test(m.name) ? { ...m, text: m.text.slice(0, 2000), note: "CSV excerpt for routing only. product_import reads the complete file and compares the full catalog." } : m),
          attemptsRemaining: 4 - attempt,
          // Searches still possible: a repaired attempt costs no search, and the last attempt is kept for the answer.
          searchesLeft: Math.max(0, Math.min(MAX_SEARCHES - planning.searchKeys.length, 4 - attempt)),
        }),
        text: {
          format: {
            type: "json_schema",
            name: "business_action",
            strict: true,
            schema: proposalModelSchema(
              // The actions the model may choose on this attempt; the server's check still knows every action.
              actions.filter(action =>
                (!context.workflowRepair || action === "workflow_draft" || action === "clarify") &&
                (!context.configurationRepair || action === "configuration_apply" || action === "clarify") &&
                !["product_create", "product_update", "service_create", "service_update", "knowledge_create", "knowledge_update", "agent_update"].includes(action) &&
                !(action === "workflow_load" && context.workflow) &&
                !(attempt >= 4 && ["search","workflow_load"].includes(action)) &&
                !(planning.searchKeys.length >= MAX_SEARCHES && action === "search")),
              Boolean(context.workflowRepair),
              offered ? answerContract(offered) : undefined,
            ),
          },
        },
      };
      sent = request; begun = performance.now();
      // T0 (planner-stream.ts): the same request received as a stream, read to the same final response; internal only.
      return access.session?.plannerStream
        ? streamedPlannerCall(client, request, begun, record => (planning.streamed ??= []).push(record))
        : client.responses.create(request);
    }).finally(() => recordCall(call, sent, begun));
    recordCall(call, sent, begun, response);
    planning.usage.calls++;
    planning.usage.input += response.usage?.input_tokens ?? 0;
    planning.usage.output += response.usage?.output_tokens ?? 0;
    planning.usage.cached += response.usage?.input_tokens_details?.cached_tokens ?? 0;
    planning.usage.reasoning += response.usage?.output_tokens_details?.reasoning_tokens ?? 0;
    if (response.status !== "completed") {
      planning.failure = { reason: `model_${String(response.status ?? "incomplete").replace(/[^a-z_]/g, "_").slice(0, 30)}`, kind: "provider" };
      throw withFailureKind(new AssistantError("Analiza e kërkesës nuk u përfundua. Asgjë nuk u ruajt. Provo përsëri."), "provider", planning.failure.reason);
    }
    try { rawProposal = JSON.parse(response.output_text); }
    catch (error) { planning.failure = { reason: "model_output_unreadable", kind: "model_contract" }; throw error; }
    const proposal = readProposal(rawProposal);
    if (proposal.action === "clarify") shownWithinLimit(planning, proposal.message);
    proposal.requestedText = text;
    const original = planning.escapedAnswer?.original;
    if (original) {
      // The repair's answer replaces the original only as an answer (even if still escaped: never asked twice).
      planning.escapedAnswer = { asked: true };
      return proposal.action === "clarify" ? proposal : original;
    }
    if (proposal.action === "clarify" && !planning.escapedAnswer && escapedLineBreaks(proposal.message)
      && planning.repairs.proposal < 2 && attempt < 4) {
      planning.escapedAnswer = { asked: true, original: proposal };
      repairProposal(planning, contractDiagnostic([ESCAPED_LINE_BREAKS]), rawProposal, new AssistantError("", undefined, [ESCAPED_LINE_BREAKS]));
      return RETRY;
    }
    return proposal;
  } catch (e) {
    const original = planning.escapedAnswer?.original;
    if (original && e instanceof AssistantError) {
      // The repair of an escaped answer failed: the original answer stands, unchanged (never decoded on the server).
      planning.escapedAnswer = { asked: true };
      return original;
    }
    if (rawProposal && typeof rawProposal === "object" && (rawProposal as { action?: unknown }).action === "workflow_draft" && e instanceof AssistantError) {
      repairWorkflow(planning, e.message, rawProposal);
      return RETRY;
    }
    if (rawProposal && typeof rawProposal === "object" && e instanceof AssistantError) {
      // A search refused for its arguments keeps the search repair: its diagnostic, instruction, owner text and failure
      // code, as before. A broken limit of the proposal itself (message, id, count of changes, choices) is named exactly.
      const limit = e.contract?.some(issue => !issue.field.startsWith("changes."));
      if ((rawProposal as { action?: unknown }).action === "search" && !limit) repairProposal(planning, searchDiagnostic(planning, rawProposal), rawProposal);
      else repairProposal(planning, e.contract?.length ? contractDiagnostic(e.contract) : `invalid_proposal: ${e.message}`, rawProposal, e);
      return RETRY;
    }
    if (e instanceof AssistantError) throw e;
    // Unreadable output is the model's; a thrown call is the provider's (an HTTP status, a timeout) or ours.
    const call = planning.failure?.kind === "model_contract" ? { kind: "model_contract" as const, detail: planning.failure.reason } : callFailureKind(e);
    planning.failure ??= { reason: call.kind === "provider" ? `model_call_failed:${call.detail}` : "model_call_failed", kind: call.kind };
    throw withFailureKind(new AssistantError(
      "Kërkesa nuk u analizua. Provo përsëri ose jep më shumë hollësi.",
    ), call.kind, call.detail);
  }
}

/**
 * The answer text as the owner will be shown it (finish: cite markers resolved, quote markers replaced by the customer's
 * words, Markdown read as rich text) stays within PROPOSAL_LIMITS.message, the longest summary blockReply keeps whole.
 * The schema bounds the message as written; a quote marker can make it longer when shown, so that is checked here, by
 * length only, and refused like any broken limit.
 */
function shownWithinLimit(planning: Planning, message: string) {
  const limit = PROPOSAL_LIMITS.message;
  const shown = shownSummary(message, planning.readers).length;
  if (shown > limit) throw new AssistantError("Përgjigjja e asistentit nuk është e vlefshme.", undefined,
    [{ code: "shown_message_too_long", field: "message", actual: shown, limit }]);
}

/**
 * Why a search proposal was refused. A reader search outside its contract gets the reader's own contract and the
 * schema's issues (readerArgs), so the model can correct the argument; any other search keeps invalid_search.
 */
function searchDiagnostic(planning: Planning, raw: unknown): string {
  const changes = (raw as { changes?: unknown }).changes;
  if (!Array.isArray(changes)) return "invalid_search";
  const search = Object.fromEntries(changes.filter((c): c is { field: string; value: string } => typeof c?.field === "string" && typeof c?.value === "string").map(c => [c.field, c.value]));
  if (!isReaderKind(search.kind)) return "invalid_search";
  const checked = readerArgs(search.kind, search);
  if (checked.ok) return "invalid_search";
  void trackQuietly([{ businessId: planning.access.businessId, capability: "assistant.reader", point: "invalid", mode: "live",
    ref: String(search.kind).slice(0, 40), reason: `contract:${checked.field}`.replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 80) }]);
  return `unsupported_search: ${checked.reason}`;
}

// Only the model-authored caption uses Markdown. Server outcomes and operation fields stay literal.
function finish(planning: Planning, proposal: Proposal, result: PlanResult): PlanResult {
  const reply = result.message === proposal.message && !result.saved;
  // A reply's cite markers become references to records this turn's readers returned; any other marker is removed.
  const composed = reply && proposal.action === "clarify" ? composeReply(planning, proposal) : null;
  let surface = composed?.surface ?? null;
  const proseOf = (s: Surface | null) => s?.components.flatMap(c => c.type === "prose" ? [c.text] : []) ?? [];
  // A narrative replaces the message only when its prose carries all the evidence the message references. When the
  // message cites a record or quotes a customer the prose does not, the message stays the answer and the surface
  // shows the data under it: neither the evidence nor its sources may refer to text the owner is not shown.
  const proseEvidence = new Set(proseOf(surface).flatMap(t => [...referencedEvidence(t, planning.readers)]));
  const unshown = surface?.narrative ? [...referencedEvidence(result.message, planning.readers)].filter(m => !proseEvidence.has(m)).length : 0;
  if (surface && unshown) surface = withoutNarrative(surface);
  const cite = (s: Surface | null) => reply && proposal.action === "clarify" ? applyCitations(result.message, planning.readers, proseOf(s)) : null;
  let cited = cite(surface);
  // Generative UI enriches the answer; it never silently drops it. A narrative whose prose (as plain text, citations
  // resolved) is shorter than the message it would replace says less than the model wrote, with nothing to tell
  // whether what is missing mattered (production: replaced:3998:351, a plan lost). Data lines beside the prose (tables,
  // plots) are not counted: a large table is not text that replaces a plan (replaced:1900:48 before this rule). The
  // message then stays the answer, whole, with the surface under it, as for evidence the prose leaves out. A length
  // measure only, conservative by design: it keeps a longer message, and proves nothing about meaning either way.
  const lengths = surface?.narrative && cited ? { message: replySummary(cited.message).length, narrative: narrativeProseLength(withProse(surface, cited.shown)) } : null;
  const longer = lengths && lengths.message > lengths.narrative ? lengths : null;
  if (surface && longer) surface = withoutNarrative(surface);
  if (surface && cited) { let n = 0; for (const c of surface.components) if (c.type === "prose") c.text = cited.shown[n++]; } // left empty, the stored check drops the surface and the text remains
  // A narrative whose words (customers' quotes included) the stored text cannot hold whole is not shown either, like
  // any surface that does not validate: the reply keeps its message, which is always shown whole (PROPOSAL_LIMITS),
  // and a server line tells the owner it is the short answer.
  let shortened = false;
  if (surface?.narrative && !narrativeFits(surface)) {
    trackPresentation(planning, "rejected", "narrative_too_long");
    surface = null;
    cited = cite(null);
    shortened = true;
  } else if (surface) trackPresentation(planning, "composed", composedReason(composed?.completed, unshown,
    surface.narrative && cited ? { message: cited.message.length, prose: cited.shown.join("\n\n").length } : null, longer));
  if (cited) Object.assign(planning.readers, { cited: cited.cited, citedUnique: cited.citedUnique, sourcesOmitted: cited.omitted, fabricated: cited.fabricated, quoted: cited.quoted });
  // What is stored as the reply's text is exactly what the owner sees: a narrative's text form in reading order, each
  // prose component once and whole (blockReply), so the history, copying and other channels cannot say more or less
  // than the screen. The joined prose is the summary only if the blocks are not stored. The model's separate message
  // is only the answer when there is no surface.
  const shownText = surface?.narrative ? surface.components.flatMap(c => c.type === "prose" && c.text ? [c.text] : []).join("\n\n") : null;
  let parts = reply && proposal.action === "clarify" ? currencyPartsOf(planning, surface) : { block: null, listed: [] as string[] };
  if (planning.recoveryValues && !surface) parts = { ...parts, block: valuesRead(parts.block, planning.readers.datasets, planning.recoveryValues) };
  // P0-4: more blocks than are stored would lose the last one (the Sources). The currency parts then go inside the
  // surface (same values, labels and note), so every block the answer assembled is kept. Only when it would overflow:
  // any other reply is exactly as before. If they cannot go inside whole, the blocks stay as they were.
  if (parts.block && surface && planning.resultBlocks.length + 1 + 1 + (cited?.block ? 1 : 0) > PREFERRED_BLOCKS) {
    const folded = currencyPartsInSurface(planning.readers, surface, planning.access.businessId);
    if (folded && (!folded.narrative || narrativeFits(folded))) { surface = folded; parts = currencyPartsOf(planning, surface); }
  }
  // P0-4 residual: when the fold stepped back (an incomplete reading, a part outside the offer, a surface that would not
  // validate) or there is no surface (a partial reply), the currency parts and the Sources become one block, so neither
  // is the one cut. Only when the reply would overflow and both fit one block whole; any other reply is as before.
  // When they do not fit one block whole and a 5th block is free, they stay two blocks: every Source is kept as it is
  // (link and class), never capped. Only past MAX_BLOCKS is the capped merge used, its omissions named.
  let sources = cited?.block ?? null;
  const assembled = planning.resultBlocks.length + (surface ? 1 : 0) + 2;
  if (parts.block && sources && assembled > PREFERRED_BLOCKS && (fitsOneBlock(parts.block, sources) || assembled > MAX_BLOCKS)) {
    const merged = partsWithSources(parts.block, sources);
    // As the parts block: what the supplementary section counts as shown (withSupplementaryData) is then still bound.
    if (merged) { parts = { ...parts, block: merged }; sources = null; }
  }
  return {
    ...result,
    ...(reply
      ? withSupplementaryData(planning, proposal, formatOwnerReply(shownText || (cited?.message ?? result.message), proposal.action === "clarify"
        ? [...planning.resultBlocks, ...(surface ? [surface] : []), ...(parts.block ? [parts.block] : []), ...(sources ? [sources] : [])] : [], planning.access.businessId, shortened), parts) : {}),
    ...(proposal.planRelation === "new" ? { replacePlan: true } : {}),
    ...(reply && proposal.action === "clarify" ? signedCalculations(planning) : {}),
  };
}

/**
 * Phase 4b: the turn's calculations, signed for this business, so the panel can change an owner's hypothetical input
 * and recompute (lib/calculations) without a model call, and prepare an apply through the operation route. Only with
 * composed answers and interactions on; never stored with the reply (a reload shows the values, not the controls).
 */
function signedCalculations(planning: Planning): Pick<PlanResult, "calculations"> {
  if (!planning.surfaces || !interactionsOn()) return {};
  const signed = Object.fromEntries(Object.entries(planning.readers.calculations).flatMap(([id, d]) => {
    const s = signDescriptor("calculation", planning.access.businessId, d);
    return s ? [[id, s]] : [];
  }));
  return Object.keys(signed).length ? { calculations: signed } : {};
}

/**
 * The composed surface of an answer, or null: none offered, the model chose none, or it did not validate (the reply
 * then keeps its text and sources). Cite markers are resolved later with the message, so the check here runs on the
 * prose as written; any marker left unresolved is dropped by applyCitations, never shown.
 */
/**
 * Progressive Verified Data, Stage 1 and 2a: a read of an allowlisted reader (this request's `session.readers`) whose
 * datasets this search collected becomes units (an analytics reading: one; any other reader: one per dataset). Each is
 * sent at once when this request streams (a data event, display only), and offered to the stored answer's supplementary
 * section in `finish`. `read` is what runReader returned to the planner (status, reason code, fitted facts); a read that
 * fails eligibility is counted and left out. Reads nothing and calls nothing: the datasets are the reader's own.
 */
function readDataCollected(planning: Planning, kind: string | null, read: ReadResult, before: ReadonlySet<string>) {
  const session = planning.access.session?.data;
  if (!session?.on || !planning.surfaces || !isReadDataReader(kind) || !session.readers.includes(kind)) return;
  const added = Object.keys(planning.readers.datasets).filter(id => !before.has(id));
  // Stage 2a: a dataset of a shape its reader may not send (§15.8) never becomes a unit; analytics stays one whole unit.
  const ids = kind === "analytics" ? added : added.filter(id => allowed(kind, planning.readers.datasets[id]));
  if (!ids.length) return;
  // Stage 2a (amendment 3 §15.4): from the read's own codes; a read left out stays bindable by the answer, as today.
  const skipped = eligibility(kind, read);
  if (skipped) { session.skipped[skipped] = (session.skipped[skipped] ?? 0) + 1; return; }
  for (const unit of unitsOf(kind, ids, planning.modelStarted)) {
    planning.readUnits.push(unit);
    session.collected++;
    emitUnit(session, unit.ids, planning.readers.datasets, planning.access.businessId, kind);
  }
}

/**
 * The stored answer with its supplementary section (read-data.ts withReadData): only for a `clarify` answer under the
 * switch. Its message and blocks are kept exactly; the section is added in its place (read-data.ts sectionPlace) or not at all, and every unit's
 * disposition is recorded. Any other outcome stores no section.
 */
function withSupplementaryData(planning: Planning, proposal: Proposal, reply: { message: string; blocks?: MessageBlock[] },
  parts: ReturnType<typeof currencyPartsOf>) {
  const session = planning.access.session?.data;
  if (!session?.on || !planning.surfaces || proposal.action !== "clarify" || !planning.readUnits.length) return reply;
  try {
    // The currency block's readings count as shown only if the block is in the stored reply (storing may leave blocks out).
    const stored = parts.block && JSON.stringify(storableBlocks([parts.block])[0]);
    const shown = stored && reply.blocks?.some(b => JSON.stringify(b) === stored) ? parts.listed : [];
    const made = withReadData(reply, { units: planning.readUnits, datasets: planning.readers.datasets, businessId: planning.access.businessId,
      modelStarted: planning.modelStarted, language: session.language, shown });
    session.dispositions = made.outcome.dispositions;
    const counts = dispositionCounts(made.outcome.dispositions);
    const reasons = [...new Set(Object.values(made.outcome.dispositions).filter(d => d.startsWith("not_retained:")).map(d => d.slice(13)))].sort().join("_");
    void trackQuietly([{ businessId: planning.access.businessId, capability: "assistant.read_data", mode: "live",
      point: made.outcome.sectioned ? "sectioned" : "not_sectioned",
      reason: `b:${counts.bound}:s:${counts.sectioned}:nr:${counts.notRetained}:bytes:${made.outcome.bytes}${reasons ? `:${reasons}` : ""}`.slice(0, 80) }]);
    return made.reply;
  } catch {
    // The answer never depends on the supplementary section.
    return reply;
  }
}

/** The currency parts a reply would otherwise not show, and the readings they show whole (citations.ts currencyParts). */
function currencyPartsOf(planning: Planning, surface: Surface | null) {
  // A surface whose prose the references emptied is dropped when stored: then nothing of it counts as shown.
  const kept = surface && surface.components.every(c => c.type !== "prose" || c.text);
  return currencyParts(planning.readers, new Set(kept ? Object.keys(surface.data) : []));
}

function composeReply(planning: Planning, proposal: Proposal): { surface: Surface; completed?: string } | null {
  const raw = (proposal as { presentation?: unknown }).presentation;
  if (!planning.offered?.length) return null;
  const track = (point: "declined" | "rejected", reason?: string) => trackPresentation(planning, point, reason);
  if (raw === null || raw === undefined) { track("declined"); return null; }
  // Phase 3: the signed query of each analytics dataset, so a control the model chose can read it again (off unless enabled).
  const queries = Object.fromEntries(Object.entries(planning.readers.queries).flatMap(([id, q]) => {
    const signed = signQuery(planning.access.businessId, id, q.args);
    return signed ? [[id, signed]] : [];
  }));
  const made = composedSurface(raw, planning.readers.datasets, planning.access.businessId, t => t, queries, planning.readers.parts);
  if (!made.ok) { // The first issue and where it is (a component path, never text), in the event's code alphabet.
    track("rejected", [made.issues[0].code, made.issues[0].at].filter(Boolean).join(":").replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 80)); return null; }
  // completed: the server added parts of a result the composition left out (codes only: how many, and whether the layout fell back).
  // Recorded as composed by finish, once the narrative is known to fit its stored text.
  return { surface: made.surface, ...(made.completed?.length ? { completed: `completed:${made.completed.length}${made.fallback ? ":fallback" : ""}` } : {}) };
}

/**
 * The reason of a composed answer (assistant.presentation, event code alphabet, ≤ 80 or the event stores "other"):
 * completed:<n>[:fallback] when the server completed the layout, message_kept:<n> when the message stayed the answer,
 * message_longer:<message>:<prose> when the message stayed the answer because the narrative's prose was shorter
 * (plain lengths, data lines not counted), replaced:<message>:<prose> when the narrative replaced it, as the lengths in characters of the message and of the
 * prose the owner reads (citations resolved). Numbers only, never text. A large gap is a signal to look at, not proof
 * that anything was lost: prose can say the same in fewer words, or leave out what the data beside it shows.
 */
export function composedReason(completed: string | undefined, kept: number, replaced: { message: number; prose: number } | null,
  longer: { message: number; narrative: number } | null = null) {
  const parts = [completed, kept ? `message_kept:${kept}` : undefined, longer ? `message_longer:${longer.message}:${longer.narrative}` : undefined,
    replaced ? `replaced:${replaced.message}:${replaced.prose}` : undefined].filter(Boolean);
  const reason = parts.join(":");
  // By construction at most ~45 (lengths ≤ 5 digits); kept within the bound rather than lost as "other" if that changes.
  return (reason.length <= 80 ? reason : parts.slice(0, -1).join(":")) || undefined;
}

/** A copy of the surface with its prose components' text as shown (citations resolved), in component order. */
function withProse(surface: Surface, shown: string[]): Surface {
  let n = 0;
  return { ...surface, components: surface.components.map(c => c.type === "prose" ? { ...c, text: shown[n++] ?? "" } : c) };
}

/** The same surface, shown under the message instead of in place of it. */
function withoutNarrative(surface: Surface): Surface {
  const copy = { ...surface };
  delete copy.narrative;
  return copy;
}

/** One assistant.presentation event per answer offered a presentation: composed, declined or rejected. */
function trackPresentation(planning: Planning, point: "composed" | "declined" | "rejected", reason?: string) {
  planning.presentation = point;
  void trackQuietly([{ businessId: planning.access.businessId, capability: "assistant.presentation", point, mode: "live",
    ref: planning.offered!.join(",").slice(0, 120), ...(reason ? { reason } : {}) }]);
}

// The configuration review asked a question: the owner gets it as a reply, nothing is prepared or changed.
function askInstead(planning: Planning, proposal: Proposal, error: unknown): Promise<PlanResult> {
  if (!(error instanceof ConfigurationClarification)) throw error;
  const capability = proposal.action.startsWith("configuration_") ? "assistant.configuration_apply" : assistantCapability(proposal.action, proposalOperationKey(proposal));
  return trackAssistantPreparation(planning.access.businessId, capability, randomUUID(), async () => finish(planning, proposal, { message: error.message, clarifying: true }));
}

/** Continues a saved configuration plan: reviewed again against this request, renewed, then run (or shown, when it has authored content). */
async function resumeConfiguration(planning: Planning, proposal: Proposal): Promise<Step> {
  const { access, text, history, context } = planning;
  const id = proposal.changes.find(c=>c.field === "plan_id")?.value;
  if (!id || proposal.id !== null) throw new AssistantError("Zgjidh konfigurimin që dëshiron të vazhdosh.");
  const plan = await loadConfigurationPlan(access.businessId,access.userId,id,access.accessToken);
  let review: Awaited<ReturnType<typeof reviewConfigurationRequest>>;
  try { review = await timed(access, "configuration_review", () => reviewConfigurationRequest(access.businessId, text,history,plan.steps.map(s=>s.definition),{...context,configuration:plan.steps.map(s=>s.definition),originalRequest:plan.steps[0].authority.request})); }
  catch (error) { return askInstead(planning, proposal, error); }
  await renewConfigurationPlan(access.businessId,access.userId,plan,review,access.accessToken);
  if (plan.steps.some(s => containsAuthoredContent(s.definition))) return configurationContentPreview(access, await loadConfigurationPlan(access.businessId, access.userId, id, access.accessToken));
  const result=await timed(access, "configuration_execute", () => executeConfigurationPlan(access.businessId,access.userId,id,access.accessToken));
  return finish(planning, proposal, {message:result.message,configuration:result,saved:true,replacePlan:true,
    outcome:{status:result.state,action:"configuration_apply",reference:{table:"business_operation_plans",id}}});
}

/** A new configuration plan: its steps are validated (repaired up to the fourth attempt), reviewed, prepared and run (or shown). */
async function applyConfigurationSteps(planning: Planning, proposal: Proposal, attempt: number): Promise<Step> {
  const { access, text, history, context } = planning;
  const raw = proposal.changes.find(c => c.field === "steps")?.value;
  if (!raw || proposal.id !== null) throw new AssistantError("Mungojnë hapat e konfigurimit.");
  let steps: ReturnType<typeof parseConfigurationSteps>;
  try { steps = parseConfigurationSteps(JSON.parse(raw)); }
  catch (error) {
    if (attempt >= 3) throw new AssistantError("Plani i konfigurimit nuk kaloi validimin. Nuk u ndryshua biznesi.");
    context.configurationRepair = {rejected:raw, diagnostic:error instanceof OperationError ? error.message : "Invalid configuration structure", instruction:"Repair this same plan. References may contain only id:{step:priorZeroBasedIndex,output:'id'}, must target a preceding creation of the same entity type, must include that index in after, and must omit input.id. Omit references entirely when unused. Do not invent business facts or change scope. No effects have executed."};
    return RETRY;
  }
  for (const step of steps) if (step.key === "workflow.configure") step.input.request = text;
  let review: Awaited<ReturnType<typeof reviewConfigurationRequest>>;
  try { review = await timed(access, "configuration_review", () => reviewConfigurationRequest(access.businessId, text, history, steps, context)); }
  catch (error) { return askInstead(planning, proposal, error); }
  const plan = await timed(access, "configuration_execute", () => prepareConfigurationPlan(access.businessId, access.userId, steps, review, access.accessToken));
  if (steps.some(containsAuthoredContent)) return configurationContentPreview(access, plan);
  const result = await timed(access, "configuration_execute", () => executeConfigurationPlan(access.businessId, access.userId, plan.id, access.accessToken));
  return finish(planning, proposal, { message: [result.message,review.remainingQuestion].filter(Boolean).join("\n\n"), configuration: result, saved: true, replacePlan: true,
    outcome: {status: result.state, action: "configuration_apply", reference: {table: "business_operation_plans", id: plan.id}} });
}

async function planAutomation(planning: Planning, proposal: Proposal): Promise<Step> {
  const { access, text } = planning;
  const automation = await buildAutomationProposal({ mode: "plan", businessId: access.businessId, userId: access.userId,
    request: text, intent: proposal.automation });
  const actionPlan = toActionPlan(automation, text, proposal.automation!.clarificationQuestions);
  // Do not echo model-authored claims of readiness/success or issue a mutation ticket.
  return { actionPlan, message: "Ja plani për shqyrtim. Kontrollo gatishmërinë e secilit hap më poshtë. Asgjë nuk është ruajtur, aktivizuar ose publikuar." };
}

async function clarifyAutomation(planning: Planning, proposal: Proposal): Promise<Step> {
  const { access, text, context } = planning;
  const card = (context.workflow as WorkflowCard | undefined) ?? await loadAssistantWorkflow(access);
  const automation = await buildAutomationProposal({ businessId: access.businessId, userId: access.userId,
    revision: card.workspace.revision, publishedVersionId: card.workspace.publishedVersionId,
    request: text, intent: proposal.automation, before: card.workspace.graph, after: card.workspace.graph, operations: [] });
  return finish(planning, proposal, { message: automationMessage(automation), automation, clarifying: true, workflow: { ...card, simulation: simulateAutomation(card.workspace.graph, card.workspace.graph, automation), semanticSummary: summarizeWorkflowChanges(card.workspace.graph, card.workspace.graph, card.workspace.revision, card.workspace.publishedVersionId, automation) } });
}

async function importProducts(planning: Planning, proposal: Proposal): Promise<Step> {
  const { access } = planning;
  assertEnabled(access, proposal.action);
  const csvs = planning.materials.filter(m => /\.csv$/i.test(m.name));
  if (csvs.length !== 1) return finish(planning, proposal, { message: "Ngarko një CSV për vlerësim dhe miratim në grup.", clarifying: true });
  try {
    const source = await openImportSource(access, csvs[0].text, csvs[0].name);
    if (proposal.changes.length) {
      const selected = JSON.parse(proposal.changes[0].value);
      if (!Array.isArray(selected) || !selected.length || selected.some(f => !importFields.includes(f))) throw Error("Fusha importi të pavlefshme.");
      source.fields = [...new Set(selected)] as ImportField[];
    }
    return finish(planning, proposal, { message: "Skedari është gati për vlerësim. Para ruajtjes do të shohësh ndryshimet për miratim.", productImport: source }); }
  catch (e) { throw new AssistantError((e as Error).message); }
}

/** A workflow action: loads the workflow when needed, checks a draft's wiring (repairing it), then applies through the workflow writer. */
async function planWorkflow(planning: Planning, proposal: Proposal): Promise<Step> {
  const { access, text, history, context, ui } = planning;
  assertEnabled(access, proposal.action);
  if (!["workflow_load", "workflow_read", "workflow_catalog"].includes(proposal.action) && ui?.workflowSelection?.dirty) throw new AssistantError("Ke ndryshime të paruajtura në editor. Ruaji para se Agjenti të ndryshojë rrjedhën.");
  if (proposal.action === "workflow_load" || (!context.workflow && !["workflow_read", "workflow_catalog"].includes(proposal.action))) {
    context.workflow = await loadAssistantWorkflow(access);
    return RETRY;
  }
  if (proposal.action === "workflow_draft") {
    if (!proposal.automation) {
      repairWorkflow(planning, "workflow_draft requires a non-null automation object with requestedBehaviors, assumptions and clarificationQuestions.", proposal);
      return RETRY;
    }
    try {
      const base = (context.workflow as WorkflowCard).workspace.graph;
      const candidate = applyWorkflowOperations(base, proposal.changes.find(change => change.field === "operations")?.value ?? "", text);
      const problems = workflowProblems(candidate);
      // An intentionally empty reset is a draft, never publishable. All actual
      // processes must have valid wiring before offering the owner's review.
      const emptyReset = candidate.version === 2 && !candidate.flows.length && (() => { const ops = JSON.parse(proposal.changes.find(change => change.field === "operations")?.value ?? "[]"); return ops.length === 1 && ops[0].op === "reset"; })();
      if (problems.length && !emptyReset) {
        repairWorkflow(planning, "Correct the reported node IDs and ports. Rewrite the full operations against the original graph, not the invalid candidate. Remove unreachable unused nodes or reconnect them; do not repeat the same invalid patch.", { proposal, candidate, validation: validateVisualGraph(candidate).errors });
        return RETRY;
      }
    } catch (error) {
      if (!(error instanceof WorkflowProposalError)) throw error;
      repairWorkflow(planning, error.message, proposal);
      return RETRY;
    }
  }
  const pendingGraph = planning.pendingWorkflow?.values.graph ?? planning.recoveredPlan?.visualDraft?.graph;
  // Publish a pending candidate through the same draft writer first. Its
  // identity, scope and current request are independently reviewed below.
  const applied = pendingGraph && proposal.action === "workflow_publish" ? { ...proposal, action: "workflow_draft" as const, changes: [] } : proposal;
  return finish(planning, applied, await applyRequestedWorkflow(access, applied, text, history, (context.workflow as WorkflowCard | undefined)?.workspace.revision, pendingGraph));
}

/** A search runs on the server and its result joins the context for the next attempt; the same search twice is a repair. */
async function runSearch(planning: Planning, proposal: Proposal): Promise<Step> {
  // The same search twice in one request returns the same server facts: point the model at the result it already has.
  // Identity by the checked arguments: the same reader asked the same thing in other words is the same search.
  const searchKey = searchIdentity(proposal.changes);
  if (planning.searchKeys.includes(searchKey) || planning.searchKeys.length >= MAX_SEARCHES) {
    const repeated = planning.searchKeys.includes(searchKey);
    planning.readers[repeated ? "repeated" : "limited"]++;
    void trackQuietly([{ businessId: planning.access.businessId, capability: "assistant.reader", point: repeated ? "repeated" : "limit", mode: "live",
      ref: String(proposal.changes.find(c => c.field === "kind")?.value ?? "unknown").slice(0, 40) }]);
    repairProposal(planning, repeated ? "repeated_search" : "search_limit", proposal);
    return RETRY;
  }
  const search = Object.fromEntries(proposal.changes.map(c => [c.field, c.value]));
  // A reader whose arguments do not fit its contract goes back to the model with the contract, like any invalid search.
  const checked = isReaderKind(search.kind) ? readerArgs(search.kind, search) : null;
  if (checked && !checked.ok) {
    // Which argument its contract refused (the key only), so a refused read is visible in the reader's events.
    void trackQuietly([{ businessId: planning.access.businessId, capability: "assistant.reader", point: "invalid", mode: "live",
      ref: String(search.kind).slice(0, 40), reason: `contract:${checked.field}`.replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 80) }]);
    repairProposal(planning, `unsupported_search: ${checked.reason}`, proposal);
    return RETRY;
  }
  planning.searchKeys.push(searchKey);
  planning.readers.kinds.push(String(search.kind ?? "unknown").slice(0, 40));
  let searched: Awaited<ReturnType<typeof searchContext>> | Awaited<ReturnType<typeof runReader>>;
  const collectedBefore = new Set(Object.keys(planning.readers.datasets));
  try {
    searched = checked?.ok
      ? await atStage("search", () => timed(planning.access, "reader", () => runReader(planning.access, search.kind, checked.args, planning.readers)))
      : await atStage("search", () => timed(planning.access, "reader", () => searchContext(planning.access, proposal, planning.productSetup)));
  }
  catch (error) {
    // A search the server cannot run as asked goes back to the model with the reason, like any invalid proposal.
    if (!(error instanceof OperationError) || error.code !== "invalid_input") throw error;
    repairProposal(planning, `unsupported_search: ${error.message}`, proposal);
    return RETRY;
  }
  // A reading the evidence budget cut: its datasets rest only on the fitted facts (readers.ts runReader), and a partial
  // answer still never shows them, as it cannot say what the cut left out.
  if (checked?.ok && "reason" in searched && typeof searched.reason === "string" && searched.reason.startsWith("evidence_budget:"))
    planning.cutReads.push(...Object.keys(planning.readers.datasets).filter(id => !collectedBefore.has(id)));
  readDataCollected(planning, checked?.ok ? String(search.kind) : null, searched as ReadResult, collectedBefore);
  planning.resultBlocks = searchBlocks(searched, planning.productSetup ?? unknownProductSetup());
  // Phase 4: a product, customer or order search is also an entity collection a composition may bind (never sent to the model).
  if (!checked?.ok) for (const [key, dataset] of Object.entries(searchDatasets(searched as Record<string, unknown>, planning.access.businessId, planning.readers.timezone))) {
    const id = key in planning.readers.datasets ? `${key}_${planning.searchKeys.length}` : key;
    if (Object.keys(planning.readers.datasets).length < LIMITS.datasets && !(id in planning.readers.datasets)) planning.readers.datasets[id] = dataset;
  }
  const shownAsTable = planning.resultBlocks.length > 0;
  markSuperseded(planning);
  // Earlier results of this request stay facts the model can combine (a customer's id, then that customer's orders).
  const earlier = planning.context.searchResult as Record<string, unknown> | undefined;
  if (earlier) {
    const { note: _note, display: _display, ...result } = earlier;
    void _note; void _display;
    planning.context.earlierSearchResults = [...(planning.context.earlierSearchResults as unknown[] | undefined ?? []), result];
  }
  if (planning.searchKeys.length >= MAX_SEARCHES)
    planning.context.searchLimit = `This request has run its ${MAX_SEARCHES} searches. Answer now from data.searchResult and data.earlierSearchResults with action clarify, saying plainly what those results do not contain.`;
  planning.context.searchResult = { ...searched,
    ...(shownAsTable ? { display: "table" } : {}),
    note: `Server result of the search you proposed for the current request. If it answers the request, reply now with action clarify and the answer in message; never repeat the same search.${shownAsTable
      ? " display table: if you reply with clarify, the owner sees these rows (and groups) as a table under your message, so do not list them again; give the answer and the exact counts in one or two sentences, naming products only when the answer is about specific ones." : ""}` };
  return RETRY;
}

/** The row an update acts on, from this request's searches or the loaded records; the profile is the business itself. */
function expectedRow(planning: Planning, proposal: Proposal): Row {
  const kind = proposal.action.split("_")[0];
  const initial = planning.context[kind] as { rows: Row[] } | undefined;
  const searches = [planning.context.searchResult, ...(planning.context.earlierSearchResults as unknown[] | undefined ?? [])] as
    ({ kind?: string; rows?: Row[] } | undefined)[];
  const expected = [
    ...searches.flatMap(searched => searched?.kind === kind ? searched.rows ?? [] : []),
    ...(initial?.rows ?? []),
  ].find(
    (row) =>
      row.id === (kind === "profile" ? planning.access.businessId : proposal.id),
  );
  if (!expected)
    throw new AssistantError(
      "Elementi nuk u identifikua qartë. Specifiko emrin e saktë.",
    );
  return expected;
}

/** Removing "the listed products" means the catalog page's current search and filter. */
function bindListedRemoval(planning: Planning, proposal: Proposal) {
  if (!planning.access.modules.includes("products")) throw new AssistantError("Produktet nuk janë aktivë në këtë biznes.");
  const change = proposal.changes.find(c => c.field === "input");
  if (!change) return;
  const input = JSON.parse(change.value);
  if (input.scope !== "listed") return;
  const ui = planning.ui;
  if (ui?.page !== "products") throw new AssistantError("Hap katalogun ose përcakto produktet që dëshiron të heqësh.");
  change.value = JSON.stringify({ scope: "listed", query: ui.searchQuery ?? "", status: ui.filters?.status ?? "all" });
}

/**
 * The form for an operation proposal, signed for this business, or null to prepare it as before (forms need composed
 * answers and interactions; the operation must be one a form may prepare, with its module on and a target that is this
 * business's own record). The model's values are suggestions for the operation's own fields; the target's current
 * values fill the rest. Nothing is prepared or changed: the owner submits it to the operation route.
 */
async function offeredForm(planning: Planning, proposal: Proposal): Promise<(OperationFormDescriptor & { signature: string }) | null> {
  const { access } = planning;
  const key = proposal.changes.find(c => c.field === "key")?.value;
  const track = (point: "offered" | "off" | "invalid", reason?: string) => void trackQuietly([{ businessId: access.businessId, capability: "assistant.operation_form", point, mode: "live",
    ref: String(key ?? "").slice(0, 40), ...(reason ? { reason } : {}) }]);
  if (!planning.surfaces || !interactionsOn()) { track("off", "interactions"); return null; }
  if (!isFormOperation(key) || !access.modules.includes(operationCatalog[key].module) || (key.startsWith("product.") && access.catalogSource === "external")) { track("invalid", "operation"); return null; }
  let suggested: Record<string, unknown> = {};
  try { const raw = JSON.parse(proposal.changes.find(c => c.field === "input")?.value ?? "{}"); if (raw && typeof raw === "object" && !Array.isArray(raw)) suggested = raw; } catch { /* no suggestions */ }
  const id = typeof suggested.id === "string" ? suggested.id : undefined;
  if ((TARGETED[key] === "required" && !id) || (TARGETED[key] === "none" && id)) { track("invalid", "target"); return null; }
  let current: Record<string, unknown> = {};
  if (id) {
    const table = key.startsWith("product.") ? "products" : "knowledge_entries";
    const columns = key.startsWith("product.") ? "id,name,description,sku,price_amount,currency,is_active,archived_at" : "id,title,body,is_active";
    const row = /^[0-9a-f-]{36}$/i.test(id) ? await createServiceSupabase().from(table).select(columns).eq("business_id", access.businessId).eq("id", id).maybeSingle() : null;
    if (!row || row.error || !row.data || (row.data as unknown as { archived_at?: unknown }).archived_at) { track("invalid", "target"); return null; }
    current = row.data as unknown as Record<string, unknown>;
  }
  const currencies = key.startsWith("product.") ? await businessCurrencies(access.businessId) : [];
  const form = signDescriptor("form", access.businessId, operationForm(key, { ...current, ...suggested }, { currencies, ...(id ? { target: id } : {}) }));
  track(form ? "offered" : "off");
  return form;
}

/** The currencies a product form offers: the business's own product currencies, and ALL and EUR. */
async function businessCurrencies(businessId: string) {
  const { data } = await createServiceSupabase().from("products").select("currency").eq("business_id", businessId).is("archived_at", null).limit(1000);
  return [...new Set(["ALL", "EUR", ...((data ?? []) as { currency: string | null }[]).map(r => r.currency).filter((c): c is string => typeof c === "string" && /^[A-Z]{3}$/.test(c))])];
}

/** Every other action becomes a reviewed proposal with a ticket; nothing is saved before the owner confirms. */
async function prepareChange(planning: Planning, proposal: Proposal, registeredOperations: Set<string>): Promise<Step> {
  if (proposal.action === "operation") {
    const key = proposal.changes.find(change => change.field === "key")?.value;
    if (!key || !registeredOperations.has(key)) {
      repairProposal(planning, "unregistered_operation", proposal);
      return RETRY;
    }
  }
  // An order or booking for a customer: their conversation's own form opens filled from it; nothing is prepared or saved.
  if (proposal.action === "operation" && proposal.changes.find(c => c.field === "key")?.value === "conversation.form") {
    let input: unknown = null;
    try { input = JSON.parse(proposal.changes.find(c => c.field === "input")?.value ?? "null"); } catch { /* refused below */ }
    const { access } = planning;
    const opened = await openConversationForm({ businessId: access.businessId, slug: access.session?.slug ?? "", modules: access.modules,
      origin: access.session ? appOrigin(access.session.request) : (process.env.NEXT_PUBLIC_APP_URL ?? "") }, input, proposal.message);
    void trackQuietly([{ businessId: access.businessId, capability: "assistant.conversation_form", point: opened.refused ? "refused" : "offered", mode: "live",
      ...(opened.refused ? { reason: opened.refused } : {}) }]);
    // A conversation the planner did not find or name: it searches again instead of the owner reading a refusal.
    if (opened.refused === "input" || opened.refused === "conversation" || opened.refused === "form" || opened.refused === "not_found") {
      repairProposal(planning, "conversation_form_target", proposal);
      return RETRY;
    }
    return { message: opened.message, ...(opened.blocks?.length ? { blocks: opened.blocks } : {}) };
  }
  // Phase 4b: several inputs missing for an allowed operation; the owner fills a form instead of answering one question at a time.
  if (proposal.action === "operation" && proposal.changes.find(c => c.field === "form")?.value === "true") {
    const form = await offeredForm(planning, proposal);
    if (form) {
      // The form as a stored surface (history shows it read-only); the signed descriptor goes to the live reply only.
      const { signature: _signature, ...shown } = form; void _signature;
      const surface = formSurface(shown, planning.access.businessId);
      return { message: proposal.message, form, ...(surface ? { blocks: [surface] } : {}) };
    }
  }
  if (planning.selectedProducts.length && !["clarify", "operation", "operation_plan", "operation_resume"].includes(proposal.action)) return { message: "Për ndryshimet e produkteve zgjidh një produkt. Një workflow mund ta lidhësh me disa produkte njëherësh." };
  const expected = proposal.action.endsWith("_update") ? expectedRow(planning, proposal) : undefined;
  if (proposal.action === "operation" && proposal.changes.find(c => c.field === "key")?.value === "product.remove") bindListedRemoval(planning, proposal);
  // Review grounding before issuing the ticket; execution saves that exact ticket.
  if (proposal.action === "operation" || proposal.action === "operation_plan") {
    const values = Object.fromEntries(proposal.changes.map(c => [c.field, c.value]));
    const steps = proposal.action === "operation"
      ? [{ key: values.key, input: JSON.parse(values.input) }]
      : JSON.parse(values.steps);
    if (Array.isArray(steps) && steps.some(containsAuthoredContent))
      try { await reviewConfigurationRequest(planning.access.businessId, planning.text, planning.history, steps, planning.context); }
      catch (error) { return askInstead(planning, proposal, error); }
  }
  const prepared = await prepareProposal(planning.access, proposal, planning.timezone, expected);
  return finish(planning, proposal, prepared);
}

/** What the server does with the model's proposal on this attempt. */
function handleProposal(planning: Planning, proposal: Proposal, attempt: number, registeredOperations: Set<string>): Promise<Step> {
  // A search and a plain answer only read; anything else may prepare, save or execute, so a failure after it is uncertain.
  if (proposal.action !== "search" && !(proposal.action === "clarify" && !proposal.automation)) { planning.effectPossible = true; markPossibleEffect(); }
  if (proposal.action === "configuration_resume") return resumeConfiguration(planning, proposal);
  if (proposal.action === "configuration_apply") return applyConfigurationSteps(planning, proposal, attempt);
  if (proposal.action === "automation_plan") return planAutomation(planning, proposal);
  if (proposal.action === "clarify" && proposal.automation && planning.access.modules.includes("workflows")) return clarifyAutomation(planning, proposal);
  if (proposal.action === "product_import") return importProducts(planning, proposal);
  if (proposal.action.startsWith("workflow_")) return planWorkflow(planning, proposal);
  if (proposal.action === "search") return runSearch(planning, proposal);
  return prepareChange(planning, proposal, registeredOperations);
}

export async function planRequest(
  access: Access,
  text: string,
  history: { role: "user" | "assistant"; content: string }[],
  uiContext?: AssistantUIContext,
  pendingToken?: string,
  materials: AssistantMaterial[] = [],
  assistantName?: string,
  recoveredPlan?: RecoverablePlan,
  planningPreferences: PlanningPreferences = {},
): Promise<PlanResult> {
  const ui = parseUIContext(uiContext);
  if (!process.env.OPENAI_API_KEY)
    throw withFailureKind(new AssistantError("Asistenti AI nuk është konfiguruar ende."), "infrastructure", "configuration");
  const read = await atStage("context", () => timed(access, "context", () => readPlanning(access, ui, pendingToken, recoveredPlan, planningPreferences)));
  const planning: Planning = { access, text, history, materials, assistantName, ui, recoveredPlan, ...read, repairs: { workflow: 0, proposal: 0 }, searchKeys: [], resultBlocks: [], cutReads: [],
    readers: newReaderTurn(), usage: { calls: 0, input: 0, output: 0, cached: 0, reasoning: 0 }, modelStarted: 0, calls: [], readUnits: [], // Model-composed replies follow the business's "Raporti i përbërë" switch (businesses.assistant_surfaces), on by the
    // owner's decision for Zana Store on 2026-12-11; off, the turn is exactly today's.
    surfaces: false };
  const display = await timed(access, "context", () => assistantDisplay(createServiceSupabase(), access.businessId));
  planning.surfaces = display.surfaces;
  planning.switches = display.switches;
  // Dates and read times of the datasets in the business's zone (the turn's planning zone follows the calendar).
  planning.readers.timezone = display.timezone;
  const client = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
    timeout: 45_000,
    maxRetries: 0,
  });
  const registeredOperations = new Set(assistantOperationCatalog().map(operation => operation.key));
  const started = Date.now();
  // Null while it runs. A throw is also recorded as gave_up, with the code of why (planning.failure); the request
  // itself is tracked as assistant.turn.
  let answered: boolean | null = null;
  try {
    // P0-3: a model that failed its contract after reading gives the owner what was read, marked as partial; any other
    // failure, or one after a proposal that could change data, is thrown as before.
    const step = await planAttempts(planning, client, ui, registeredOperations).catch((error: unknown) => {
      const recovered = recoverFromReadings(planning, error);
      if (recovered) return recovered;
      throw error;
    });
    answered = step !== null && !planning.recovered;
    return step ?? recoverFromReadings(planning, null) ?? {
      message:
        "Nuk arrita ta përcaktoj veprimin. Më trego emrin e rrjedhës ose elementit dhe ndryshimin që dëshiron.",
    };
  } catch (error) {
    // A business restriction refused before anything changed is neutral (refused); anything else stays gave_up, with
    // its kind: model contract and provider failures are marked where they are thrown, the rest is infrastructure.
    if (!planning.failure && isHarmlessRestriction(error, true)) planning.failure = { reason: failureKindOf(error)?.detail ?? restrictionCode(error) ?? failureCode(error), kind: "restriction", restriction: true };
    else if (!planning.failure && !(error instanceof AssistantError)) {
      const code = failureCode(error);
      withFailureKind(error, "infrastructure", code);
      planning.failure = { reason: `${stageOf(error) ?? "planner"}:${code}`.slice(0, 80), kind: "infrastructure" };
    }
    planning.failure ??= { reason: "refused" };
    throw error;
  } finally {
    trackPlanning(planning, answered, Date.now() - started);
    timingOf(planning.access)?.planner(planning.usage);
  }
}

/** Codes and numbers only: never the request, a reply or anything a reader returned. */
function trackPlanning(planning: Planning, answered: boolean | null, ms: number) {
  const { readers, usage } = planning;
  const { failure } = planning;
  // A partial answer (P0-3) is its own exit, with the planner failure it recovered from as the reason.
  if (answered !== null && planning.recovered) void trackQuietly([{ businessId: planning.access.businessId, capability: "assistant.planning", point: planning.recovered, mode: "live",
    durationMs: ms, ...(failure ? { reason: failure.reason } : {}), ref: `reads:${readers.reads.length}:calls:${usage.calls}:repairs:${planning.repairs.proposal + planning.repairs.workflow}` }]);
  else if (answered !== null) void trackQuietly([{ businessId: planning.access.businessId, capability: "assistant.planning", point: answered ? "answered" : "gave_up", mode: "live",
    durationMs: ms, ref: `reads:${readers.reads.length}` }]);
  // Planning that threw: why (a code with the field and numbers, never the text), and what it cost to get there.
  else if (failure) void trackQuietly([{ businessId: planning.access.businessId, capability: "assistant.planning", point: failure.restriction ? "refused" : "gave_up", mode: "live",
    durationMs: ms, reason: failure.reason, ref: `reads:${readers.reads.length}:calls:${usage.calls}:repairs:${planning.repairs.proposal + planning.repairs.workflow}` }]);
  console.info("[assistant.planning]", JSON.stringify({ business: planning.access.businessId, ms, answered,
    ...(failure ? { failure: failure.reason, failureKind: failure.kind ?? null, issues: failure.issues ?? [] } : {}), ...(planning.recovered ? { recovered: planning.recovered } : {}), modelStarted: planning.modelStarted, modelCalls: usage.calls,
    repairs: planning.repairs, ...(planning.escapedAnswer ? { escapedLineBreaks: "repair_asked" } : {}),
    tokens: { input: usage.input, output: usage.output, cached: usage.cached, reasoning: usage.reasoning },
    // Per call (planner-calls.ts): which attempt, how long, which model, the schema and instructions fingerprints, the
    // cache settings sent and its own tokens (null: not reported). usage says whether the calls add up to tokens above.
    calls: planning.calls.map(c => [c.attempt, c.ms, c.status, c.model, c.schema, c.instructions, c.input, c.cached, c.output, c.reasoning]),
    cache: PLANNER_CACHE_SETTINGS, usage: reconcilePlannerCalls(planning.calls, usage),
    searches: planning.readers.kinds,
    reads: readers.reads.map(r => [r.kind, r.status, r.ms, r.tokens]), evidenceTokens: readers.tokens, repeated: readers.repeated, limited: readers.limited,
    cited: readers.cited, citedUnique: readers.citedUnique, sourcesOmitted: readers.sourcesOmitted, fabricated: readers.fabricated, quoted: readers.quoted,
    // Analytics and other datasets on the turn: shapes and sizes only, never values.
    datasets: Object.values(readers.datasets).map(d => [d.shape, JSON.stringify(d).length]),
    // Generative UI: datasets offered on the last answer call and what became of the composition (codes only).
    presentation: planning.offered ? { offered: planning.offered.length, outcome: planning.presentation ?? null } : null,
    // T0 (planner-stream.ts): per streamed call [first answer character ms, first delta ms, deltas, deltas equal the text].
    ...(planning.streamed ? { stream: planning.streamed.map(r => [r.firstAnswerMs ?? null, r.firstDeltaMs ?? null, r.deltas, r.matched]) } : {}) }));
}

/** P0-3: the owner's text of a partial answer. Fixed server text: it says what the reply is, never what the request meant. */
export const PARTIAL_FROM_READINGS = "Nuk arrita ta përfundoj përgjigjen. Më poshtë është vetëm ajo që lexova për këtë kërkesë, pa përfundime prej saj; pjesa tjetër e kërkesës mbeti pa përgjigje. Mund ta pyesësh përsëri, një pjesë në një kohë.";

/**
 * P0-3: the readings this turn already collected, as a partial reply, when the planner stops without an answer: its
 * proposals broke the contract after every repair, its output could not be read, or its attempts ran out (error null).
 * Deterministic and free: no model call, no read, no query; the reply goes through `finish` like any answer (Sources,
 * currency parts, the last search's tables), with the fixed text above. The Stage 1 supplementary section is left out
 * (no units): its dispositions stay those of a turn without an answer, and the switch does not change this reply.
 * Null, so the original failure stands, when: the failure is not the model's contract (provider, infrastructure, a
 * business restriction, a check); any proposal of the turn could prepare, save or execute; or nothing read can be shown.
 * Only readings whose facts fitted the evidence budget are used, and none the budget cut (report §19, S1); no reader
 * dataset is shown, so no positional key can bind the wrong finding (S2).
 */
function recoverFromReadings(planning: Planning, error: unknown): PlanResult | null {
  if (error !== null && failureKindOf(error)?.kind !== "model_contract") return null;
  if (planning.effectPossible || possibleEffect() === true) return null;
  const cut = new Set(planning.cutReads);
  const readings = planning.readers.readings.filter(r => !r.ids.some(id => cut.has(id)));
  const proposal: Proposal = { action: "clarify", id: null, changes: [], message: PARTIAL_FROM_READINGS };
  const saved = { readUnits: planning.readUnits, readings: planning.readers.readings, offered: planning.offered };
  // No composition was asked for this reply: nothing is recorded as the model's presentation choice.
  Object.assign(planning, { readUnits: [], offered: undefined });
  planning.readers.readings = readings;
  // Single values (a count, one currency's amount) of analytics readings that fitted and were not cut, and are not
  // already a currency part of a reading split by currency (shown by the parts block).
  const parted = new Set(saved.readings.flatMap(r => r.ids));
  planning.recoveryValues = Object.entries(planning.readers.datasets).flatMap(([id, d]) =>
    d.shape === "scalar" && d.provenance.reader === "assistant.reader.analytics" && id in planning.readers.queries && !cut.has(id) && !parted.has(id) ? [id] : []);
  const result = finish(planning, proposal, { clarifying: true, message: PARTIAL_FROM_READINGS });
  planning.recoveryValues = undefined;
  // A reply that shows nothing read would only restate the failure: the original one stands.
  if (!result.blocks?.length) {
    Object.assign(planning, { readUnits: saved.readUnits, offered: saved.offered });
    planning.readers.readings = saved.readings;
    return null;
  }
  planning.failure ??= { reason: "attempts_exhausted", kind: "model_contract" };
  planning.recovered = "partial_from_readings";
  return result;
}

async function planAttempts(planning: Planning, client: OpenAI, ui: ReturnType<typeof parseUIContext>, registeredOperations: Set<string>): Promise<PlanResult | null> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const flowId = ui?.workflowSelection?.flowId;
    const loadedGraph = (planning.context.workflow as WorkflowCard | undefined)?.workspace.graph;
    if (flowId && loadedGraph && (loadedGraph.version !== 2 || !loadedGraph.flows.some(flow => flow.id === flowId)))
      throw new AssistantError("Rrjedha e zgjedhur nuk ekziston më. Zgjidhe përsëri në editor.");
    const proposal = await atStage("model", () => askModel(planning, client, attempt));
    if (proposal === RETRY) { timingOf(planning.access)?.repair(); continue; }
    const step = await atStage("proposal", () => handleProposal(planning, proposal, attempt, registeredOperations));
    if (step !== RETRY) return step;
  }
  return null;
}
/** The same immutable configuration plan, now requiring review of authored content. */
function configurationContentPreview(access: Access, plan: ConfigurationPlan): Promise<PlanResult> {
  return trackAssistantPreparation(access.businessId, "assistant.configuration_apply", plan.id, async () => {
    const ticket: Ticket = { purpose: "business-assistant-v1", businessId: access.businessId, userId: access.userId,
      action: "configuration_apply", id: plan.id, expires: Math.min(...plan.steps.map(s => s.authority.expires)),
      before: null, values: { fingerprint: plan.fingerprint } };
    return { message: "Shqyrto përmbajtjen e përgatitur nga biseda. Ruhet vetëm versioni që miraton.",
      preview: { title: "Mirato përmbajtjen dhe ndryshimet", fields: plan.steps.map((step, i) => ({
        label: `${i + 1}. ${operationCatalog[step.definition.key as OperationKey].title}`, before: "—",
        after: step.prepared ? step.prepared.preview.fields.map(f => `${f.label}: ${f.after}`).join("\n")
          : JSON.stringify(step.definition.input, null, 2),
      })) }, token: encryptSecret(JSON.stringify(ticket)) };
  });
}
/** A structured form submission can prepare a review; the existing ticket is required to save it. */
export async function prepareBookingSelection(access: Access, selection: unknown) {
  if (!selection || typeof selection !== "object") throw new AssistantError("Të dhënat e takimit janë të pavlefshme.");
  const fields = selection as Record<string, unknown>;
  const timezone = await timezoneFor(access.businessId);
  if (fields.timezone !== timezone) throw new AssistantError("Zona kohore ndryshoi. Kërko përsëri oraret e lira.");
  const mapping = { serviceId: "service_id", date: "date", time: "time", name: "customer_name", contact: "customer_contact" };
  const changes = Object.entries(mapping).map(([key, field]) => {
    const value = fields[key];
    if (typeof value !== "string") throw new AssistantError("Plotëso të dhënat e takimit.");
    return { field, value };
  });
  return prepareProposal(access, { action: "booking_create", id: null, changes, message: "Rishiko takimin para se ta ruash." }, timezone);
}
/** Every request the Assistant prepares is recorded as a capability entry and exit. */
export async function prepareProposal(access: Access, p: Proposal, timezone: string, expected?: Row): Promise<PlanResult> {
  return trackAssistantPreparation(access.businessId, assistantCapability(p.action, proposalOperationKey(p)), randomUUID(),
    () => prepareProposalOnce(access, p, timezone, expected),
    error => isHarmlessRestriction(error, true) ? failureKindOf(error)?.detail ?? restrictionCode(error) ?? failureCode(error) : undefined);
}
async function prepareProposalOnce(
  access: Access,
  p: Proposal,
  timezone: string,
  expected?: Row,
): Promise<PlanResult> {
  p = readProposal(p);
  assertEnabled(access, p.action);
  // Normalize old planner vocabulary at preparation, while already-issued
  // tickets retain their reviewed semantics until their short expiry.
  if (p.action === "agent_update") {
    if (p.changes.length !== 1 || p.changes[0].field !== "instructions")
      throw new AssistantError("Ndryshimi i komunikimit kërkon udhëzimet e agjentit.");
    p = { action: "operation", id: null, message: "Shqyrto udhëzimet e reja. Pas konfirmimit, Agjenti i përdor në përgjigjet e reja.", changes: [
      { field: "key", value: "agent.communication" },
      { field: "input", value: JSON.stringify({ id: p.id, mode: "apply", instructions: p.changes[0].value }) },
    ] };
  }
  if (p.action === "clarify") return { clarifying: true, message: p.message, ...(p.choices?.length?{choices:p.choices}:{}) };
  await assertCustomProcessChange(access.businessId, p.action);
  if (p.action.startsWith("workflow_")) return prepareWorkflow(access, p, expected?.revision as number | undefined);
  if (p.action === "operation_plan" || p.action === "operation_resume") {
    const fields = Object.fromEntries(p.changes.map(change => [change.field, change.value]));
    const plan = p.action === "operation_resume"
      ? await resumeOperationPlan(access.businessId, access.userId, fields.plan_id, access.accessToken)
      : await prepareOperationPlan(access.businessId, access.userId, JSON.parse(fields.steps), access.accessToken);
    const ticket: Ticket = { purpose: "business-assistant-v1", businessId: access.businessId, userId: access.userId, action: p.action,
      id: plan.id, expires: Date.now() + 600000, before: null, values: { plan } };
    return { message: p.message, preview: plan.preview, token: encryptSecret(JSON.stringify(ticket)) };
  }
  if (p.action === "operation") {
    const changes = Object.fromEntries(p.changes.map(change => [change.field, change.value]));
    let input: unknown;
    try { input = JSON.parse(changes.input); } catch { throw new AssistantError("Mungojnë të dhënat e veprimit."); }
    const { operation, token } = await operationTicket(access, changes.key, input, operation => {
      if (operation.key === "agent.communication" && expected
        && (operation.snapshot.before as Row)?.updated_at !== expected.updated_at)
        throw new AssistantError("Të dhënat ndryshuan gjatë analizës. Provo kërkesën përsëri.");
    });
    return { message: operation.key === "product.remove" ? `${operation.preview.title}: ${operation.preview.subject}. Shqyrto listën dhe konfirmo. Asgjë nuk është ndryshuar ende.` : p.message,
      preview: operation.preview, token, ...(operation.key === "product.remove" ? { replacePlan: true } : {}) };
  }
  const kind = p.action.split("_")[0];
  const before = p.action.endsWith("_update")
    ? await loadRow(access, kind, p.id ?? access.businessId)
    : null;
  if (
    expected &&
    before &&
    (expected.updated_at !== before.updated_at ||
      expected.revision !== before.revision ||
      (kind === "agent" && expected.instructions !== before.instructions))
  )
    throw new AssistantError(
      "Të dhënat ndryshuan gjatë analizës. Provo kërkesën përsëri.",
    );
  let inputBefore = before;
  if (kind === "booking" && before)
    inputBefore = {
      ...before,
      ...zonedParts(String(before.starts_at), timezone),
    };
  const values = valuesFor(p, inputBefore, timezone);
  if (p.action === "service_create") values.is_active = false;
  let serviceName: string | undefined;
  let serviceVersion: Ticket["serviceVersion"];
  if (kind === "booking" || kind === "availability") {
    const service = await loadRow(access, "service", String(values.service_id));
    if (
      values.status !== "cancelled" &&
      (!service.is_active || !service.booking_enabled)
    )
      throw new AssistantError("Ky shërbim nuk është aktiv për rezervime.");
    serviceName = String(service.name);
    serviceVersion = {
      id: String(service.id),
      updatedAt: String(service.updated_at),
    };
    if (kind === "booking")
      values.ends_at = new Date(
        Date.parse(String(values.starts_at)) +
          Number(service.duration_minutes) * 60000,
      ).toISOString();
    if (kind === "availability") {
      let slots;
      try {
        slots = await availableSlots(
          access.businessId,
          String(values.service_id),
          String(values.date),
        );
      } catch (e) {
        throw new AssistantError((e as Error).message);
      }
      return {
        message: slots.length
          ? `Oraret e lira për ${serviceName}, më ${values.date} (${timezone}). Më thuaj orën, emrin dhe kontaktin për të përgatitur takimin.`
          : `Nuk ka orare të lira për ${serviceName} më ${values.date}.`,
        bookingOffer: { serviceId: String(values.service_id), serviceName, date: String(values.date), timezone },
        slots: slots.map((s) => zonedParts(s.start, timezone).time),
      };
    }
    // The booking RPC and Google integration check availability again on save, including when rescheduling.
    if (kind === "booking" && values.status !== "cancelled") {
      const date = zonedParts(String(values.starts_at), timezone).date;
      let slots;
      try {
        slots = await availableSlots(
          access.businessId,
          String(values.service_id),
          date,
          before ? String(before.id) : undefined,
        );
      } catch (e) {
        throw new AssistantError((e as Error).message);
      }
      if (
        !slots.some(
          (s) => Date.parse(s.start) === Date.parse(String(values.starts_at)),
        )
      )
        throw new AssistantError(
          "Ora e kërkuar nuk është e lirë. Kërko oraret e lira për këtë ditë.",
        );
    }
  }
  const preview = previewFor(p.action, before, values, timezone, serviceName);
  if (!preview.fields.length)
    return {
      message: "Të dhënat janë tashmë siç i kërkove. Nuk nevojitet ndryshim.",
    };
  const ticket: Ticket = {
    purpose: "business-assistant-v1",
    userId: access.userId,
    businessId: access.businessId,
    expires: Date.now() + 10 * 60000,
    action: p.action,
    id: before ? String(before.id) : randomUUID(),
    before,
    values,
    serviceVersion,
  };
  return {
    message: p.message,
    preview,
    token: encryptSecret(JSON.stringify(ticket)),
  };
}
/** How long a prepared operation can be confirmed. */
export const OPERATION_TICKET_MS = 10 * 60_000;
/**
 * A registered operation prepared (prepareOperation: fresh actor, the writer's own validation, the record re-read, the
 * server's before/after) and sealed as the owner's confirmation ticket. Nothing is changed; executeTicket runs it once.
 * The planner's operation proposals and the Phase 4b operation route (forms, calculation applies) both come here.
 */
export async function operationTicket(access: Access, key: unknown, input: unknown, check?: (operation: PreparedOperation) => void) {
  // Preparing only reads and validates: a refusal here (an external catalog, a field the operation does not take, a
  // stale record) changed nothing, so it is a known failure, never an uncertain result.
  let operation: PreparedOperation;
  try {
    operation = await prepareOperation(access.businessId, access.userId, key, input, access.accessToken);
    check?.(operation);
  } catch (error) { throw withOutcome(error, "failed"); }
  const expires = Date.now() + OPERATION_TICKET_MS;
  const ticket: Ticket = { purpose: "business-assistant-v1", businessId: access.businessId, userId: access.userId,
    action: "operation", id: operation.requestId, expires, before: null, values: { operation } };
  return { operation, token: encryptSecret(JSON.stringify(ticket)), expires };
}

/** Every confirmed proposal is recorded as executed or failed, under the capability it was prepared as. */
export async function executeTicket(access: Access, token: string) {
  const t = openTicket(token, access);
  const key = t.action === "operation" ? (t.values.operation as { key?: string } | undefined)?.key : undefined;
  return trackAssistantExecution(access.businessId, assistantCapability(t.action, key), t.id, () => executeTicketOnce(access, token));
}
async function executeTicketOnce(access: Access, token: string) {
  const t = openTicket(token, access);
  if (t.action === "configuration_apply") {
    const plan = await loadConfigurationPlan(access.businessId, access.userId, t.id, access.accessToken);
    if (plan.fingerprint !== t.values.fingerprint) throw new AssistantError("Përmbajtja ndryshoi. Rishqyrtoje përpara ruajtjes.");
    const result = await executeConfigurationPlan(access.businessId, access.userId, t.id, access.accessToken, String(t.values.fingerprint));
    if (result.state !== "completed") throw new AssistantError(result.message);
    return { message: result.message, path: "agents" };
  }
  if (t.action === "operation_plan" || t.action === "operation_resume") return executeOperationPlan(access.businessId, access.userId, t.values.plan as PreparedPlan, access.accessToken);
  if (t.action === "operation") return executeOperation(access.businessId, access.userId, t.values.operation as PreparedOperation, access.accessToken);
  if(t.action === "product_create" || t.action === "service_create") await requireActionAccess(access.businessId,access.userId,t.action === "product_create" ? "product.create" : "service.create");
  if (t.action.startsWith("workflow_")) return executeWorkflow(access, t);
  const kind = t.action.split("_")[0];
  if (kind === "agent") {
    try { await requireAgentConfigurationAccess(access.businessId, access.userId); }
    catch { throw new AssistantError("Nuk ke më qasje për të ndryshuar agjentin në këtë biznes."); }
  }
  if (kind === "booking") {
    const v = t.values;
    if (t.serviceVersion) {
      const service = await loadRow(access, "service", t.serviceVersion.id);
      if (service.updated_at !== t.serviceVersion.updatedAt)
        throw new AssistantError(
          "Shërbimi ka ndryshuar. Përgatite takimin përsëri.",
        );
    }
    try {
      const result = await persistBooking(access.businessId, {
        ...(t.before
          ? { id: t.id, revision: Number(t.before.revision) }
          : { requestKey: `assistant:${t.id}` }),
        serviceId: String(v.service_id),
        name: String(v.customer_name),
        contact: String(v.customer_contact),
        start: String(v.starts_at),
        status: v.status as "pending" | "confirmed" | "cancelled",
        notes: String(v.notes),
      });
      return {
        message: result.syncError
          ? "Takimi u ruajt, por sinkronizimi me Google Calendar nuk përfundoi. Kontrollo kalendarin; mos e krijo sërish."
          : "Takimi u ruajt.",
        path: "bookings",
      };
    } catch (e) {
      throw new AssistantError((e as Error).message);
    }
  }
  const db = createServiceSupabase();
  if (t.before) {
    let query = db
      .from(tables[kind])
      .update({ ...t.values, updated_at: kind === "agent"
        ? new Date(Math.max(Date.now(), (Date.parse(String(t.before.updated_at)) || 0) + 1)).toISOString()
        : new Date().toISOString() })
      .eq("id", t.id)
      .eq("updated_at", t.before.updated_at);
    if (kind === "agent")
      query = query.eq("instructions", t.before.instructions);
    if (kind === "profile") query = query.eq("id", access.businessId);
    else query = query.eq("business_id", access.businessId);
    const result = await query.select("id").maybeSingle();
    if (result.error)
      throw new AssistantError(
        "Ndryshimi nuk u ruajt. Kontrollo të dhënat dhe provo përsëri.",
      );
    if (!result.data)
      throw new AssistantError(
        "Të dhënat kanë ndryshuar që nga përgatitja. Analizo kërkesën përsëri.",
      );
  } else {
    const result = await db
      .from(tables[kind])
      .insert({ ...t.values, id: t.id, business_id: access.businessId });
    if (result.error) {
      // A repeated confirmation can only acknowledge this exact tenant-owned generated ID.
      if (result.error.code !== "23505")
        throw new AssistantError("Elementi nuk u ruajt. Provo përsëri.");
      const previous = await db
        .from(tables[kind])
        .select("id")
        .eq("business_id", access.businessId)
        .eq("id", t.id)
        .maybeSingle();
      if (!previous.data || previous.error)
        throw new AssistantError(
          "Ekziston një element me këto të dhëna. Kontrolloje para krijimit.",
        );
    }
  }
  const configurationEffect: AgentConfigurationEffect | undefined = kind === "agent"
    ? await observeAgentEffect(access.businessId, t.id, String(t.values.instructions)) : undefined;
  return {
    ...(configurationEffect ? { configurationEffect } : {}),
    message: configurationEffect ? configurationEffectMessage(configurationEffect) : "Ndryshimet u ruajtën.",
    path: kind === "profile" ? "settings" : moduleFor(t.action),
  };
}

/** The Assistant's gate before a process-changing action; see custom-process-policy. */
async function assertCustomProcessChange(businessId: string, action: string) {
  const refusal = await customProcessRefusal(businessId, action);
  if (refusal) throw new AssistantError(refusal);
}
