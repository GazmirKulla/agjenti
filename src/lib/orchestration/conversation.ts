import { campaignContext } from "@/lib/campaigns/service";
import { loadAgentBehavior } from "@/lib/agents/behavior";
import { parseCommunicationPolicy } from "@/lib/agents/communication-policy";
import { defaultHandoffMessage } from "./automatic-process";
import { randomUUID } from "node:crypto";
import type { AgentTurnParams, AgentTurnResult } from "@/lib/conversations/process-agent-turn";
import { loadVisualVersion } from "@/lib/workflows/visual/store";
import { createServiceSupabase } from "@/lib/supabase/service";
import { runtimeModules, CapabilityEnforcementError } from "@/lib/capabilities/enforcement";
import { isIsolatedExecution, recordExternalAction } from "@/lib/runtime/execution-context";
import { modelFor } from "@/lib/ai/model-roles";
import { initialSnapshot, TransitionError, type InstanceStatus, type RuntimeNotice, type Snapshot, type ToolPolicy } from "./contracts";
import { visualNodeForStep } from "./visual-definition";
import { interpretCustomer } from "./interpret";
import { businessTime } from "./observation";
import { recordPresentation, definitionFor, carryRequestBoundary, transitionFactWithdrawal, type Environment } from "./transition";
import { processCapabilityEvents } from "@/lib/tracking/process-events";
import { runProcessTurn } from "./run-turn";
import { composeProcessReply, type ReplyRetry } from "./respond";
import { ReplyUnavailable, replyFailureCode } from "./reading-failure";
import { turnDomains } from "./domain-list";
import { missingKnowledge, settleKnowledgeGap } from "./knowledge-gap";
import { turnResult } from "./turn-result";
import { emptyDomainContext, type AvailabilityRow, type EffectScope } from "./turn-domains";
import { fulfillmentForAgent } from "@/lib/fulfillment/config";
import { quoteWebsiteFulfillment } from "@/lib/fulfillment/website-quote";
import { loadProcessVersion, compileProcessVersion, readCheckoutFulfillment, readOptionalCustomerFields, withCustomerPolicy } from "./version-store";
import type { ProcessVersion } from "./linear-definition";
import { processTrainingContext } from "./training-context";
import { retrieveBusinessSources } from "@/lib/catalogs/retrieval";
import { readBusinessContext } from "./business-context";
import { catalogPresentationFromReply, visibleCatalogPresentation } from "./catalog-presentation";
import { prospectTurnContext } from "@/lib/prospects/turn-context";
import { openKnowledgeRequests } from "@/lib/conversations/knowledge-requests";
import { liveFactsFor } from "@/lib/knowledge/live-facts";
import { loadAutomaticVersion } from "./automatic-process";

/** One process runtime for authenticated live channels and isolated previews. */
/** The least time left in the turn for a second composition of a refused reply. */
const RECOMPOSE_BUDGET_MS = 6000;
/** Refused readings in a row after which a person takes over the conversation. */
const REFUSED_READINGS_HANDOFF = 3;

/** What the second composition is told the first one lacked. */
function retryFor(error: ReplyUnavailable): ReplyRetry {
  return error.code === "empty_process_reply" ? "empty" : error.code === "invalid_reply_targets" ? "targets" : error.code === "invalid_live_slot" ? "live" : "output";
}

/**
 * The reading only found this message unclear: no process, step or product is waiting on the answer. When the reply
 * reads the same message as a question the business's sources do not answer and the owner chose to wait, the wait
 * settles it: the owner's answer replies to the customer, so there is nothing else left unsaid.
 */
const messageUnclear = (notice: RuntimeNotice) => notice.kind === "clarify" && !notice.instanceId && !notice.productId && !notice.reason;

