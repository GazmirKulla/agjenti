// Live evaluation harness: the real customer agent in isolated test mode. order.create is simulated, nothing real is
// written, no message is sent and no owner is notified. Only on request (AGJENTI_LIVE_EVAL=1, OPENAI_API_KEY).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import OpenAI from "openai";
import { effectiveModel, rewriteRequestModel } from "@/lib/ai/model-choice";
import { processAgentTurn } from "@/lib/conversations/process-agent-turn";

export const BUSINESS = process.env.EVAL_BUSINESS ?? "07c3b41e-2b93-4a38-8ed3-89c3cc767ab1";
export type Usage = { input: number; cached: number; output: number; calls: number };
export const usage: Usage = { input: 0, cached: 0, output: 0, calls: 0 };
type RawUsage = { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number } };
export const addUsage = (u?: RawUsage) => {
  if (!u) return; usage.calls++; usage.input += u.input_tokens ?? 0; usage.output += u.output_tokens ?? 0; usage.cached += u.input_tokens_details?.cached_tokens ?? 0;
};
export const costUsd = (u: Usage = usage) => Number((((u.input - u.cached) * 0.2 + u.cached * 0.02 + u.output * 1.2) / 1e6).toFixed(3));

/**
 * The run's AI budget (EVAL_BUDGET_USD, default 1.00) across every run of this evaluation (EVAL_LEDGER keeps what was
 * spent). Before each request, its worst case (every input character a token, the whole output allowance, uncached) is
 * reserved; a request that would pass the budget with every reservation in flight is never sent. Each answer settles to
 * its measured usage. Parallel requests and SDK retries go through the same check, since every request does.
 */
const PRICE = { input: 0.2e-6, cached: 0.02e-6, output: 1.2e-6 };
export const budget = { limit: Number(process.env.EVAL_BUDGET_USD ?? 1), spentBefore: 0, spent: 0, reserved: 0, refused: 0, unmeasured: 0 };
export class BudgetExhausted extends Error { constructor() { super("eval_budget_exhausted"); } }
const ledger = process.env.EVAL_LEDGER;
if (ledger && existsSync(ledger)) budget.spentBefore = Number(JSON.parse(readFileSync(ledger, "utf8")).spentUsd ?? 0);
export const remainingUsd = () => budget.limit - budget.spentBefore - budget.spent - budget.reserved;
function worstCase(init?: RequestInit) {
  const body = typeof init?.body === "string" ? init.body : "";
  let maxOutput = 4000;
  try { maxOutput = Number(JSON.parse(body).max_output_tokens ?? 4000); } catch { /* not JSON */ }
  return body.length * PRICE.input + maxOutput * PRICE.output;
}
function measured(u: RawUsage) {
  const cached = u.input_tokens_details?.cached_tokens ?? 0;
  return ((u.input_tokens ?? 0) - cached) * PRICE.input + cached * PRICE.cached + (u.output_tokens ?? 0) * PRICE.output;
}
function writeLedger() {
  if (ledger) writeFileSync(ledger, JSON.stringify({ limitUsd: budget.limit, spentUsd: Number((budget.spentBefore + budget.spent).toFixed(4)), updatedAt: new Date().toISOString() }, null, 2));
}

/** Resolves the business's model once and points the placeholder model of every request at it, under the budget. */
export async function useBusinessModel() {
  const model = await effectiveModel(BUSINESS, "customer");
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.includes("api.openai.com")) return real(input, init);
    init = rewriteRequestModel(init, model);
    const hold = worstCase(init);
    if (hold > remainingUsd()) { budget.refused++; throw new BudgetExhausted(); }
    budget.reserved += hold;
    try {
      const response = await real(input, init);
      const used = await response.clone().json().then((json: { usage?: RawUsage }) => json.usage ? measured(json.usage) : hold).catch(() => hold);
      budget.spent += used;
      return response;
    } catch (error) {
      // A request that timed out or failed may still be billed: it counts at its worst case.
      budget.spent += hold; budget.unmeasured++; throw error;
    } finally { budget.reserved -= hold; writeLedger(); }
  }) as typeof fetch;
  return { model, client: new OpenAI({ apiKey: process.env.OPENAI_API_KEY, maxRetries: 0, timeout: 60000 }) };
}

type Runtime = { instances?: Record<string, { id: string; status: string; definitionId: string; confirmedReviews?: { eventId: string }[];
  action?: { id: string; tool: string; status: string; input?: Record<string, unknown>; approval?: { eventId: string } } }> };
