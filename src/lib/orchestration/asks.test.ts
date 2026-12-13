import { describe, expect, it } from "vitest";
import { initialSnapshot, type AskReading, type Snapshot } from "./contracts";
import { applyAskReadings, applyDispositions, expireAsks, holdConditionalApprovals, OPEN_ASKS_LIMIT, openInfoQuestions } from "./asks";

// Messages and questions are test data only, in several languages; nothing here reads their meaning.
const message = "Confermo l'ordine, ma solo se posso pagare alla consegna. E la garanzia?";
const quoted = (quote: string) => message.includes(quote);
const reading = (over: Partial<AskReading>): AskReading => ({ kind: "info", question: "Garancia?", evidence: "E la garanzia?", waitId: null, sameAs: null, supersedes: null, ...over });
const withWait = (): Snapshot => ({ ...initialSnapshot("b", "c", "test"), instances: { i1: { id: "i1", definitionId: "order", versionId: "v", stepId: "review", status: "waiting_approval", facts: {},
  wait: { id: "w1", instanceId: "i1", kind: "approval", expiresAt: 10_000, presentedAt: 0 } } as never } });
const apply = (state: Snapshot, readings: AskReading[], now = 1, turnId = "t1") => applyAskReadings(state, readings, { now, turnId, quoted, waitIds: new Set(["w1"]) });