export async function processConversation(params: AgentTurnParams): Promise<AgentTurnResult> {
  const existing = params.state?.runtime;
  const mode = params.mode === "test" && isIsolatedExecution() ? "test" : "live";
  const transport = mode === "live" ? params.processTransport : undefined;
  if (mode === "live" && !transport) throw new TransitionError("process_transport_cutover_required");
  // A state from another business, mode or conversation stops here, before anything of the business is read.
  if (existing && (existing.businessId !== params.businessId || existing.mode !== mode || transport && existing.conversationId !== transport.conversationId)) throw new TransitionError("event_scope_mismatch");
  if (params.visualPreview && params.visualPreview.businessId !== params.businessId) throw new TransitionError("definition_scope_mismatch");
  const modules = await runtimeModules(params.businessId);
  // The Workflows module is for the owner's own processes; orders and bookings never depend on it.
  const ownAllowed = !modules || modules.includes("workflows");
  const own = ownAllowed ? params.visualPreview ?? await loadVisualVersion(params.businessId) : null;
  if (own && own.businessId !== params.businessId) throw new TransitionError("definition_scope_mismatch");
  // Without a running process of its own (none, switched off, or not allowed) the business gets the automatic one,
  // built from its products, services and settings.
  // Next to one, the automatic process keeps what that process does not do itself (orders always), one path per request.
  const current: ProcessVersion | null = own ?? await loadAutomaticVersion(params.businessId);
  const alongside = own ? await loadAutomaticVersion(params.businessId, { alongside: own.graph }) : null;
  if (current && current.businessId !== params.businessId || alongside && alongside.businessId !== params.businessId) throw new TransitionError("definition_scope_mismatch");
  const currentVersions: ProcessVersion[] = [...(current ? [current] : []), ...(alongside ? [alongside] : [])];
  const versions = new Map(currentVersions.map(v => [v.id, v]));
  for (const versionId of new Set(Object.values(existing?.instances ?? {}).flatMap(i => [i.versionId, ...(i.productWorkflow?.versionId ? [i.productWorkflow.versionId] : [])]).concat(Object.values(existing?.offers ?? {}).map(o => o.versionId)))) {
    if (!versions.has(versionId)) {
      const pinned = await loadProcessVersion(params.businessId, versionId);
      if (!pinned) throw new TransitionError("definition_unavailable");
      versions.set(versionId, pinned);
    }
  }
  // The business's optional customer details shape the order questions and the review.
  const [optionalCustomer, checkoutFulfillment] = await Promise.all([readOptionalCustomerFields(params.businessId), readCheckoutFulfillment(params.businessId)]);
  for (const version of versions.values()) withCustomerPolicy(version, optionalCustomer, checkoutFulfillment);
  // The channel identity counts only for this conversation.
  const ownIdentity = params.customerIdentity && (!params.processTransport || params.customerIdentity.conversationId === params.processTransport.conversationId) ? params.customerIdentity : undefined;
  const { definitions, domains } = await turnDomains({ businessId: params.businessId, mode, modules, versions: [...versions.values()], currentVersions, current, transport,
    customerIdentity: params.customerIdentity, ownIdentity }, [...versions.values()].flatMap(compileProcessVersion));
  const editorStep = (version: ProcessVersion, stepId: string) => visualNodeForStep(version, stepId);
  if (!existing && leftoverSession(params.state)) throw new TransitionError("process_session_restart_required");
  // The reading of several messages at once (a customer writing while the agent was paused) takes about 20 s: production
  // 2026-12-10 (Zana Store), eight messages timed out three times at 15 s and the conversation went unanswered.
  const started = Date.now(), deadline = started + 50000;
  // The model that actually answered, as reported by OpenAI (not the placeholder).
  let modelUsed: string | null = null;
  const trace = params.onTrace;
  const diagnostic = mode === "test" ? params.replyDiagnostic : undefined;
  trace?.({ stage: "overview", label: "Process runtime v4", data: { mode, businessId: params.businessId, versionIds: [...versions.keys()] } });
  const db = createServiceSupabase();
  // A conversation still inside an owner's process stops when the module is off; its progress is kept.
  if (!ownAllowed && definitions.some(d => !versions.get(d.versionId)?.automatic)) throw new CapabilityEnforcementError("module_disabled", "Workflow është çaktivizuar. Progresi yt është ruajtur.");
  let state: Snapshot = existing ? structuredClone(existing) : { ...initialSnapshot(params.businessId, transport?.conversationId ?? randomUUID(), mode), revision: transport?.revision ?? 0 };
  const catalogPins = [
    ...(state.catalogPresentation?.entities.map(entity => ({ kind: state.catalogPresentation!.kind, id: entity.id })) ?? []),
    ...Object.values(state.instances).flatMap(instance => domains.flatMap(domain => domain.pins?.(instance) ?? [])),
    ...(params.referencedProductIds ?? []).map(id => ({ kind: "product" as const, id })),
  ];
  const [business, domainReads] = await Promise.all([
    readBusinessContext(db, params.businessId, { modules, pins: catalogPins,
      focus: [params.message, params.groundingHint].filter(Boolean).join("\n"),
      rankingDeadline: () => Math.min(deadline - 18000, Date.now() + 10000),
      // The same contact the Inbox shows (saved customer, latest order, agent memory), for this verified conversation only.
      contact: ownIdentity?.instagramParticipantId ? ownIdentity : undefined,
      // A training test reads the proposed knowledge, services and prices on top of the stored ones.
      trainingPreview: mode === "test" ? params.trainingPreview : undefined, configurationPreview: params.configurationPreview }),
    Promise.all(domains.map(domain => domain.context?.() ?? {})),
  ]);
  const { agent, grounding, sources: groundedContext } = business;
  if (business.profileMemory) state.profileMemory = business.profileMemory;
  trace?.({ stage: "context", label: "Agent configuration read", data: { ...business.configuration, businessId: params.businessId } });
  // Only for a business allowed to read prospects' public Instagram (Agjenti.app), on live chats;
  // Chat Lab reads the account itself before the isolated turn and hands the result in.
  const prospectRead = mode === "live" && transport ? prospectTurnContext({ businessId: params.businessId, conversationId: transport.conversationId, message: params.message, deadline, sender: params.prospectSender })
    : Promise.resolve(mode === "test" ? params.prospectPreview : undefined);
  const { bookingLookups, businessTimezone } = Object.assign({ ...emptyDomainContext }, ...domainReads);
  // Relative and partial dates ("të martën", "data 27") are read in the business's own calendar.
  const businessZone = businessTimezone ?? business.timezone ?? null;
  const context = {
    bookingLookups,
    businessTimezone,
    instructions: business.instructions, communication: business.communication,
    businessProcess: business.businessProcess,
    profile: business.profile,
    // Delivery and payment as configured, with the methods of each product in this context that allows only some.
    fulfillment: fulfillmentForAgent(checkoutFulfillment, groundedContext.products.records.map(p => p.id)),
    ...groundedContext,
    attachments: params.attachmentContext,
    campaigns: mode === "live" && transport ? await campaignContext(params.businessId, transport.conversationId) : undefined,
    prospect: await prospectRead,
  };
  // The reading of the message gets only what it acts on: the process, catalog, booking lookups, campaigns and
  // attachments. Knowledge answers questions, which is the reply's work: no reading, condition or catalog reference
  // depends on it. The public profile, the reply's communication policy and a prospect's public Instagram are for the
  // reply only; the prospect's captions never reach the reading that can start or approve a process.
  const interpretContext = { bookingLookups: context.bookingLookups, businessTimezone: context.businessTimezone, instructions: context.instructions,
    businessProcess: context.businessProcess, products: context.products, services: context.services,
    attachments: context.attachments, campaigns: context.campaigns };
  // Which profile sections the reply was given (names only), or that the read failed: for the owner's test.
  trace?.({ stage: "context", label: "Business profile in reply context", data: business.profileRead });
  // Which knowledge entries this reply could read (ids only), for the owner's test; reading is not proof of use.
  trace?.({ stage: "context", label: "Knowledge in reply context", data: { knowledgeIds: context.knowledge.records.map(record => record.id), status: context.knowledge.status, reason: context.knowledge.reason ?? null } });
  trace?.({ stage: "tools", label: "Process business sources loaded", data: { knowledge: grounding.knowledge.status, products: grounding.products.status, services: grounding.services.status, readOnly: true } });
  const tools: ToolPolicy[] = [];
  for (const domain of domains) tools.push(...await domain.tools?.() ?? []);
  const traversed: string[] = [];
  // A product read from a reference this turn (not matched by id) is a candidate until the customer confirms it.
  const referenceTurn = { byId: new Set(params.referencedProductIds ?? []), productName: (id: string) => {
    const row = (groundedContext.products.records as { id: string; name?: unknown }[]).find(record => record.id === id);
    return typeof row?.name === "string" ? row.name : null;
  } };
  const env: Environment = { mode, now: Date.now(), definitions, startableVersionIds: new Set((params.visualPreview ? [current!] : currentVersions).map(v => v.id)), tools, promptTtlMs: 15 * 60000,
    bindDependencies: (instance, eventId) => { for (const domain of domains) domain.bindDependencies?.(instance, eventId); },
    resolveDefinition: (definition, instance) => domains.reduce((resolved, domain) => domain.resolveDefinition?.(resolved, instance) ?? resolved, definition),
    serverFacts: (definition, instance) => Object.assign({}, ...domains.map(domain => domain.serverFacts?.(definition, instance) ?? {})), photoReceived: params.hasPhoto, photoIds: params.photoIds,
    ...(params.referenceCandidates ? { referenceTurn } : {}),
    onStep: step => {
      const version = versions.get(step.versionId);
      const editorNodeId = version ? editorStep(version, step.stepId) : step.stepId;
      traversed.push(editorNodeId);
      trace?.({ stage: "workflow", label: "Process step evaluated", data: { ...step, editorNodeId, businessId: params.businessId, executionMode: mode } });
    } };
  for (const domain of domains) domain.retire?.(state, trace);
  for (const domain of domains) await domain.prepare?.(state, definitions);
  const beforeRevision = state.revision;
  let visualRead = false;
  // Live: the inbox's copy, with each message's time and author; the end of the last finished request is kept on it.
  const history = params.state?.recentMessages?.length ? carryRequestBoundary(params.state.recentMessages, state.history) : state.history ?? [];
  // The request's earlier messages (requestMessages) are read from this copy too, by the model and by the server's
  // evidence check: a customer message whose turn failed was never stored in the snapshot, but the inbox has it
  // (MF-62, RCA 2026-12-04 P3/P4). The turn stores this copy, plus the current message, when it commits.
  state.history = history;
  const event = { id: transport ? `job:${transport.jobId}:customer` : randomUUID(), businessId: params.businessId, conversationId: state.conversationId, message: params.message, actor: "customer" as const };
  const effectScope: EffectScope | undefined = transport ? { businessId: params.businessId, conversationId: state.conversationId, lease: transport, instance: id => state.instances[id] } : undefined;
  const adapters = domains.flatMap(domain => domain.adapters?.(effectScope) ?? []);
  // The process state before this turn, to tell which capabilities started or ended in it.
  const startState = structuredClone(state);
  // The interpretation's reading that this customer needs a person, and what the business wants then.
  let escalation: import("./contracts").Escalation | undefined;
  // The interpretation's reading that the customer shows buying interest: the conversation's lead.
  let interest: import("./contracts").Interest | undefined;
  const behaviorRead = loadAgentBehavior(params.businessId);
  const observationExtras = (current: Snapshot) => {
    const presented = visibleCatalogPresentation(current, env.now, params.deliveredReply);
    return {
      catalog: presented ? { kind: presented.kind, entities: presented.entities.map(entity => {
        const row = presented.kind === "product" ? context.products.records.find(item => item.id === entity.id) : context.services.records.find(item => item.id === entity.id);
        return { id: entity.id, displayOrder: entity.displayOrder, available: Boolean(row), ...(row ? { name: row.name } : {}) };
      }) } : undefined,
      products: context.products.records.map(row => ({ id: row.id, name: row.name })),
      services: context.services.records.map(row => ({ id: row.id, name: row.name })),
      ...Object.assign({}, ...domains.map(domain => domain.observationExtras?.() ?? {})),
      ...(businessZone ? { businessTime: businessTime(env.now, businessZone) } : {}),
    };
  };
  // A resume after the owner answered reads no new customer message: nothing is interpreted and no process moves.
  // It never runs over an unfinished customer turn, whose own reply comes first.
  if (params.knowledgeResume && state.pendingTurn) throw new TransitionError("unfinished_process_turn");
  // A deleted message: its facts are withdrawn by the server, with no reading of the (empty) message.
  const withdrawal = params.mode === "production" && params.messageChange?.kind === "delete"
    ? transitionFactWithdrawal(state, params.messageChange.withdrawnEventIds, env) : null;
  if (withdrawal) trace?.({ stage: "workflow", label: "Facts of a deleted message withdrawn", data: { instanceIds: withdrawal.withdrawn } });
  const result = params.knowledgeResume ? { state, notices: [], actions: [] } : withdrawal ? withdrawal : await runProcessTurn({ state, event, env, deadline, lease: transport, adapters,
    onState: currentState => { state = currentState; },
    // Delivery the website prices itself: its fee for this order, asked before the customer's review.
    quote: request => mode === "live" ? quoteWebsiteFulfillment(params.businessId, request) : Promise.resolve(null),
    validate: transition => {
      if (transition.notices.some(n => n.kind === "handoff") && modules && !modules.includes("inbox")) throw new CapabilityEnforcementError("module_disabled", "Kalimi te stafi është çaktivizuar.");
    },
    interpret: async () => {
      // A reference the reading may ask to see is offered only while it has not been read in this turn.
      const offered = !visualRead && params.visualReferences?.candidates.length ? params.visualReferences.candidates : undefined;
      let interpretation = await interpretCustomer({ message: params.message, state, env, history, deadline, businessContext: interpretContext,
        observationExtras: observationExtras(state), visualRequestable: offered });
      // Read once, then the same message is read again with what the image shows (or with the reference still unseen).
      if (offered && interpretation.needsVisual.length && params.visualReferences && deadline - Date.now() > 12000) {
        visualRead = true;
        // What the image shows is evidence of a candidate product, never the customer's choice.
        env.referenceTurn = referenceTurn;
        const attachments = await params.visualReferences.read(interpretation.needsVisual).catch(() => null);
        trace?.({ stage: "ai", label: "Referenced image read on the reading's request", data: { refs: interpretation.needsVisual, read: attachments !== null } });
        if (attachments) { interpretContext.attachments = attachments; context.attachments = attachments; }
        interpretation = await interpretCustomer({ message: params.message, state, env, history, deadline, businessContext: interpretContext,
          observationExtras: observationExtras(state) });
      }
      for (const domain of domains) await domain.prepare?.(state, definitions, interpretation.observation);
      modelUsed = interpretation.model;
      escalation = interpretation.observation.escalation;
      interest = interpretation.observation.interest;
      trace?.({ stage: "ai", label: "Process observation validated", data: { ...interpretation.observation, model: interpretation.model,
        responseId: interpretation.responseId, usage: { input_tokens: interpretation.inputTokens, output_tokens: interpretation.outputTokens } } });
      return domains.reduce((observation, domain) => domain.observe?.(observation) ?? observation, interpretation.observation);
    },
    // A product named for the first time in this message adds its own questions (format, text, photo…), which the
    // first reading could not see: the same message, and the customer's earlier ones in this request, are read
    // once more for them. Only facts of those orders count; the server checks each one as any other answer.
    reread: async next => {
      if (deadline - Date.now() < 4000) return null;
      const instanceIds = domains.flatMap(domain => domain.reread?.(next, event.id, env) ?? []);
      if (!instanceIds.length) return null;
      const second = await interpretCustomer({ message: params.message, state: next, env, history, deadline, businessContext: interpretContext, observationExtras: observationExtras(next) });
      trace?.({ stage: "ai", label: "Process observation re-read for the product's questions", data: { ...second.observation, instanceIds, model: second.model,
        responseId: second.responseId, usage: { input_tokens: second.inputTokens, output_tokens: second.outputTokens } } });
      return { observation: second.observation, instanceIds };
    },
  });
  state = result.state;
  const notices = [...result.notices];
  const capabilityEvents = processCapabilityEvents(startState, state, notices, instance => { try { return definitionFor(state, instance, env); } catch { return undefined; } });
  // Counted only when its quote is in what the customer wrote (or said, transcribed); then the business's choice applies.
  const quoted = (quote: string) => params.message.toLocaleLowerCase().replace(/\s+/g, " ").includes(quote.toLocaleLowerCase().replace(/\s+/g, " ").trim());
  const behavior = await behaviorRead;
  let handoffWording: string | undefined;
  try { handoffWording = agent?.communication ? parseCommunicationPolicy(agent.communication).handoffMessage : undefined; } catch { handoffWording = undefined; }
  const unhappy = escalation && quoted(escalation.evidence) && behavior.escalation !== "off" && (!modules || modules.includes("inbox"))
    && !notices.some(n => n.kind === "handoff") ? { reason: escalation.reason, action: behavior.escalation, evidence: escalation.evidence } : undefined;
  if (unhappy?.action === "handoff")
    notices.push({ kind: "handoff", text: `${handoffWording ?? defaultHandoffMessage} (The customer needs a person: ${unhappy.reason}. Acknowledge how they feel briefly, without arguing.)` });
  // The server refused the reading of several messages in a row (barriera, 2026-12-11: the same question six times):
  // a person takes over instead of the agent asking again. The count starts over once someone has taken over.
  if ((state.refusedReadings?.count ?? 0) >= REFUSED_READINGS_HANDOFF && (!modules || modules.includes("inbox")) && !notices.some(n => n.kind === "handoff")) {
    notices.push({ kind: "handoff", text: `${handoffWording ?? defaultHandoffMessage} (The customer's last messages could not be applied to their request. Do not ask the same question again.)` });
    capabilityEvents.push({ capability: "customer.understanding", conversationId: state.conversationId, ref: event.id, point: "handed_off", reason: state.refusedReadings!.reason });
  }
  if (notices.some(n => n.kind === "handoff")) delete state.refusedReadings;
  const lead = interest && quoted(interest.evidence) ? { kind: interest.kind, summary: interest.summary } : undefined;
  let handoff = notices.some(n => n.kind === "handoff");
  if (handoff && modules && !modules.includes("inbox")) throw new CapabilityEnforcementError("module_disabled", "Kalimi te stafi është çaktivizuar.");
  if (handoff && mode === "test") recordExternalAction({ kind: "staff.handoff", disposition: "SIMULATED", detail: "process_runtime_no_staff_notification" });
  // Reads each domain makes after the state machine moved (free times the server verified), for the reply.
  const availability: AvailabilityRow[] = [];
  for (const domain of domains) {
    const after = await domain.afterTurn?.({ state, notices, eventId: event.id, services: context.services.records });
    if (after) { availability.push(...after.availability ?? []); capabilityEvents.push(...after.events); }
  }
  const [training, documents] = await Promise.all([
    processTrainingContext(state, versions, params.message, mode === "test" ? params.trainingPreview?.memories : undefined),
    params.message.trim() ? retrieveBusinessSources(params.businessId, params.message, state.retrieval, trace, undefined,
      { semanticRouting: true, deadline: deadline - 8000, history }) : null,
  ]);
  // A reading the server refused (an identifier it did not issue, an expired or unpresented review, a quote
  // not in the message) is kept with its code, so a live refusal can be diagnosed without the trace.
  for (const notice of notices) if (notice.kind === "clarify" && notice.reason)
    // A candidate product held for the customer's confirmation is the rule working, not a refused reading.
    capabilityEvents.push(notice.reason === "candidate_product"
      ? { capability: "customer.references", conversationId: state.conversationId, ref: event.id, point: "candidate_held" }
      : { capability: "customer.understanding", conversationId: state.conversationId, ref: event.id, point: "refused", reason: notice.reason });
  if (training.examplesUnavailable) {
    trace?.({ stage: "ai", label: "Training examples unavailable; reply composed without them", status: "error" });
    capabilityEvents.push({ capability: "customer.training", conversationId: state.conversationId, ref: event.id, point: "unavailable" });
  }
  // The questions already waiting for the owner; unreadable, the reply cannot wait for the owner.
  const requests = params.knowledgeResume ? null : await openKnowledgeRequests(params.businessId, transport?.conversationId ?? null);
  if (!requests && !params.knowledgeResume) trace?.({ stage: "context", label: "Knowledge requests unavailable; reply cannot wait for the owner", status: "error" });
  const missing = missingKnowledge(requests?.offers ?? null, behavior, modules, handoffWording ?? defaultHandoffMessage);
  const resume = params.knowledgeResume;
  // Verified current values of the chosen knowledge that reads a live source; an outdated one is read again first
  // (live only). An unreadable store gives none, so such a question goes to the owner like any missing knowledge.
  const liveFacts = await liveFactsFor(params.businessId, context.knowledge.records, { refresh: mode === "live", deadline }).catch(() => {
    trace?.({ stage: "context", label: "Live values unavailable", status: "error" });
    return [];
  });
  if (liveFacts.length) trace?.({ stage: "context", label: "Live values for the reply", data: { facts: liveFacts.map(fact => ({ id: fact.id, knowledgeId: fact.knowledgeId, status: fact.status, sourceDate: fact.sourceDate })) } });
  const mayRemainSilent = Boolean(state.pendingTurn?.closure && !notices.length && !handoff && !unhappy && !lead && !resume
    && !params.hasPhoto && !params.attachmentContext && requests && !requests.waitingHere
    && !state.handoffRequested && !Object.keys(state.offers).length
    && Object.values(state.instances).every(instance => ["completed", "cancelled", "failed"].includes(instance.status)
      && !instance.wait && (!instance.action || !["running", "unknown", "prepared"].includes(instance.action.status)))
    && history.some(message => message.role === "assistant" && !message.author));
  const compose = async (retry?: ReplyRetry) => {
    const reply = await composeProcessReply({ message: params.message, history, state, env, notices, channel: params.channel ?? params.source, missing, mayRemainSilent, capture: diagnostic?.capture,
      ...(resume ? { resume: { customerMessage: resume.customerMessage, question: resume.question, ownerAnswer: resume.answer, scope: resume.scope } } : {}),
      context: { ...context, availability, training, profileMemory: state.profileMemory, ...(liveFacts.length ? { liveFacts } : {}),
        documents: documents ? { records: documents.documents, evidence: documents.evidence, clarification: documents.clarification } : null }, deadline, ...(retry ? { retry } : {}) });
    return { composed: reply, settled: settleKnowledgeGap({ composed: reply, missing, quoted, resume, othersToSay: notices.some(notice => !messageUnclear(notice)) || handoff, mode,
      conversationId: state.conversationId, eventId: event.id, trace }) };
  };
  // A reply the server refused (empty while something is still to be said, a missing prompt, a bad live slot,
  // unreadable output) is composed once more, told what was missing, when the turn still has time for it.
  const { composed, settled } = await compose().catch(async (error: unknown) => {
    if (!(error instanceof ReplyUnavailable) || !error.refused || deadline - Date.now() < RECOMPOSE_BUDGET_MS) throw error;
    trace?.({ stage: "ai", label: "Reply refused; composing once more", status: "error", data: { code: replyFailureCode(error) } });
    capabilityEvents.push({ capability: "customer.reply", conversationId: state.conversationId, ref: event.id, point: "recomposed", reason: replyFailureCode(error)! });
    return compose(retryFor(error));
  });
  for (const fact of liveFacts) {
    const used = composed.liveFactsUsed?.includes(fact.id);
    if (used || fact.status === "unavailable") capabilityEvents.push({ capability: "customer.live_source", conversationId: state.conversationId, ref: `knowledge:${fact.knowledgeId}`,
      point: !used ? "unavailable" : fact.status === "stale" ? "stale_used" : "used" });
  }
  const { knowledgeGap, suspended, resumeAnswered } = settled;
  capabilityEvents.push(...settled.events);
  if (composed.noReply) capabilityEvents.push({ capability: "customer.reply", conversationId: state.conversationId,
    ref: event.id, point: "no_reply", reason: "conversation_closed" });
  if (settled.gapHandoff) handoff = true;
  // The isolated session token is issued together with this reply. Live channels require the SQL delivery receipt.
  const expectedRevision = state.revision;
  delete state.pendingTurn;
  if (documents) state.retrieval = documents.context;
  const catalogPresentation = catalogPresentationFromReply(params.businessId, composed.reply, composed.presented, Date.now());
  if (catalogPresentation) state.catalogPresentation = catalogPresentation;
  else if (!composed.noReply) delete state.catalogPresentation;
  state.handoffRequested = handoff;
  if (mode === "test") state = recordPresentation(state, composed.targetIds, Date.now());
  else state.revision++;
  // A turn in which a process ended (or the customer was handed to staff) closes the request: later facts
  // cannot quote the customer's messages from before it.
  const ended = new Set<InstanceStatus>(["completed", "cancelled", "failed", "handoff"]);
  const closed = handoff || Object.values(state.instances).some(instance => ended.has(instance.status)
    && !(Object.hasOwn(startState.instances, instance.id) && ended.has(startState.instances[instance.id].status)));
  const storedAt = Date.now();
  // Silence keeps the inbound and closes its request evidence boundary without adding an assistant message.
  state.history = [...history, ...(resume ? [] : [{ role: "user" as const, content: params.message, at: storedAt, ...(composed.noReply ? { closed: true as const } : {}) }]),
    ...(suspended || composed.noReply || resume && !resumeAnswered ? [] : [{ role: "assistant" as const, content: composed.reply, at: storedAt, ...(closed ? { closed: true as const } : {}) }])].slice(-16);
  trace?.({ stage: "workflow", label: "Process checkpoint prepared", data: { eventId: event.id, previousRevision: beforeRevision, revision: state.revision,
    instances: Object.values(state.instances).map(i => ({ id: i.id, definitionId: i.definitionId, versionId: i.versionId, stepId: i.stepId, status: i.status, waitId: i.wait?.id })),
    presentedTargetIds: composed.targetIds, mode } });
  trace?.({ stage: "ai", label: "Process reply composed", data: { responseId: composed.responseId, usage: { input_tokens: composed.inputTokens, output_tokens: composed.outputTokens, total_tokens: composed.inputTokens + composed.outputTokens } } });
  diagnostic?.capture("composed", composed.reply);
  return turnResult({ businessId: params.businessId, mode, state, env, versions, current, composed, conversationId: transport?.conversationId ?? diagnostic?.mediaConversationId,
    checkpoint: transport ? { event: { ...event, id: `job:${transport.jobId}:reply` }, expectedRevision, targetIds: composed.targetIds } : undefined,
    capabilityEvents, escalation: unhappy, interest: lead, knowledgeGap, suspended, handoff, traversed, editorStep, communication: agent?.communication,
    resume: resume ? { linkId: resume.linkId, answered: resumeAnswered } : undefined, started,
    debug: { model: modelUsed ?? modelFor("customer"), source: "ai", fallbackReason: null, agentConfigured: !!agent?.instructions, knowledgeCount: grounding.knowledge.records.length,
      knowledgeTitles: grounding.knowledge.records.map(record => record.title).slice(0, 12),
      productCount: grounding.products.records.length, trainingMemoryIds: training.rules.map(r => r.id) } });
}

function leftoverSession(state?: AgentTurnParams["state"]) {
  if (!state) return false;
  const processes = (state as { processes?: { active?: unknown } }).processes;
  return Boolean(state.visual || state.product_id || Object.keys(state.fields ?? {}).length || processes?.active);
}

