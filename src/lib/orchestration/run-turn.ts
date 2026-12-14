import { FulfillmentQuoteRequired, TransitionError, type CustomerEvent, type FulfillmentQuoteRequest, type Observation, type RuntimeNotice, type Snapshot, type Transition } from "./contracts";
import { digest } from "./definition";
import { transitionCustomer, transitionActionResult, type Environment } from "./transition";
import { executePreparedAction, validOutput, type ToolAdapter } from "./execute";
import { commitProcessCheckpoint, processExecutionStore, type ProcessLease } from "./persistence";

/** Asks the business website for a delivery fee; null when it gave none (the turn then asks the customer to wait). */
export type QuoteFulfillment = (request: FulfillmentQuoteRequest) => Promise<number | null>;
/** At most this many website quotes in one transition (a method and then its payment, say). */
const MAX_QUOTES = 2;

/**
 * Runs a transition and, each time it needs the website's delivery fee, asks the website and runs it again with the
 * fee (contract 2.1). Without an answer it fails as `fulfillment_quote_unavailable`: never a fee the website did not give.
 */
async function withQuotes(env: Environment, quote: QuoteFulfillment | undefined, run: (env: Environment) => Transition): Promise<Transition> {
  const quotes: Record<string, number> = { ...env.fulfillmentQuotes };
  for (let asked = 0; ; asked++) {
    try { return run({ ...env, fulfillmentQuotes: quotes, now: Date.now() }); }
    catch (error) {
      if (!(error instanceof FulfillmentQuoteRequired)) throw error;
      const fee = quote && asked < MAX_QUOTES ? await quote(error.request).catch(() => null) : null;
      if (fee === null || !Number.isFinite(fee) || fee < 0) throw new TransitionError("fulfillment_quote_unavailable");
      quotes[error.key] = fee;
      env = { ...env, fulfillmentQuotes: quotes };
    }
  }
}

