import { campaignContext } from "@/lib/campaigns/service";
import { loadAgentBehavior } from "@/lib/agents/behavior";
import { parseCommunicationPolicy } from "@/lib/agents/communication-policy";
import { defaultHandoffMessage } from "./automatic-process";
import { randomUUID } from "node:crypto";
import type { AgentTurnParams, AgentTurnResult } from "@/lib/conversations/process-agent-turn";
import { emptyState } from "@/lib/workflows/state";
import { loadVisualVersion } from "@/lib/workflows/visual/store";
import { createServiceSupabase } from "@/lib/supabase/service";
import { agentConfigurationColumns, configurationRead } from "@/lib/agents/configuration";
import { readBusinessGrounding } from "@/lib/agents/business-grounding";
import { runtimeModules, CapabilityEnforcementError } from "@/lib/capabilities/enforcement";
import { isIsolatedExecution, recordExternalAction, snapshotExternalActions } from "@/lib/runtime/execution-context";
import { modelFor } from "@/lib/ai/model-roles";
import { initialSnapshot, TransitionError, type InstanceStatus, type Snapshot, type ToolPolicy } from "./contracts";
import { visualNodeForStep } from "./visual-definition";
import { interpretCustomer } from "./interpret";
import { businessTime } from "./observation";
import { recordPresentation, definitionFor, type Environment } from "./transition";
import { processCapabilityEvents } from "@/lib/tracking/process-events";
import { runProcessTurn } from "./run-turn";
import { businessProvisionAdapter } from "./business-provision";
import { processPreparedRequest } from "./prepared-request";
import { composeProcessReply } from "./respond";
import { bookingAdapter } from "./booking";
import { orderStatusAdapter } from "./order-status";
import { orderAdapter } from "./order";
import { serviceContext } from "./service-context";
import { orderContext } from "./order-context";
import { orderFields, orderToolPolicy } from "./order-definition";
import { productQuestionsOpened } from "./order-context";
import { bookingContext } from "./booking-context";
import { bookingToolPolicy, bookingFields } from "./booking-definition";
import { availableSlots, nextFreeSlots } from "@/lib/calendar/service";
import { zonedParts } from "@/lib/calendar/model";
import { bookingManageContext, bookingChangeAdapter, bookingStatusAdapter, readOwnBookings } from "./booking-manage";
import { bookingChangeToolPolicy, bookingManageFields, bookingMineToolPolicy } from "./booking-manage-definition";
import { loadProcessVersion, compileProcessVersion, readOptionalCustomerFields, withCustomerPolicy } from "./version-store";
import type { ProcessVersion } from "./linear-definition";
import { processTrainingContext } from "./training-context";
import { applyTrainingPreview } from "@/lib/conversation-training/preview";
import { retrieveBusinessSources } from "@/lib/catalogs/retrieval";
import { processGroundingContext } from "./grounding-context";
import { catalogPresentationFromReply, visibleCatalogPresentation } from "./catalog-presentation";
import { loadBusinessProcess } from "@/lib/discovery/load-process";
import { businessProcessContext } from "@/lib/discovery/business-process";
import { agentProfileContext, readProfile, statedSections } from "@/lib/business-profile/model";
import { readAgentContact } from "@/lib/conversations/profile";
import { prospectTurnContext } from "@/lib/prospects/turn-context";
import { replyProductPhotos } from "@/lib/conversations/reply-photos";
import { openKnowledgeRequests } from "@/lib/conversations/knowledge-requests";
import { liveFactsFor } from "@/lib/knowledge/live-facts";
import { loadAutomaticVersion } from "./automatic-process";