export type OrderInput = Record<string, unknown> & { _actionId: string; _approvedBy: string | null };
/** Every order the state machine created (simulated) in this conversation, by action, with the customer event that approved it. */
export function ordersOf(runtime: Runtime | undefined): OrderInput[] {
  return Object.values(runtime?.instances ?? {}).flatMap(i => i.action?.tool === "order.create" && (i.action.status === "simulated" || i.action.status === "succeeded")
    ? [{ ...(i.action.input ?? {}), _actionId: i.action.id, _approvedBy: i.action.approval?.eventId ?? i.confirmedReviews?.at(-1)?.eventId ?? null }] : []);
}

export type AgentStep = {
  reply: string; handoff: boolean; suspended: boolean; orders: OrderInput[]; refused: string[];
  escalation?: unknown; knowledgeGap?: unknown; observation?: unknown; trace?: string[]; error?: string; state: unknown;
  /** The reply as the model wrote it, as the server validated it and as composed: tells a reply the model never wrote from one the server dropped. */
  replyDiagnostic?: { stage: string; value: unknown }[];
  /** Every capability event of the turn (codes only): refusals, dropped answers, knowledge gaps, recompositions. */
  events?: { capability: string; point: string; reason?: string }[];
  usage?: { calls: number; input: number; cached: number; output: number; ms: number };
};

/** One customer message through the real agent, carrying the conversation state. */
export async function agentTurn(message: string, state: unknown): Promise<AgentStep> {
  let observation: unknown;
  const trace: string[] = [];
  const replyDiagnostic: { stage: string; value: unknown }[] = [];
  const began = Date.now();
  const before = { ...usage };
  const spent = () => ({ calls: usage.calls - before.calls, input: usage.input - before.input, cached: usage.cached - before.cached, output: usage.output - before.output, ms: Date.now() - began });
  try {
    const result = await processAgentTurn({ mode: "test", businessId: BUSINESS, message, hasPhoto: false, state: state as never,
      replyDiagnostic: { capture: (stage, value) => { replyDiagnostic.push({ stage, value }); } },
      onTrace: event => {
        trace.push(`${Date.now() - began}ms ${event.stage}:${event.status ?? ""}:${event.label}`
          + (/Missing knowledge|reply composed|Escalation decided|reply refused|attempt|Stock checks/i.test(event.label) && event.data ? ` ${JSON.stringify(event.data).slice(0, 900)}` : ""));
        const data = event.data as { usage?: RawUsage } | undefined;
        if (event.stage === "ai" && data?.usage && /observation|reply composed/i.test(event.label)) addUsage(data.usage);
        if (event.stage === "ai" && /observation validated/i.test(event.label)) observation = event.data;
      } });
    const r = result as unknown as { reply: string; nextState: { runtime?: Runtime }; handoff?: boolean; suspended?: boolean; escalation?: unknown; knowledgeGap?: unknown;
      capabilityEvents?: { capability: string; point: string; reason?: string }[] };
    const refused = (r.capabilityEvents ?? []).filter(e => e.capability === "customer.understanding").map(e => `${e.point}:${e.reason}`);
    return { reply: r.reply, handoff: Boolean(r.handoff), suspended: Boolean(r.suspended), orders: ordersOf(r.nextState.runtime), refused,
      escalation: r.escalation, knowledgeGap: r.knowledgeGap, observation, trace, state: r.nextState,
      replyDiagnostic, events: (r.capabilityEvents ?? []).map(e => ({ capability: e.capability, point: e.point, ...(e.reason ? { reason: e.reason } : {}) })), usage: spent() };
  } catch (error) {
    return { reply: "", handoff: false, suspended: false, orders: [], refused: [], observation, trace, replyDiagnostic, usage: spent(), error: [String(error), (error as { reason?: string }).reason, (error as { field?: string }).field, String((error as { cause?: unknown }).cause ?? "").slice(0, 300)].filter(Boolean).join(" · "), state };
  }
}

export function save(dir: string, name: string, value: unknown) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/${name}`, JSON.stringify(value, null, 2));
}

/** Runs tasks with a fixed number in flight. */
export async function pool<T, R>(items: T[], parallel: number, run: (item: T) => Promise<R>) {
  const queue = [...items], out: R[] = [];
  await Promise.all(Array.from({ length: parallel }, async () => { while (queue.length) out.push(await run(queue.shift()!)); }));
  return out;
}
