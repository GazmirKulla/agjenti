/**
 * Where one Assistant request spends its time on the server, measured with the monotonic clock (`performance.now`).
 *
 * Carried explicitly on `access.session.timing`, never in AsyncLocalStorage: Next.js copies every store into `after()`
 * work, and customer turns resumed from an Assistant confirmation run there. Request-scoped; never persisted or sent to
 * a model. It records phase codes, durations, counts and token numbers only: never text, ids of customers, arguments or
 * answers. Recording cannot fail or change the work it measures.
 */
export const TURN_PHASES = [
  "auth", // getRequestUser + requireBusinessAccess
  "profile", // loadDashboardProfile
  "body", // reading and parsing the request body
  "allowance", // the message allowance check
  "switches", // the business's composed-answers switch
  "briefing_intent", // model: is this a briefing question (composed answers off)
  "materials", // attachments and links resolved to text
  "begin", // durable turn begun + conversation read
  "chart_intent", // model: is this an order-chart question
  "chart", // the order chart reply
  "relation", // model: is the request independent of the stored plan
  "prior_plan", // read-only recheck of the stored plan
  "context", // planner context and display settings
  "planner_model", // each planner model call (askModel)
  "reader", // each planner read (readers, catalog search)
  "configuration_review", // model: configuration review
  "configuration_execute", // configuration plan prepared and executed (writes)
  "title", // model: conversation title
  "persist", // reply stored + conversation re-read
  "fail", // failed turn stored
  "billing", // one message counted against the allowance
] as const;
export type TurnPhase = typeof TURN_PHASES[number];

type Phase = { ms: number; count: number };
export type PlannerTokens = { input: number; output: number; cached: number; reasoning: number };

export type TurnTiming = {
  /** Runs `work` and adds its duration to `phase`, also when it throws. `work` starts synchronously. */
  measure<T>(phase: TurnPhase, work: () => Promise<T>): Promise<T>;
  /** Adds the token numbers a planner response reported. */
  plannerTokens(usage: unknown): void;
  /** Counts a planner attempt whose proposal went back for repair (a RETRY that was not a search). */
  repair(): void;
  summary(outcome: { mode: string; status: number }): Record<string, unknown>;
};

const ms = (value: number) => Math.round(value * 10) / 10;
const count = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;

export function turnTiming(now: () => number = () => performance.now()): TurnTiming {
  const started = now();
  const phases = new Map<TurnPhase, Phase>();
  const tokens: PlannerTokens = { input: 0, output: 0, cached: 0, reasoning: 0 };
  let repairs = 0;
  const add = (phase: TurnPhase, duration: number) => {
    const entry = phases.get(phase) ?? { ms: 0, count: 0 };
    entry.ms += duration;
    entry.count++;
    phases.set(phase, entry);
  };
  return {
    async measure(phase, work) {
      const begun = now();
      try { return await work(); }
      finally { try { add(phase, now() - begun); } catch { /* Timing never affects the turn. */ } }
    },
    plannerTokens(usage) {
      try {
        const value = (usage && typeof usage === "object" ? usage : {}) as Record<string, unknown>;
        const input = value.input_tokens_details as Record<string, unknown> | undefined;
        const output = value.output_tokens_details as Record<string, unknown> | undefined;
        tokens.input += count(value.input_tokens);
        tokens.output += count(value.output_tokens);
        tokens.cached += count(input?.cached_tokens);
        tokens.reasoning += count(output?.reasoning_tokens);
      } catch { /* Timing never affects the turn. */ }
    },
    repair() { repairs++; },
    summary({ mode, status }) {
      const total = now() - started;
      const measured = [...phases.values()].reduce((sum, phase) => sum + phase.ms, 0);
      const models = (["briefing_intent", "chart_intent", "relation", "planner_model", "configuration_review", "title"] as const)
        .reduce((sum, phase) => sum + (phases.get(phase)?.count ?? 0), 0);
      return {
        mode, status, totalMs: ms(total),
        // Time in no named phase (routing inside the handler, validation, composition, ticket signing…). Phases can
        // overlap only when the code runs them concurrently, which today it does not.
        otherMs: ms(Math.max(0, total - measured)),
        phases: Object.fromEntries(TURN_PHASES.flatMap(phase => {
          const entry = phases.get(phase);
          return entry ? [[phase, { ms: ms(entry.ms), n: entry.count }]] : [];
        })),
        // Model calls started (not HTTP attempts: the planner client never retries; other clients may, unseen here).
        modelCalls: models,
        plannerRepairs: repairs,
        plannerTokens: tokens,
      };
    },
  };
}

/** The timing of a request, if its route measures it: absent for benchmarks, scripts and tests. */
export const timingOf = (access: { session?: { timing?: TurnTiming } }) => access.session?.timing;

/** `measure` when the request is timed; otherwise the work runs exactly as without timing. */
export function timed<T>(access: { session?: { timing?: TurnTiming } }, phase: TurnPhase, work: () => Promise<T>): Promise<T> {
  const timing = timingOf(access);
  return timing ? timing.measure(phase, work) : work();
}