/** One process runtime for authenticated live channels and isolated previews. */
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
  const optionalCustomer = await readOptionalCustomerFields(params.businessId);
  for (const version of versions.values()) withCustomerPolicy(version, optionalCustomer);
  // The customer's own bookings, read by the verified channel identity: the only ones a process can show or change.
  const hasManage = [...versions.values()].some(v => v.graph.nodes.some(n => n.kind === "booking_manage"));
  const ownIdentity = params.customerIdentity && (!params.processTransport || params.customerIdentity.conversationId === params.processTransport.conversationId) ? params.customerIdentity : undefined;
  const manage = bookingManageContext([...versions.values()], hasManage ? await readOwnBookings(params.businessId, ownIdentity) : null);
  const definitions = manage.definitions([...versions.values()].flatMap(compileProcessVersion));
  const editorStep = (version: ProcessVersion, stepId: string) => visualNodeForStep(version, stepId);
  if (!existing && leftoverSession(params.state)) throw new TransitionError("process_session_restart_required");
  const started = Date.now(), deadline = started + 38000;
  // The model that actually answered, as reported by OpenAI (not the placeholder).
  let modelUsed: string | null = null;
  const trace = params.onTrace;
  trace?.({ stage: "overview", label: "Process runtime v4", data: { mode, businessId: params.businessId, versionIds: [...versions.keys()] } });
  const db = createServiceSupabase();
  // A conversation still inside an owner's process stops when the module is off; its progress is kept.
  if (!ownAllowed && definitions.some(d => !versions.get(d.versionId)?.automatic)) throw new CapabilityEnforcementError("module_disabled", "Workflow është çaktivizuar. Progresi yt është ruajtur.");
  const hasBookings = [...versions.values()].some(v => v.graph.nodes.some(n => n.kind === "booking"));
  const hasBookingCalendar = hasBookings || hasManage;
  let state: Snapshot = existing ? structuredClone(existing) : { ...initialSnapshot(params.businessId, transport?.conversationId ?? randomUUID(), mode), revision: transport?.revision ?? 0 };
  const catalogPins = [
    ...(state.catalogPresentation?.entities.map(entity => ({ kind: state.catalogPresentation!.kind, id: entity.id })) ?? []),
    ...Object.values(state.instances).flatMap(instance => {
      const productId = instance.facts[orderFields(instance.definitionId).key("productId")]?.value;
      const pins: { kind: "product" | "service"; id: string }[] = typeof productId === "string" ? [{ kind: "product", id: productId }] : [];
      for (const version of versions.values()) for (const node of version.graph.nodes.filter(n => n.kind === "booking")) {
        const serviceId = instance.facts[bookingFields(node.id).key("serviceId")]?.value;
        if (typeof serviceId === "string") pins.push({ kind: "service", id: serviceId });
      }
      return pins;
    }),
    ...(params.referencedProductIds ?? []).map(id => ({ kind: "product" as const, id })),
  ];
  const [agentRead, grounding, calendarRead, journey, profileMemory, businessRead] = await Promise.all([
    db.from("ai_agents").select(agentConfigurationColumns).eq("business_id", params.businessId).eq("is_active", true).maybeSingle(),
    readBusinessGrounding(db, params.businessId, modules, catalogPins),
    hasBookingCalendar ? db.from("business_calendar_settings").select("timezone,agent_booking_enabled").eq("business_id", params.businessId).maybeSingle() : { data: null, error: null },
    loadBusinessProcess(params.businessId),
    // The same contact the Inbox shows (saved customer, latest order, agent memory), for this verified conversation only.
    ownIdentity?.instagramParticipantId ? readAgentContact(params.businessId, ownIdentity) : Promise.resolve(undefined),
    // The public profile (contacts, address, opening hours) is read from its one source, every turn.
    db.from("businesses").select("name,timezone,public_profile").eq("id", params.businessId).maybeSingle(),
  ]);
  if (profileMemory) state.profileMemory = profileMemory;
  // A training test reads the proposed knowledge, services and prices on top of the stored ones.
  if (params.trainingPreview && mode === "test" && params.trainingPreview.businessId === params.businessId) applyTrainingPreview(grounding, params.trainingPreview);
  if (agentRead.error) throw new Error("process_configuration_unavailable");
  const agent = params.configurationPreview ?? agentRead.data;
  const configuration = configurationRead(agent);
  trace?.({ stage: "context", label: "Agent configuration read", data: { ...configuration, businessId: params.businessId } });
  // Only for a business allowed to read prospects' public Instagram (Agjenti.app), on live chats;
  // Chat Lab reads the account itself before the isolated turn and hands the result in.
  const prospectRead = mode === "live" && transport ? prospectTurnContext({ businessId: params.businessId, conversationId: transport.conversationId, message: params.message, deadline, sender: params.prospectSender })
    : Promise.resolve(mode === "test" ? params.prospectPreview : undefined);
  const bookingLookups = !calendarRead.error && calendarRead.data?.agent_booking_enabled ? currentVersions.flatMap(version => {
    if (version.graph.version !== 2) return [];
    return version.graph.flows.flatMap(flow => {
      const definition = definitions.find(d => d.versionId === version.id && d.id === flow.id);
      const canBook = version.graph.nodes.some(n => n.kind === "booking" && flow.nodeIds.includes(n.id) &&
        definition?.steps.some(s => s.id === bookingFields(n.id).key("create") && s.kind === "effect" && s.tool === "booking.create"));
      return canBook ? [{ definitionId: flow.id, versionId: version.id, serviceIds: flow.serviceIds ?? [] }] : [];
    });
  }) : [];
  // Relative and partial dates ("të martën", "data 27") are read in the business's own calendar.
  const businessZone = (!calendarRead.error ? calendarRead.data?.timezone : null) ?? (!businessRead.error ? businessRead.data?.timezone : null) ?? null;
  const context = {
    bookingLookups,
    businessTimezone: !calendarRead.error ? calendarRead.data?.timezone ?? null : null,
    instructions: agent?.instructions ?? "", communication: agent?.communication,
    businessProcess: businessProcessContext(journey.process),
    profile: businessRead.error || !businessRead.data ? undefined : agentProfileContext(readProfile(businessRead.data.public_profile), businessRead.data.name, businessRead.data.timezone ?? null),
    ...await processGroundingContext(grounding, [params.message, params.groundingHint].filter(Boolean).join("\n"), Math.min(deadline - 18000, Date.now() + 10000), {
      productIds: catalogPins.filter(pin => pin.kind === "product").map(pin => pin.id),
      serviceIds: catalogPins.filter(pin => pin.kind === "service").map(pin => pin.id),
    }),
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
  trace?.({ stage: "context", label: "Business profile in reply context", data: { status: businessRead.error ? "unavailable" : "complete",
    sections: businessRead.error || !businessRead.data ? [] : statedSections(readProfile(businessRead.data.public_profile)) } });
  // Which knowledge entries this reply could read (ids only), for the owner's test; reading is not proof of use.
  trace?.({ stage: "context", label: "Knowledge in reply context", data: { knowledgeIds: context.knowledge.records.map(record => record.id), status: context.knowledge.status, reason: context.knowledge.reason ?? null } });
  trace?.({ stage: "tools", label: "Process business sources loaded", data: { knowledge: grounding.knowledge.status, products: grounding.products.status, services: grounding.services.status, readOnly: true } });
  const tools: ToolPolicy[] = [];
  if (definitions.some(d => d.steps.some(s => s.kind === "effect" && s.tool === "orders.status"))) tools.push({ key: "orders.status", version: 1, effect: "read", approval: "none", allowed: !modules || modules.includes("orders"), inputs: [] });
  const booking = bookingContext([...versions.values()]);
  const services = serviceContext([...versions.values()]);
  const orders = orderContext([...versions.values()]);
  const hasOrders = definitions.some(d => d.fields.some(f => f.id === orderFields(d.id).key("productId")));
  if (definitions.some(d => d.steps.some(s => s.kind === "effect" && s.tool === "order.create"))) tools.push({ ...orderToolPolicy(), allowed: !modules || modules.includes("orders") && modules.includes("products") });
  if (hasBookings) tools.push(bookingToolPolicy(!modules || modules.includes("bookings") && modules.includes("services")));
  if (definitions.some(d => d.steps.some(s => s.kind === "effect" && s.tool === "booking.mine"))) tools.push(bookingMineToolPolicy(!modules || modules.includes("bookings")));
  if (definitions.some(d => d.steps.some(s => s.kind === "effect" && s.tool === "booking.change"))) tools.push(bookingChangeToolPolicy(!modules || modules.includes("bookings") && modules.includes("services")));
  if (definitions.some(d => d.steps.some(s => s.kind === "effect" && s.tool === "business.provision"))) {
    const permission = await db.rpc("can_execute_business_action", { p_business: params.businessId, p_user: null, p_action: "business.provision", p_automated: true });
    tools.push({ key: "business.provision", version: 1, effect: "write", approval: "required", allowed: !permission.error && permission.data === true && !!current,
      inputs: [{ key: "name", type: "text", required: true, min: 2, max: 120 }, { key: "email", type: "email", required: true }, { key: "description", type: "text", required: false, max: 2000 }] });
  }
  const traversed: string[] = [];
  const env: Environment = { mode, now: Date.now(), definitions, startableVersionIds: new Set((params.visualPreview ? [current!] : currentVersions).map(v => v.id)), tools, promptTtlMs: 15 * 60000,
    bindDependencies: (instance, eventId) => {
      // The product the customer chose is pinned on the order (the server checks it at submission); no workflow is
      // ever attached to it. A different product never keeps the previous one's answers.
      const previous = instance.productWorkflow?.productId;
      const productId = instance.facts[orderFields(instance.definitionId).key("productId")]?.value;
      if (typeof productId === "string" && productId !== previous) instance.productWorkflow = { productId, workflowId: null, versionId: null };
      orders.clearVariants(instance, previous, eventId);
    },
    resolveDefinition: (definition, instance) => orders.withVariants(definition, instance),
    serverFacts: (definition, instance) => ({ ...booking.serverFacts(definition, instance), ...manage.serverFacts(definition, instance), ...orders.serverFacts(definition, instance), ...services.serverFacts(definition, instance) }), photoReceived: params.hasPhoto, photoIds: params.photoIds,
    onStep: step => {
      const version = versions.get(step.versionId);
      const editorNodeId = version ? editorStep(version, step.stepId) : step.stepId;
      traversed.push(editorNodeId);
      trace?.({ stage: "workflow", label: "Process step evaluated", data: { ...step, editorNodeId, businessId: params.businessId, executionMode: mode } });
    } };
  // An unfinished request about a booking that can no longer change ends before the message is read.
  const retired = state.pendingTurn ? [] : manage.retireStale(state);
  if (retired.length) trace?.({ stage: "workflow", label: "Stale booking requests ended", data: { instanceIds: retired, reason: "booking_no_longer_changeable" } });
  if (hasBookings) await booking.prepare(state, definitions);
  if (hasOrders) await orders.prepare(state, definitions);
  await services.prepare(state, definitions);
  const beforeRevision = state.revision;
  const history = params.state?.recentMessages?.length ? params.state.recentMessages : state.history ?? [];
  const event = { id: transport ? `job:${transport.jobId}:customer` : randomUUID(), businessId: params.businessId, conversationId: state.conversationId, message: params.message, actor: "customer" as const };
  const adapters = [businessProvisionAdapter(transport ? { businessId: params.businessId, conversationId: state.conversationId,
    lease: transport, versionForInstance: id => state.instances[id]?.versionId } : undefined),
    bookingAdapter(transport ? { businessId: params.businessId, conversationId: state.conversationId, lease: transport,
      definitionForInstance: id => state.instances[id] } : undefined),
    orderStatusAdapter(transport ? { businessId: params.businessId, conversationId: state.conversationId, identity: params.customerIdentity } : undefined),
    orderAdapter(transport ? { businessId: params.businessId, conversationId: state.conversationId, lease: transport, instance: id => state.instances[id] } : undefined),
    bookingStatusAdapter(transport ? { businessId: params.businessId, conversationId: state.conversationId, identity: ownIdentity } : undefined),
    bookingChangeAdapter(transport ? { businessId: params.businessId, conversationId: state.conversationId, identity: ownIdentity, lease: transport } : undefined)];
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
      ...(hasManage ? { customerBookings: manage.observation } : {}),
      ...(businessZone ? { businessTime: businessTime(env.now, businessZone) } : {}),
    };
  };
  // A resume after the owner answered reads no new customer message: nothing is interpreted and no process moves.
  // It never runs over an unfinished customer turn, whose own reply comes first.
  if (params.knowledgeResume && state.pendingTurn) throw new TransitionError("unfinished_process_turn");
  const result = params.knowledgeResume ? { state, notices: [], actions: [] } : await runProcessTurn({ state, event, env, deadline, lease: transport, adapters,
    onState: currentState => { state = currentState; },
    validate: transition => {
      if (transition.notices.some(n => n.kind === "handoff") && modules && !modules.includes("inbox")) throw new CapabilityEnforcementError("module_disabled", "Kalimi te stafi është çaktivizuar.");
    },
    interpret: async () => {
      const interpretation = await interpretCustomer({ message: params.message, state, env, history, deadline, businessContext: interpretContext,
        observationExtras: observationExtras(state) });
      if (hasBookings) await booking.prepare(state, definitions, interpretation.observation);
      if (hasOrders) await orders.prepare(state, definitions, interpretation.observation);
      await services.prepare(state, definitions, interpretation.observation);
      modelUsed = interpretation.model;
      escalation = interpretation.observation.escalation;
      interest = interpretation.observation.interest;
      trace?.({ stage: "ai", label: "Process observation validated", data: { ...interpretation.observation, model: interpretation.model,
        responseId: interpretation.responseId, usage: { input_tokens: interpretation.inputTokens, output_tokens: interpretation.outputTokens } } });
      return manage.withoutServerChoice(interpretation.observation);
    },
    // A product named for the first time in this message adds its own questions (format, text, photo…), which the
    // first reading could not see: the same message, and the customer's earlier ones in this request, are read
    // once more for them. Only facts of those orders count; the server checks each one as any other answer.
    reread: async next => {
      if (!hasOrders || deadline - Date.now() < 4000) return null;
      const instanceIds = productQuestionsOpened(next, event.id, env);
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
  const lead = interest && quoted(interest.evidence) ? { kind: interest.kind, summary: interest.summary } : undefined;
  let handoff = notices.some(n => n.kind === "handoff");
  if (handoff && modules && !modules.includes("inbox")) throw new CapabilityEnforcementError("module_disabled", "Kalimi te stafi është çaktivizuar.");
  if (handoff && mode === "test") recordExternalAction({ kind: "staff.handoff", disposition: "SIMULATED", detail: "process_runtime_no_staff_notification" });
  // Free times the server verified, in the business's local time: for the day the customer chose, or the
  // first free times of the coming days while no date is known yet. Chat Lab reads them from the hours only.
  const availability: { instanceId: string | null; serviceId: string; date: string; starts: string[]; status: string }[] = [];
  const timezone = context.businessTimezone;
  const localTimes = (slots: { start: string }[], zone: string) => slots.map(slot => { const p = zonedParts(slot.start, zone); return `${p.date} ${p.time}`; });
  const addAvailability = async (instanceId: string | null, serviceId: string, date: unknown, excludeBookingId?: string) => {
    try {
      if (!timezone) throw new Error("calendar_timezone_unverified");
      if (typeof date === "string") {
        const slots = await availableSlots(params.businessId, serviceId, date, excludeBookingId);
        availability.push({ instanceId, serviceId, date, starts: localTimes(slots, timezone), status: "complete" });
      } else availability.push({ instanceId, serviceId, date: "next_days", starts: localTimes(await nextFreeSlots(params.businessId, serviceId, timezone, 7, 8, excludeBookingId), timezone), status: "partial" });
    } catch { availability.push({ instanceId, serviceId, date: typeof date === "string" ? date : "next_days", starts: [], status: "unverified" }); }
  };
  if (hasBookingCalendar && (mode === "live" || isIsolatedExecution())) {
    for (const instance of Object.values(state.instances).filter(i => i.id === state.focusId && (i.status === "waiting_input" || i.status === "waiting_approval"))) {
      const version = versions.get(instance.versionId);
      if (definitions.find(d => d.id === instance.definitionId && d.versionId === instance.versionId)?.collection) continue;
      for (const node of version?.graph.nodes.filter(n => n.kind === "booking") ?? []) {
        const { key } = bookingFields(node.id), serviceId = instance.facts[key("serviceId")]?.value;
        if (typeof serviceId !== "string" || !definitions.find(d => d.id === instance.definitionId && d.versionId === instance.versionId)?.steps
          .some(s => s.id === key("create") && s.kind === "effect" && s.tool === "booking.create")) continue;
        const date = instance.facts[key("date")]?.value;
        await addAvailability(instance.id, serviceId, date);
        if (instance.stepId === key("review") && instance.wait?.kind === "approval") {
          const availabilityRead = availability.at(-1)!;
          const requested = `${date} ${instance.facts[key("time")]?.value}`;
          const review = notices.findIndex(n => n.kind === "approval" && n.targetId === instance.wait!.id);
          if (!availabilityRead.starts.includes(requested)) {
            delete instance.wait.presentedAt;
            if (review >= 0) notices[review] = { kind: "clarify", instanceId: instance.id, reason: availabilityRead.status === "unverified" ? "availability_unverified" : "slot_unavailable",
              text: availabilityRead.status === "unverified" ? "Could not verify this appointment time. Keep the details for a retry." :
                "This time is unavailable. Ask for another time using the verified alternatives; keep the other booking details." };
          } else if (review < 0 && instance.wait.presentedAt === undefined && instance.wait.expiresAt > Date.now() && !notices.length) {
            // A previous read may have failed before the customer could see the review.
            const step = definitions.find(d => d.id === instance.definitionId && d.versionId === instance.versionId)?.steps.find(s => s.id === instance.stepId);
            if (step?.kind === "confirm") notices.push({ kind: "approval", instanceId: instance.id, targetId: instance.wait.id, text: step.label });
          }
        }
      }
      for (const node of version?.graph.nodes.filter(n => n.kind === "booking_manage") ?? []) {
        const { key } = bookingManageFields(node.id), serviceId = instance.facts[key("serviceId")]?.value, bookingId = instance.facts[key("bookingId")]?.value;
        // Moving a booking: its own time does not count as taken. Chat Lab never reads a live booking.
        // Without a new date yet, the whole day of the current booking is read (a move often changes only the
        // time); the next free days follow as a partial list.
        if (instance.facts[key("action")]?.value === "reschedule" && typeof serviceId === "string" && typeof bookingId === "string" && !isIsolatedExecution()) {
          const date = instance.facts[key("date")]?.value, current = instance.facts[key("startsAt")]?.value;
          const currentDate = typeof current === "string" ? current.slice(0, 10) : undefined;
          if (typeof date === "string") await addAvailability(instance.id, serviceId, date, bookingId);
          else {
            if (currentDate) await addAvailability(instance.id, serviceId, currentDate, bookingId);
            await addAvailability(instance.id, serviceId, undefined, bookingId);
          }
        }
      }
    }
  }
  const lookup = state.pendingTurn?.availabilityQuery;
  if (lookup && bookingLookups.some(flow => flow.versionId === lookup.versionId && flow.definitionId === lookup.definitionId &&
    (!flow.serviceIds.length || flow.serviceIds.includes(lookup.serviceId))) &&
    context.services.records.some(row => row.id === lookup.serviceId && row.booking_enabled)) {
    const alreadyRead = availability.some(a => a.serviceId === lookup.serviceId && a.date === (lookup.date ?? "next_days") &&
      a.instanceId && state.instances[a.instanceId]?.definitionId === lookup.definitionId && state.instances[a.instanceId]?.versionId === lookup.versionId);
    if (!alreadyRead) await addAvailability(null, lookup.serviceId, lookup.date);
  }
  for (const row of availability) {
    const base = { capability: "customer.availability", conversationId: state.conversationId, ref: `${event.id}:${row.serviceId}:${row.date}` };
    capabilityEvents.push({ ...base, point: "started" }, { ...base, point: row.status === "unverified" ? "unverified" : row.starts.length ? "available" : "no_slots" });
  }
  const [training, documents] = await Promise.all([
    processTrainingContext(state, versions, params.message, mode === "test" ? params.trainingPreview?.memories : undefined),
    params.message.trim() ? retrieveBusinessSources(params.businessId, params.message, state.retrieval, trace, undefined,
      { semanticRouting: true, deadline: deadline - 8000, history }) : null,
  ]);
  // A reading the server refused (an identifier it did not issue, an expired or unpresented review, a quote
  // not in the message) is kept with its code, so a live refusal can be diagnosed without the trace.
  for (const notice of notices) if (notice.kind === "clarify" && notice.reason)
    capabilityEvents.push({ capability: "customer.understanding", conversationId: state.conversationId, ref: event.id, point: "refused", reason: notice.reason });
  if (training.examplesUnavailable) {
    trace?.({ stage: "ai", label: "Training examples unavailable; reply composed without them", status: "error" });
    capabilityEvents.push({ capability: "customer.training", conversationId: state.conversationId, ref: event.id, point: "unavailable" });
  }
  // The owner's choice for a question the business's sources do not answer, with the questions already waiting for
  // the owner. Unreadable requests leave the reply as before (it says it does not have the information), never silent.
  const requests = params.knowledgeResume ? null : await openKnowledgeRequests(params.businessId, transport?.conversationId ?? null);
  if (!requests && !params.knowledgeResume) trace?.({ stage: "context", label: "Knowledge requests unavailable; reply cannot wait for the owner", status: "error" });
  const missing = requests ? { requests, handoffMessage: handoffWording ?? defaultHandoffMessage,
    mode: behavior.missingKnowledge === "handoff" && modules && !modules.includes("inbox") ? "wait" as const : behavior.missingKnowledge } : undefined;
  const resume = params.knowledgeResume;
  // Verified current values of the chosen knowledge that reads a live source; an outdated one is read again first
  // (live only). An unreadable store gives none, so such a question goes to the owner like any missing knowledge.
  const liveFacts = await liveFactsFor(params.businessId, context.knowledge.records, { refresh: mode === "live", deadline }).catch(() => {
    trace?.({ stage: "context", label: "Live values unavailable", status: "error" });
    return [];
  });
  if (liveFacts.length) trace?.({ stage: "context", label: "Live values for the reply", data: { facts: liveFacts.map(fact => ({ id: fact.id, knowledgeId: fact.knowledgeId, status: fact.status, sourceDate: fact.sourceDate })) } });
  const composed = await composeProcessReply({ message: params.message, history, state, env, notices, channel: params.source, missing,
    ...(resume ? { resume: { customerMessage: resume.customerMessage, question: resume.question, ownerAnswer: resume.answer, scope: resume.scope } } : {}),
    context: { ...context, availability, training, profileMemory: state.profileMemory, ...(liveFacts.length ? { liveFacts } : {}),
      documents: documents ? { records: documents.documents, evidence: documents.evidence, clarification: documents.clarification } : null }, deadline });
  for (const fact of liveFacts) {
    const used = composed.liveFactsUsed?.includes(fact.id);
    if (used || fact.status === "unavailable") capabilityEvents.push({ capability: "customer.live_source", conversationId: state.conversationId, ref: `knowledge:${fact.knowledgeId}`,
      point: !used ? "unavailable" : fact.status === "stale" ? "stale_used" : "used" });
  }
  // The reply's reading of a question the sources do not answer counts only with the customer's own words and a
  // request the server offered (or a new one); then the owner's choice applies.
  const unanswered = composed.unanswered && missing && quoted(composed.unanswered.evidence)
    && (composed.unanswered.requestId === null || missing.requests.some(request => request.id === composed.unanswered!.requestId)) ? composed.unanswered : undefined;
  if (composed.unanswered && !unanswered)
    capabilityEvents.push({ capability: "customer.knowledge_gap", conversationId: state.conversationId, ref: event.id, point: "refused",
      reason: quoted(composed.unanswered.evidence) ? "request_not_offered" : "quote_not_in_message" });
  // The customer is told the business will find out at most once per question: the server adds the reply's
  // acknowledgement only when the owner chose so and this chat has not been told for that question already.
  const toldBefore = Boolean(unanswered?.requestId && missing?.requests.some(request => request.id === unanswered.requestId && request.acknowledgedHere));
  const acknowledgement = missing?.mode === "acknowledge" && unanswered && !toldBefore ? unanswered.acknowledgement : "";
  if (acknowledgement) composed.reply = composed.targetIds.length ? `${acknowledgement}\n\n${composed.reply.trim()}` : [composed.reply.trim(), acknowledgement].filter(Boolean).join("\n\n");
  // No message is a valid outcome only when the missing answer was all there was to say and the owner chose to wait
  // (or the customer was already told): no process question, approval, offer, handoff or other notice is left unsaid.
  const suspended = Boolean(unanswered) && (missing?.mode === "wait" || missing?.mode === "acknowledge") && !composed.reply.trim()
    && !composed.targetIds.length && !notices.length && !handoff;
  // A resume whose question the customer no longer needs answered writes nothing; the server closes the wait.
  const resumeAnswered = Boolean(resume) && composed.resumeRelevant === true && Boolean(composed.reply.trim());
  if (resume) trace?.({ stage: "ai", label: "Knowledge resume", data: { linkId: resume.linkId, relevant: composed.resumeRelevant ?? null } });
  if (!composed.reply.trim() && !suspended && !(resume && !resumeAnswered)) throw new Error("empty_process_reply");
  if (resume && !resumeAnswered) composed.reply = "";
  const gapHandoff = Boolean(unanswered) && missing?.mode === "handoff";
  if (gapHandoff) {
    handoff = true;
    if (mode === "test") recordExternalAction({ kind: "staff.handoff", disposition: "SIMULATED", detail: "process_runtime_no_staff_notification" });
  }
  const knowledgeGap = unanswered && missing ? { question: unanswered.question, requestId: unanswered.requestId, evidence: unanswered.evidence,
    acknowledged: Boolean(acknowledgement), handoff: gapHandoff } : undefined;
  if (knowledgeGap) {
    if (mode === "test") recordExternalAction({ kind: "knowledge.request", disposition: "SIMULATED", detail: suspended ? "no_customer_message" : missing!.mode });
    capabilityEvents.push({ capability: "customer.knowledge_gap", conversationId: state.conversationId, ref: event.id,
      point: suspended ? "suspended" : gapHandoff ? "handed_off" : knowledgeGap.acknowledged ? "acknowledged" : "partial" });
  }
  trace?.({ stage: "ai", label: "Missing knowledge", data: { mode: missing?.mode ?? null, offered: missing?.requests.map(request => request.id) ?? [],
    reading: composed.unanswered ? { requestId: composed.unanswered.requestId, accepted: Boolean(unanswered) } : null, acknowledged: Boolean(acknowledgement), toldBefore, suspended } });
  // The isolated session token is issued together with this reply. Live channels require the SQL delivery receipt.
  const expectedRevision = state.revision;
  delete state.pendingTurn;
  if (documents) state.retrieval = documents.context;
  const catalogPresentation = catalogPresentationFromReply(params.businessId, composed.reply, composed.presented, Date.now());
  if (catalogPresentation) state.catalogPresentation = catalogPresentation;
  else delete state.catalogPresentation;
  state.handoffRequested = handoff;
  if (mode === "test") state = recordPresentation(state, composed.targetIds, Date.now());
  else state.revision++;
  // A turn in which a process ended (or the customer was handed to staff) closes the request: later facts
  // cannot quote the customer's messages from before it.
  const ended = new Set<InstanceStatus>(["completed", "cancelled", "failed", "handoff"]);
  const closed = handoff || Object.values(state.instances).some(instance => ended.has(instance.status)
    && !(Object.hasOwn(startState.instances, instance.id) && ended.has(startState.instances[instance.id].status)));
  const storedAt = Date.now();
  // A suspended turn wrote nothing to the customer: the history keeps only what they said.
  state.history = [...history, ...(resume ? [] : [{ role: "user" as const, content: params.message, at: storedAt }]),
    ...(suspended || resume && !resumeAnswered ? [] : [{ role: "assistant" as const, content: composed.reply, at: storedAt, ...(closed ? { closed: true as const } : {}) }])].slice(-16);
  trace?.({ stage: "workflow", label: "Process checkpoint prepared", data: { eventId: event.id, previousRevision: beforeRevision, revision: state.revision,
    instances: Object.values(state.instances).map(i => ({ id: i.id, definitionId: i.definitionId, versionId: i.versionId, stepId: i.stepId, status: i.status, waitId: i.wait?.id })),
    presentedTargetIds: composed.targetIds, mode } });
  trace?.({ stage: "ai", label: "Process reply composed", data: { responseId: composed.responseId, usage: { input_tokens: composed.inputTokens, output_tokens: composed.outputTokens, total_tokens: composed.inputTokens + composed.outputTokens } } });
  const productPhotos = composed.presented?.kind === "product"
    ? await replyProductPhotos({ businessId: params.businessId, productIds: composed.presented.items.map(item => item.id), communication: agent?.communication,
      conversationId: mode === "live" ? transport?.conversationId : null })
    : [];
  const active = state.focusId ? state.instances[state.focusId] : Object.values(state.instances).at(-1);
  const definition = active ? definitionFor(state, active, env) : undefined;
  const version = active ? versions.get(active.versionId) : current;
  const nextState = { ...emptyState(), runtime: state, step_key: active?.stepId ?? null,
    recentMessages: state.history };
  return { ...(active && definition && version ? { preparedRequest: processPreparedRequest(active, definition, version, Date.now()) } : {}), ...(transport ? { processCheckpoint: { event: { ...event, id: `job:${transport.jobId}:reply` }, expectedRevision, targetIds: composed.targetIds } } : {}), reply: composed.reply, nextState, previousResponseId: null, productName: null, capabilityEvents,
    ...(unhappy ? { escalation: unhappy } : {}),
    ...(lead ? { interest: lead } : {}),
    ...(knowledgeGap ? { knowledgeGap } : {}),
    ...(suspended ? { suspended: true as const } : {}),
    ...(resume ? { knowledgeResume: { linkId: resume.linkId, answered: resumeAnswered } } : {}),
    ...(composed.presented?.kind === "product" ? { presentedProducts: [...composed.presented.items] } : {}),
    ...(productPhotos.length ? { productPhotos } : {}),
    ...(composed.presented?.kind === "service" ? { presentedServices: [...composed.presented.items] } : {}),
    workflowProgress: definition?.fields.map(f => ({ key: f.id, label: f.label, kind: "text" as const,
      status: active?.facts[f.id] ? "done" as const : active?.wait?.fieldId === f.id ? "current" as const : "pending" as const,
      value: active?.facts[f.id] ? String(active.facts[f.id].value) : null })) ?? [],
    ...(active && version ? { visualWorkflow: { graph: version.graph, traversedNodeIds: traversed,
      state: { versionId: version.id, nodeId: editorStep(version, active.stepId), status: active.status === "completed" ? "completed" as const : active.status === "handoff" ? "handoff" as const : "waiting" as const,
        visited: [...new Set((active.visited ?? []).map(id => editorStep(version, id)))], values: Object.fromEntries(Object.values(active.facts).map(f => [f.fieldId, String(f.value)])), awaiting: !!active.wait } } } : {}),
    externalActions: snapshotExternalActions(),
    ...(handoff ? { handoff: true, advisoryHandoff: mode === "test" } : {}),
    debug: { model: modelUsed ?? modelFor("customer"), source: "ai", fallbackReason: null, agentConfigured: !!agent?.instructions, knowledgeCount: grounding.knowledge.records.length,
      knowledgeTitles: grounding.knowledge.records.map(record => record.title).slice(0, 12),
      productCount: grounding.products.records.length, trainingMemoryIds: training.rules.map(r => r.id), workflowSteps: definition?.steps.map(s => s.id) ?? [], elapsedMs: Date.now() - started },
  };
}

function leftoverSession(state?: AgentTurnParams["state"]) {
  if (!state) return false;
  const processes = (state as { processes?: { active?: unknown } }).processes;
  return Boolean(state.visual || state.product_id || Object.keys(state.fields ?? {}).length || processes?.active);
}