describe("asks lifecycle", () => {
  it("creates asks with server ids, refuses an unquoted one and keeps a reference only to a wait it may refer to", () => {
    const state = withWait();
    const { events } = apply(state, [reading({}), reading({ kind: "condition", question: "Pagesë në dorëzim", evidence: "solo se posso pagare alla consegna", waitId: "w1" }),
      reading({ evidence: "words the customer never wrote" }), reading({ kind: "condition", question: "x", evidence: "Confermo", waitId: "w-unknown" })]);
    expect(events).toEqual(["created", "created", "refused_evidence", "created"]);
    expect(state.asks!.map(a => [a.id, a.kind, a.waitId ?? null])).toEqual([["ask_t1_1", "info", null], ["ask_t1_2", "condition", "w1"], ["ask_t1_3", "condition", null]]);
  });

  it("holds an approval while a condition on that wait is open, and only that approval", () => {
    const state = withWait();
    apply(state, [reading({ kind: "condition", question: "Pagesë në dorëzim", evidence: "solo se posso pagare alla consegna", waitId: "w1" })]);
    const approve = { kind: "approve" as const, instanceId: "i1", waitId: "w1", evidence: "Confermo" };
    const facts = { kind: "facts" as const, instanceId: "i1", values: [{ fieldId: "f", value: "v", evidence: "v" }] };
    expect(holdConditionalApprovals([approve, facts], state)).toEqual({ commands: [facts], held: [{ instanceId: "i1", waitId: "w1", conditions: [] }] });
    // Without a condition the reading found, nothing is held: the safety then rests on the other protections (05 §3.1b).
    expect(holdConditionalApprovals([approve], withWait()).held).toEqual([]);
  });

  it("holds an approval that states a quoted condition itself, and not one whose condition is not the customer's words", () => {
    const approve = (conditions: string[]) => ({ kind: "approve" as const, instanceId: "i1", waitId: "w1", evidence: "Confermo", conditions });
    expect(holdConditionalApprovals([approve(["solo se posso pagare alla consegna"])], withWait(), quoted).held)
      .toEqual([{ instanceId: "i1", waitId: "w1", conditions: ["solo se posso pagare alla consegna"] }]);
    expect(holdConditionalApprovals([approve([])], withWait(), quoted).held).toEqual([]);
    expect(holdConditionalApprovals([approve(["only with card payment"])], withWait(), quoted).held).toEqual([]);
  });

  it("does not hold a question asked next to a clear agreement", () => {
    const state = withWait();
    apply(state, [reading({ waitId: "w1" })]);
    expect(holdConditionalApprovals([{ kind: "approve", instanceId: "i1", waitId: "w1", evidence: "Confermo" }], state).held).toEqual([]);
  });

  it("deduplicates, supersedes and withdraws only through ids of open asks", () => {
    const state = withWait();
    apply(state, [reading({})]);
    expect(apply(state, [reading({ sameAs: "ask_t1_1" })], 2, "t2").events).toEqual(["duplicate"]);
    expect(apply(state, [reading({ sameAs: "ask_unknown" })], 2, "t3").events).toEqual(["created"]);
    expect(apply(state, [reading({ question: "Garancia 2 vjet?", supersedes: "ask_t1_1" })], 3, "t4").events).toEqual(["superseded", "created"]);
    expect(state.asks!.find(a => a.id === "ask_t1_1")).toMatchObject({ status: "superseded", supersededBy: "ask_t4_1" });
    expect(state.asks!.find(a => a.id === "ask_t1_1")).not.toHaveProperty("question");
    expect(apply(state, [reading({ kind: "withdrawn", sameAs: "ask_t4_1" })], 4, "t5").events).toEqual(["withdrawn"]);
  });

  it("expires asks whose wait ended and asks older than the request window", () => {
    const state = withWait();
    apply(state, [reading({ kind: "condition", question: "c", evidence: "solo se posso pagare alla consegna", waitId: "w1" }), reading({})]);
    expect(expireAsks(state, 5_000)).toEqual([]);
    expect(expireAsks(state, 20_000)).toEqual(["expired"]);
    expect(expireAsks(state, 24 * 60 * 60 * 1000 + 2)).toEqual(["expired"]);
  });

  it("closes asks from the reply's dispositions and counts the ones it left uncovered", () => {
    const state = withWait();
    apply(state, [reading({}), reading({ question: "Ngjyra?", evidence: "Confermo l'ordine" })]);
    const result = applyDispositions(state, [{ askId: "ask_t1_1", kind: "answered" }, { askId: "ask_other", kind: "answered" }], ["ask_t1_1", "ask_t1_2"], 2);
    // An open ask of an earlier turn is closed too; it is not counted as this message's.
    apply(state, [reading({ question: "Later", evidence: "Confermo" })], 3, "t9");
    expect(applyDispositions(state, [{ askId: "ask_t1_2", kind: "answered" }], ["ask_t9_1"], 4)).toEqual({ events: ["answered"], uncovered: 1 });
    expect(result).toEqual({ events: ["answered"], uncovered: 1 });
    expect(applyDispositions(state, [{ askId: "ask_t9_1", kind: "unknown" }], ["ask_t9_1"], 5).events).toEqual(["waiting_owner"]);
  });

  it("keeps the number of asks bounded", () => {
    const state = withWait();
    for (let turn = 0; turn < 40; turn++) apply(state, [reading({})], turn, `t${turn}`);
    expect(state.asks!.filter(a => a.status === "open").length).toBe(OPEN_ASKS_LIMIT);
    expect(state.asks!.length).toBeLessThanOrEqual(OPEN_ASKS_LIMIT + 20);
  });

  it("adds only the latest open information questions to the knowledge focus", () => {
    const state = withWait();
    for (const turn of ["1", "2", "3", "4"]) apply(state, [reading({ question: `Q${turn}` })], Number(turn), `t${turn}`);
    apply(state, [reading({ kind: "condition", question: "C", evidence: "Confermo", waitId: "w1" })], 5, "t5");
    applyDispositions(state, [{ askId: "ask_t4_1", kind: "answered" }], ["ask_t4_1"], 6);
    expect(openInfoQuestions(state)).toEqual(["Q1", "Q2", "Q3"]);
  });
});

describe("stock questions", () => {
  it("keep the product and quantity only on an information ask", () => {
    const state = withWait();
    apply(state, [reading({ stock: { productId: "p1", quantity: 3 } }), reading({ kind: "condition", question: "c", evidence: "Confermo", stock: { productId: "p1", quantity: 3 } })]);
    expect(state.asks!.map(ask => ask.stock ?? null)).toEqual([{ productId: "p1", quantity: 3 }, null]);
  });
});
