/**
 * When the conversation goes to the business's staff: one server decision over every source, made from structured
 * readings (never from the wording of a message). The reading reports signals with a quote of the customer's words;
 * the server checks the quotes, the owner's setting and the conversation's state, and decides.
 *
 * - A customer who asks for a person, or wants something only the staff can do: the staff process (unchanged), but a
 *   start of a process whose only step is the handoff needs that reading (staffNeed). A question the business's
 *   information does not answer goes to the owner's missing-knowledge choice instead (barriera, 2026-12-12: “do you
 *   also install it?” started the staff process next to the order).
 * - A complaint (about an order, a product or service received, how they were treated, a refund or return), the
 *   agent not helping, and serious unhappiness: the owner's choice (handoff, notify, off), at once, as the setting says.
 * - Mild unhappiness (impatience, irritation with an answer) is the agent's to answer: no handoff and no notice to the
 *   owner. Whether it is mild, serious or the agent not helping is read in context, from the recent conversation and
 *   the server's record of the conversation's progress (readings refused in a row, questions waiting for the owner),
 *   never by counting messages here. Doubt before buying, haggling or asking whether this is a bot are concerns the
 *   agent answers (barriera, 2026-12-12: 5 of 50 buyers were handed over; a two-message threshold that followed was
 *   arbitrary and told owners of every first impatience).
 * - Readings the server refused several turns in a row: a person takes over.
 * A turn that hands over pauses every other process of the conversation (its progress is kept) and the reply presents
 * no question or review of them: it cannot say the team takes over and ask for the order's details in the same breath.
 */
import type { Escalation, Observation, ProcessDefinition, RuntimeNotice, Snapshot } from "./contracts";
import type { Escalation as EscalationSetting } from "@/lib/agents/behavior";

/** Refused readings in a row after which a person takes over the conversation. */
export const REFUSED_READINGS_HANDOFF = 3;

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

export type EscalationDecision = { action: "handoff" | "notify" | "none"; cause?: "complaint" | "not_helped" | "serious" | "agent_answers"; reason?: Escalation["reason"]; evidence?: string };

/**
 * The owner's choice for a customer who needs a person: a complaint, the agent not helping or serious unhappiness get
 * it at once; mild unhappiness is left to the agent's reply (cause agent_answers, no action). Only with the customer's
 * own words; without the inbox there is no staff to hand to.
 */
export function decideEscalation(input: { escalation?: Escalation; quoted: (quote: string) => boolean; setting: EscalationSetting; inbox: boolean }): EscalationDecision {
  const signal = input.escalation && input.quoted(input.escalation.evidence) ? input.escalation : undefined;
  if (!signal || input.setting === "off" || !input.inbox) return { action: "none" };
  const base = { reason: signal.reason, evidence: signal.evidence };
  if (signal.reason === "dissatisfied" && signal.severity === "mild") return { action: "none", cause: "agent_answers", ...base };
  return { action: input.setting, cause: signal.reason === "dissatisfied" ? "serious" : signal.reason, ...base };
}

/**
 * The server's record of how the conversation is going, for the reading to judge the customer's unhappiness in context:
 * the readings it refused in a row and the questions of this customer that wait for the owner (those are the
 * missing-knowledge policy's, already with the owner). Evidence, never a threshold.
 */
export function conversationProgress(state: Pick<Snapshot, "refusedReadings">, waitingForOwner: readonly string[]) {
  return { refusedReadingsInARow: state.refusedReadings?.count ?? 0, ...(state.refusedReadings ? { lastRefusal: state.refusedReadings.reason } : {}),
    questionsWaitingForOwner: waitingForOwner.slice(0, 5) };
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
  delete state.refusedReadings;
  return notices.filter(notice => !(notice.kind === "question" || notice.kind === "approval" || notice.kind === "offer")
    && !(notice.instanceId && paused.has(notice.instanceId) && notice.kind === "clarify"));
}
