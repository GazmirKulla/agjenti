/**
 * When the conversation goes to the business's staff: one server decision over every source, made from structured
 * readings (never from the wording of a message). The reading reports signals with a quote of the customer's words;
 * the server checks the quotes, the owner's setting and the conversation's state, and decides.
 *
 * - A customer who asks for a person, or wants something only the staff can do: the staff process (unchanged), but a
 *   start of a process whose only step is the handoff needs that reading (staffNeed). A question the business's
 *   information does not answer goes to the owner's missing-knowledge choice instead (barriera, 2026-12-12: “do you
 *   also install it?” started the staff process next to the order).
 * - A complaint (about an order, a product or service received, how they were treated, a refund or return) and
 *   serious unhappiness: the owner's choice (handoff, notify, off) at once, as before.
 * - Mild unhappiness (impatience, irritation with an answer): the owner is told and the agent keeps helping; the owner's
 *   choice applies when it continues in the customer's next turn. Doubt before buying, haggling or asking whether this is
 *   a bot are concerns the agent answers, never an escalation (barriera, 2026-12-12: 5 of 50 buyers were handed over).
 * - Readings the server refused several turns in a row: a person takes over.
 * A turn that hands over pauses every other process of the conversation (its progress is kept) and the reply presents
 * no question or review of them: it cannot say the team takes over and ask for the order's details in the same breath.
 */
import type { Escalation, Observation, ProcessDefinition, RuntimeNotice, Snapshot } from "./contracts";
import type { Escalation as EscalationSetting } from "@/lib/agents/behavior";

/** Refused readings in a row after which a person takes over the conversation. */
export const REFUSED_READINGS_HANDOFF = 3;
/** Customer turns in a row read as mildly unhappy after which the owner's choice applies. */
export const MILD_UNHAPPINESS_TURNS = 2;

/** A process whose entry is the handoff itself: starting it only hands the conversation over. */
export function staffOnly(definition: Pick<ProcessDefinition, "entry" | "steps">) {
  return definition.steps.find(step => step.id === definition.entry)?.kind === "handoff";
}

/**
 * Leaves out a start (or an accepted offer) of a staff-only process that the reading did not justify with a quoted
 * staff need; every other command stays. Returns the commands left out, for the trace and the capability report.
 */
export function screenStaffStarts(observation: Observation, state: Pick<Snapshot, "offers">, definitions: readonly ProcessDefinition[], quoted: (quote: string) => boolean) {
  const justified = Boolean(observation.staffNeed && quoted(observation.staffNeed.evidence));
  const target = (command: Observation["commands"][number]) => command.kind === "start" ? command.definitionId
    : command.kind === "accept_offer" && Object.hasOwn(state.offers, command.offerId) ? state.offers[command.offerId].definitionId : undefined;
  const isStaffStart = (command: Observation["commands"][number]) => {
    const id = target(command);
    const definition = id === undefined ? undefined : definitions.find(d => d.id === id);
    return Boolean(definition && staffOnly(definition));
  };
  if (justified) return { observation, dropped: 0 };
  const commands = observation.commands.filter(command => !isStaffStart(command));
  return { observation: { ...observation, commands }, dropped: observation.commands.length - commands.length };
}

export type EscalationDecision = { action: "handoff" | "notify" | "none"; cause?: "complaint" | "serious" | "repeated" | "mild"; reason?: Escalation["reason"]; evidence?: string };

/**
 * The owner's choice for an unhappy customer, in proportion: a complaint or serious unhappiness at once; mild
 * unhappiness first tells the owner, and applies the owner's choice when it lasts into the next turn. Updates the
 * count of mild turns on the state. Without the inbox there is no staff to hand to.
 */
export function decideEscalation(state: Snapshot, input: { escalation?: Escalation; quoted: (quote: string) => boolean; setting: EscalationSetting; inbox: boolean }): EscalationDecision {
  const signal = input.escalation && input.quoted(input.escalation.evidence) ? input.escalation : undefined;
  const mild = signal && signal.reason !== "complaint" && signal.severity === "mild";
  const previous = state.mildUnhappiness?.count ?? 0;
  if (mild) state.mildUnhappiness = { count: previous + 1, reason: signal.reason };
  else delete state.mildUnhappiness;
  if (!signal || input.setting === "off" || !input.inbox) return { action: "none" };
  const base = { reason: signal.reason, evidence: signal.evidence };
  if (!mild) return { action: input.setting, cause: signal.reason === "complaint" ? "complaint" : "serious", ...base };
  if (previous + 1 >= MILD_UNHAPPINESS_TURNS) return { action: input.setting, cause: "repeated", ...base };
  return { action: "notify", cause: "mild", ...base };
}

/** Whether the server refused enough readings in a row that a person should take over. */
export function refusedReadingsHandoff(state: Pick<Snapshot, "refusedReadings">) {
  return (state.refusedReadings?.count ?? 0) >= REFUSED_READINGS_HANDOFF;
}

const active = new Set(["running", "waiting_input", "waiting_approval"]);
/**
 * Hands the conversation over: every process still asking the customer something is paused with its progress kept
 * (it resumes when the customer continues after the staff), and its questions, reviews and offers leave the reply.
 * An item already waiting in the basket stays as it is. Returns the notices the reply still gets.
 */
export function pauseForHandoff(state: Snapshot, notices: RuntimeNotice[]): RuntimeNotice[] {
  const paused = new Set<string>();
  for (const instance of Object.values(state.instances)) {
    if (!active.has(instance.status)) continue;
    instance.suspendedStatus = instance.status;
    instance.status = "suspended";
    delete instance.approval;
    paused.add(instance.id);
  }
  if (state.focusId && paused.has(state.focusId)) state.focusId = null;
  delete state.mildUnhappiness;
  delete state.refusedReadings;
  return notices.filter(notice => !(notice.kind === "question" || notice.kind === "approval" || notice.kind === "offer")
    && !(notice.instanceId && paused.has(notice.instanceId) && notice.kind === "clarify"));
}
