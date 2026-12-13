import type { AskReading, CustomerCommand, Snapshot, StoredAsk } from "./contracts";

/**
 * The customer's open requests in a conversation (Agent Core audit 05 §3.1a): what they asked or made a condition of,
 * read by the reading (semantic) and kept by the server (deterministic). The server gives every ask its id, checks the
 * quote and the references against the current state, closes asks only on structured results (the reply's disposition,
 * a superseding or withdrawing reading, the wait it refers to ending, age) and bounds how many are kept.
 */
export const OPEN_ASKS_LIMIT = 12;
export const CLOSED_ASKS_LIMIT = 20;
export const ASK_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export type AskEvent = "created" | "refused_evidence" | "duplicate" | "superseded" | "withdrawn" | "expired" | "evicted" | "answered" | "waiting_owner";
export type Disposition = { askId: string; kind: "answered" | "derived" | "unknown" | "waiting_owner" };

const isOpen = (ask: StoredAsk) => ask.status === "open" || ask.status === "waiting_owner";
const closeAsk = (ask: StoredAsk, status: StoredAsk["status"], now: number) => {
  ask.status = status; ask.closedAt = now; delete ask.question;
};

/** Expiry: an ask whose wait ended (or whose process closed), and any ask older than the request window. */
export function expireAsks(state: Snapshot, now: number): AskEvent[] {
  const events: AskEvent[] = [];
  for (const ask of state.asks ?? []) {
    if (!isOpen(ask)) continue;
    const waitGone = ask.waitId !== undefined && !Object.values(state.instances).some(i => i.wait?.id === ask.waitId && (i.wait?.expiresAt ?? 0) > now);
    if (waitGone || now - ask.createdAt > ASK_MAX_AGE_MS) { closeAsk(ask, "expired", now); events.push("expired"); }
  }
  return events;
}

/** The asks of one reading, applied: new ones get a server id; sameAs, supersedes and withdraws must name an open ask. */
export function applyAskReadings(state: Snapshot, readings: readonly AskReading[], input: { now: number; turnId: string; quoted: (quote: string) => boolean;
  /** The ids of waits the reading may refer to (presented and not expired). */
  waitIds: ReadonlySet<string> }): { events: AskEvent[]; created: StoredAsk[] } {
  const asks = state.asks ??= [];
  const events: AskEvent[] = [];
  const created: StoredAsk[] = [];
  const open = (id: string | null | undefined) => id ? asks.find(ask => ask.id === id && isOpen(ask)) : undefined;
  for (const reading of readings) {
    if (!reading.evidence.trim() || !input.quoted(reading.evidence)) { events.push("refused_evidence"); continue; }
    if (reading.kind === "withdrawn") {
      const target = open(reading.sameAs);
      if (target) { closeAsk(target, "withdrawn", input.now); events.push("withdrawn"); }
      continue;
    }
    if (open(reading.sameAs)) { events.push("duplicate"); continue; }
    const previous = open(reading.supersedes);
    const ask: StoredAsk = { id: `ask_${input.turnId}_${created.length + 1}`, kind: reading.kind, status: "open", createdAt: input.now,
      question: reading.question.trim().slice(0, 300),
      ...(reading.waitId && input.waitIds.has(reading.waitId) ? { waitId: reading.waitId } : {}),
      ...(reading.kind === "info" && reading.stock ? { stock: reading.stock } : {}) };
    if (previous) { closeAsk(previous, "superseded", input.now); previous.supersededBy = ask.id; events.push("superseded"); }
    asks.push(ask); created.push(ask); events.push("created");
  }
  // Bounded growth: the oldest open asks without a wait go first; closed ones keep only their id and outcome.
  while (asks.filter(isOpen).length > OPEN_ASKS_LIMIT) {
    const oldest = asks.find(ask => isOpen(ask) && !ask.waitId) ?? asks.find(isOpen)!;
    closeAsk(oldest, "expired", input.now); events.push("evicted");
  }
  const closed = asks.filter(ask => !isOpen(ask));
  if (closed.length > CLOSED_ASKS_LIMIT) state.asks = asks.filter(ask => isOpen(ask) || closed.indexOf(ask) >= closed.length - CLOSED_ASKS_LIMIT);
  return { events, created };
}

/** The reply's dispositions applied to the open asks (respond.ts keeps only those it gave the reply, of any turn);
 * returns how many asks of this message (thisTurn) it left without one. */
export function applyDispositions(state: Snapshot, dispositions: readonly Disposition[], thisTurn: readonly string[], now: number): { events: AskEvent[]; uncovered: number } {
  const events: AskEvent[] = [];
  for (const { askId, kind } of dispositions) {
    const ask = (state.asks ?? []).find(a => a.id === askId && isOpen(a));
    if (!ask) continue;
    if (kind === "answered" || kind === "derived") { closeAsk(ask, "answered", now); events.push("answered"); }
    else if (ask.status !== "waiting_owner") { ask.status = "waiting_owner"; events.push("waiting_owner"); }
  }
  const covered = new Set(dispositions.map(d => d.askId));
  return { events, uncovered: thisTurn.filter(id => !covered.has(id)).length };
}

/**
 * An approval is held while a condition the customer set on that same wait is open: the action does not run, and
 * the reply asks about the condition. This holds only conditions the reading found; a condition it missed is not
 * caught here (05 §3.1b), so the other protections (the wait's review, reversible effects, staff after an effect) stay.
 */
export function holdConditionalApprovals(commands: readonly CustomerCommand[], state: Snapshot, quoted: (quote: string) => boolean = () => false): { commands: CustomerCommand[]; held: { instanceId: string; waitId: string; conditions: string[] }[] } {
  const conditioned = new Set((state.asks ?? []).filter(ask => ask.kind === "condition" && isOpen(ask) && ask.waitId).map(ask => ask.waitId!));
  const held: { instanceId: string; waitId: string; conditions: string[] }[] = [];
  const kept = commands.filter(command => {
    if (command.kind !== "approve") return true;
    // The approval's own statement of conditions counts with the customer's words, as any reading.
    const conditions = (command.conditions ?? []).filter(condition => condition.trim() && quoted(condition));
    if (!conditions.length && !conditioned.has(command.waitId)) return true;
    held.push({ instanceId: command.instanceId, waitId: command.waitId, conditions });
    return false;
  });
  return { commands: kept, held };
}

/** The open asks as the reading and the reply see them (no closed ones, no internal fields). */
export const openAsksForModel = (state: Snapshot) => (state.asks ?? []).filter(isOpen)
  .map(ask => ({ id: ask.id, kind: ask.kind, question: ask.question ?? "", status: ask.status, ...(ask.waitId ? { waitId: ask.waitId } : {}) }));

/** The latest open information questions of this customer, at most three: added to the focus that chooses the
 * business's knowledge, so a follow-up that only refers to an earlier question still finds its topic. */
export const openInfoQuestions = (state: Pick<Snapshot, "asks">) => (state.asks ?? [])
  .filter(ask => ask.kind === "info" && isOpen(ask) && ask.question).slice(-3).map(ask => ask.question!);