/** The second reading, applied to the first transition's state; only facts and photos for the named instances count. */
async function withRereading(first: Transition, input: { event: CustomerEvent; env: Environment; quote?: QuoteFulfillment;
  reread?: (state: Snapshot, first: Transition) => Promise<{ observation: Observation; instanceIds: string[] } | null> }): Promise<Transition> {
  if (!input.reread) return first;
  let second;
  try { second = await input.reread(first.state, first); } catch { return first; }
  if (!second) return first;
  const targets = new Set(second.instanceIds);
  const commands = second.observation.commands.filter(c => (c.kind === "facts" || c.kind === "use_photo") && targets.has(c.instanceId));
  if (!commands.length || second.observation.needsClarification) return first;
  try {
    // One turn moves the revision by one (the checkpoint requires it): the second reading continues from the
    // first one's state at the turn's revision. An attachment was already counted by the first reading.
    const base = { ...first.state, revision: first.state.revision - 1 };
    const next = await withQuotes({ ...input.env, photoReceived: false, photoIds: undefined }, input.quote,
      env => transitionCustomer(base, input.event, { revision: base.revision, needsClarification: false, commands }, env));
    // The re-read instances ask again from where they are now, and so does a checkout whose items changed (its first
    // question is replaced, not asked twice); every other notice of the first reading stays.
    const replaced = (n: RuntimeNotice) => targets.has(n.instanceId!) || next.notices.some(m => m.instanceId === n.instanceId && m.kind === n.kind);
    return { state: next.state, notices: [...first.notices.filter(n => !n.instanceId || !replaced(n)), ...next.notices], actions: [...first.actions, ...next.actions] };
  } catch (error) {
    if (error instanceof TransitionError) return first;
    throw error;
  }
}
/** One turn protocol for isolated and live execution. Recover persisted work before interpreting again. */
export async function runProcessTurn(input: {
  state: Snapshot; event: CustomerEvent; env: Environment; deadline: number;
  interpret: () => Promise<Observation>; adapters: ToolAdapter[]; lease?: ProcessLease;
  /**
   * A second reading of the same customer message after the first one changed what the process asks (a product
   * named for the first time adds its own questions). Returns the facts for the instances it names, or null.
   * It only adds facts: a failure or a refused fact keeps the first transition as it was.
   */
  reread?: (state: Snapshot, first: Transition) => Promise<{ observation: Observation; instanceIds: string[] } | null>;
  onState?: (state: Snapshot) => void;
  validate?: (transition: Transition) => void;
  /** The business website's delivery fee for an order whose method it prices (contract 2.1). */
  quote?: QuoteFulfillment;
}): Promise<Transition> {
  let state = structuredClone(input.state);
  const live = input.env.mode === "live";
  if (live && !input.lease) throw new TransitionError("process_lease_required");
  const messageDigest = digest(input.event.message);
  if (state.pendingTurn && (state.pendingTurn.eventId !== input.event.id || state.pendingTurn.messageDigest !== messageDigest))
    throw new TransitionError("unfinished_process_turn");
  const recoveryNotices: Transition["notices"] = [];
  if (live) for (const instance of Object.values(state.instances)) {
    const action = instance.action;
    if (!action || action.status !== "running" && action.status !== "unknown") continue;
    const adapter = input.adapters.find(a => a.key === action.tool && a.version === action.toolVersion);
    if (!adapter?.reconcile || input.deadline - Date.now() < 1000) continue;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const receipt = await Promise.race([
        Promise.resolve().then(() => adapter.reconcile!(structuredClone(action), { businessId: state.businessId, conversationId: state.conversationId, revision: state.revision, signal: controller.signal })).catch(() => null),
        new Promise<null>(resolve => { timer = setTimeout(() => { controller.abort(); resolve(null); }, Math.min(5000, input.deadline - Date.now())); }),
      ]);
      if (!receipt || receipt.status !== "succeeded" && receipt.status !== "failed" || !validOutput(receipt.output)) continue;
      const next = transitionActionResult(state, { instanceId: instance.id, actionId: action.id, ...receipt }, { ...input.env, now: Date.now() });
      if (next.state.pendingTurn) next.state.pendingTurn.notices.push(...next.notices);
      await processExecutionStore({ businessId: state.businessId, conversationId: state.conversationId, lease: input.lease! })
        .finish(next, state.revision, { actionId: action.id, inputDigest: action.inputDigest, ...receipt });
      state = next.state; if (!state.pendingTurn) recoveryNotices.push(...next.notices); input.onState?.(state);
    } finally { if (timer) clearTimeout(timer); }
  }
  let result: Transition;
  if (state.pendingTurn) {
    if (state.pendingTurn.eventId !== input.event.id || state.pendingTurn.messageDigest !== messageDigest) throw new TransitionError("unfinished_process_turn");
    result = { state, notices: state.pendingTurn.notices, actions: Object.values(state.instances).flatMap(i => i.action?.status === "prepared" ? [i.action] : []) };
  } else {
    const observation = await input.interpret();
    let availabilityQuery;
    let closure: true | undefined;
    try {
      result = await withQuotes(input.env, input.quote, env => transitionCustomer(state, input.event, observation, env));
      if (!observation.needsClarification && observation.availabilityQuery && input.event.message.includes(observation.availabilityQuery.evidence))
        availabilityQuery = observation.availabilityQuery;
      result = await withRereading(result, input);
      if (!observation.needsClarification && !observation.commands.length && !observation.conditions?.length
        && !observation.availabilityQuery && !observation.escalation && !observation.interest
        && !result.notices.length && !result.actions.length && observation.closure
        && input.event.message.trim() && observation.closure.evidence.trim() === input.event.message.trim()) closure = true;
      delete result.state.refusedReadings;
    }
    catch (error) {
      if (!(error instanceof TransitionError)) throw error;
      const refusedReadings = { count: (state.refusedReadings?.count ?? 0) + 1, reason: error.code };
      result = { state: { ...state, revision: state.revision + 1, refusedReadings }, notices: [{ kind: "clarify", reason: error.code }], actions: [] };
    }
    result.state.pendingTurn = { eventId: input.event.id, messageDigest, ...(availabilityQuery ? { availabilityQuery } : {}), ...(closure ? { closure } : {}), notices: result.notices };
    input.validate?.(result);
    if (live) {
      const receipt = await commitProcessCheckpoint({ event: input.event, expectedRevision: state.revision, transition: result, lease: input.lease! });
      result.state = receipt.state;
      if (receipt.replayed) result = { state: receipt.state, notices: receipt.state.pendingTurn?.notices ?? [], actions: Object.values(receipt.state.instances).flatMap(i => i.action?.status === "prepared" ? [i.action] : []) };
    }
  }
  state = result.state;
  input.onState?.(state);
  if (Object.values(state.instances).some(i => i.action?.status === "running" || i.action?.status === "unknown")) {
    // The provider might already have committed. Never retry an uncertain side effect.
    return { state, actions: [], notices: [{ kind: "blocked", reason: "effect_reconciliation_required" }] };
  }
  const notices = [...recoveryNotices, ...result.notices], pending = [...new Map([...result.actions, ...Object.values(state.instances).flatMap(i => i.action?.status === "prepared" ? [i.action] : [])].map(a => [a.id, a])).values()];
  const durable = live ? processExecutionStore({ businessId: state.businessId, conversationId: state.conversationId, lease: input.lease! }) : null;
  for (let count = 0; pending.length; count++) {
    if (count >= 4) throw new TransitionError("execution_budget_exhausted");
    const action = pending.shift()!;
    const executed = await executePreparedAction({ state, instanceId: action.instanceId, actionId: action.id, env: input.env, adapters: input.adapters, deadline: input.deadline,
      store: {
        async claim(next, expected, actionId) {
          if (durable) return durable.claim(next, expected, actionId);
          if (state.revision !== expected) throw new TransitionError("stale_state");
          state = next; return { state, replayed: false };
        },
        async finish(next, expected, receipt) {
          next.state.pendingTurn = { eventId: input.event.id, messageDigest, ...(state.pendingTurn?.availabilityQuery ? { availabilityQuery: state.pendingTurn.availabilityQuery } : {}), notices: [...notices, ...next.notices] };
          if (durable) await durable.finish(next, expected, receipt);
          else if (state.revision !== expected) throw new TransitionError("stale_state");
          state = next.state;
        },
      },
    });
    state = executed.state;
    input.onState?.(state);
    notices.push(...(executed.transition?.notices ?? []));
    pending.push(...(executed.transition?.actions ?? []));
  }
  return { state, notices, actions: [] };
}
