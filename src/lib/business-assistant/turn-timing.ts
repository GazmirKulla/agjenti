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

type Phase = { ms: number; count: number; failed: number };
/** The planner's own per-request sum (`planning.usage` in service.ts), also logged as `[assistant.planning]`. */
export type PlannerUsage = { calls: number; input: number; output: number; cached: number; reasoning: number };

export type TurnTiming = {
  /** Runs `work` and adds its duration to `phase`, also when it throws (then also counted as failed). `work` starts synchronously. */
  measure<T>(phase: TurnPhase, work: () => Promise<T>): Promise<T>;
  /** Adds the planner's own usage sum for one planRequest (a request may plan more than once). */
  planner(usage: PlannerUsage): void;
  /** Counts a planner attempt whose proposal went back for repair (a RETRY that was not a search). */
  repair(): void;
  summary(outcome: { mode: string; status: number }): Record<string, unknown>;
};

/** Phases that may call a model. A phase can end without a call (no API key, a deterministic early answer). */
const MODEL_PHASES = ["briefing_intent", "chart_intent", "relation", "planner_model", "configuration_review", "title"] as const;
const ms = (value: number) => Math.round(value * 10) / 10;
const count = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;

export function turnTiming(now: () => number = () => performance.now()): TurnTiming {
  const started = now();
  const phases = new Map<TurnPhase, Phase>();
  const planner: PlannerUsage = { calls: 0, input: 0, output: 0, cached: 0, reasoning: 0 };
  let repairs = 0;
  // Time covered by at least one phase: the union of their intervals, so nested or concurrent phases are not counted
  // twice in otherMs. Per-phase ms stay inclusive (a nested phase's time is also inside its parent's).
  let open = 0, coverFrom = 0, covered = 0;
  const add = (phase: TurnPhase, duration: number, failed: boolean) => {
    const entry = phases.get(phase) ?? { ms: 0, count: 0, failed: 0 };
    entry.ms += duration;
    entry.count++;
    if (failed) entry.failed++;
    phases.set(phase, entry);
  };
  return {
    async measure(phase, work) {
      const begun = now();
      if (open++ === 0) coverFrom = begun;
      let failed = true;
      try { const value = await work(); failed = false; return value; }
      finally {
        try {
          const ended = now();
          add(phase, ended - begun, failed);
          if (--open === 0) covered += ended - coverFrom;
        } catch { /* Timing never affects the turn. */ }
      }
    },
    planner(usage) {
      try { for (const key of ["calls", "input", "output", "cached", "reasoning"] as const) planner[key] += count(usage?.[key]); }
      catch { /* Timing never affects the turn. */ }
    },
    repair() { repairs++; },
    summary({ mode, status }) {
      const at = now();
      const total = at - started;
      const coveredNow = covered + (open > 0 ? at - coverFrom : 0);
      const entered = (list: readonly TurnPhase[], key: "count" | "failed") => list.reduce((sum, phase) => sum + (phases.get(phase)?.[key] ?? 0), 0);
      const plannerStarted = phases.get("planner_model")?.count ?? 0;
      return {
        mode, status, totalMs: ms(total),
        // Time in no phase (routing inside the handler, validation, composition, ticket signing…).
        otherMs: ms(Math.max(0, total - coveredNow)),
        phases: Object.fromEntries(TURN_PHASES.flatMap(phase => {
          const entry = phases.get(phase);
          return entry ? [[phase, { ms: ms(entry.ms), n: entry.count, ...(entry.failed ? { failed: entry.failed } : {}) }]] : [];
        })),
        // Model phases entered and how many threw: an upper bound on model calls, not provider HTTP requests (SDK retries
        // are invisible here; the planner client never retries). Their token usage, except the planner's, is in ai_usage.
        modelPhases: { started: entered(MODEL_PHASES, "count"), failed: entered(MODEL_PHASES, "failed") },
        // Planner calls: started (timed), completed with a response (planning.usage.calls), and those whose usage is unknown
        // because they threw or were aborted (a provider may still bill them). Tokens are what completed responses reported.
        planner: { started: plannerStarted, completed: planner.calls, usageUnknown: Math.max(0, plannerStarted - planner.calls), repairs,
          tokens: { input: planner.input, output: planner.output, cached: planner.cached, reasoning: planner.reasoning } },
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
