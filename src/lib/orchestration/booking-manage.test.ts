import { describe, expect, it } from "vitest";
import { automaticGraph, automaticReadiness } from "./automatic-process";
import { compileVisualProcesses } from "./visual-definition";
import { bookingManageContext } from "./booking-manage";
import { bookingChangeToolPolicy, bookingManageFields, bookingMineToolPolicy } from "./booking-manage-definition";
import { initialSnapshot, TransitionError, type Observation, type Snapshot } from "./contracts";
import { recordPresentation, transitionActionDispatch, transitionActionResult, transitionCustomer, type Environment } from "./transition";
import { processCapabilityEvents } from "@/lib/tracking/process-events";
import type { OwnBooking } from "@/lib/calendar/own-bookings";

const business = "00000000-0000-4000-8000-000000000001";
const mine: OwnBooking = { id: "11111111-1111-4111-8111-111111111111", serviceId: "22222222-2222-4222-8222-222222222222", serviceName: "Prerje flokësh",
  date: "2026-12-04", time: "10:00", startsAt: "2026-12-04T09:00:00Z", status: "confirmed", revision: 3, changeable: true };
const foreign = "33333333-3333-4333-8333-333333333333";
const graph = automaticGraph(automaticReadiness({ modules: null, orderableProducts: false, bookingCalendar: true, bookableServices: true }))!;
const version = { id: "v1", businessId: business, graph, createdAt: "" };
const { key } = bookingManageFields("auto_booking_manage");
let ids = 0;

let manage: ReturnType<typeof bookingManageContext>;
function setup(bookings: OwnBooking[]) {
  manage = bookingManageContext([version], bookings);
  const env: Environment = { mode: "live", now: Date.parse("2026-11-21T10:00:00Z"), definitions: manage.definitions(compileVisualProcesses(version)), startableVersionIds: new Set(["v1"]),
    tools: [bookingMineToolPolicy(true), bookingChangeToolPolicy(true)], promptTtlMs: 900000, id: () => `id${++ids}`, serverFacts: manage.serverFacts };
  return { env, manage };
}
const event = (message: string) => ({ id: `e${++ids}`, businessId: business, conversationId: "c1", message, actor: "customer" as const });
function turn(state: Snapshot, env: Environment, message: string, commands: Observation["commands"]) {
  // As in the live turn: the interpretation's reading passes through the customer's own bookings first.
  const result = transitionCustomer(state, event(message), manage.withoutServerChoice({ revision: state.revision, commands, needsClarification: false }), env);
  return { ...result, state: { ...result.state, revision: result.state.revision + 1 } };
}
/** The executor's part: claim the prepared action and record the adapter's receipt. */
function effect(state: Snapshot, env: Environment, output: Record<string, string | number>) {
  const instance = Object.values(state.instances)[0];
  const running = transitionActionDispatch(state, instance.id, instance.action!.id, env);
  return transitionActionResult(running, { instanceId: instance.id, actionId: instance.action!.id, status: "succeeded", output }, env);
}
const start = (message: string, action: string, extra: { fieldId: string; value: string }[] = []) => ({ kind: "start" as const, definitionId: "auto_booking_manage", versionId: "v1",
  evidence: message, initialFacts: [{ fieldId: key("action"), value: action, evidence: message }, ...extra.map(f => ({ ...f, evidence: message }))] });

describe("the customer's own booking: status, cancellation and a move", () => {
  it("answers the status from the verified read and ends there", () => {
    const { env } = setup([mine]);
    const asked = turn(initialSnapshot(business, "c1", "live"), env, "kur e kam terminin?", [start("kur e kam terminin?", "status")]);
    const instance = Object.values(asked.state.instances)[0];
    expect(instance.action).toMatchObject({ tool: "booking.mine", status: "prepared" });
    const done = effect(asked.state, env, { bookings: "[]", count: 1 });
    const finished = Object.values(done.state.instances)[0];
    expect(finished.status).toBe("completed");
    expect(processCapabilityEvents(asked.state, done.state, done.notices, () => env.definitions.find(d => d.id === "auto_booking_manage"))).toEqual([expect.objectContaining({ capability: "customer.booking_manage", point: "answered" })]);
  });

  it("cancels only the customer's own booking, after the customer confirms what the server read", () => {
    const { env } = setup([mine]);
    const message = "dua ta anuloj rezervimin";
    let state = turn(initialSnapshot(business, "c1", "live"), env, message, [start(message, "cancel", [{ fieldId: key("bookingId"), value: mine.id }])]).state;
    state = effect(state, env, { bookings: "[]", count: 1 }).state;
    const waiting = Object.values(state.instances)[0];
    expect(waiting.status).toBe("waiting_approval");
    // The reviewed facts are the server's, from the customer's own booking.
    expect(waiting.facts[key("startsAt")].value).toBe("2026-12-04 10:00");
    expect(waiting.facts[key("bookingRevision")].value).toBe(3);
    state = recordPresentation(state, [waiting.wait!.id], env.now);
    const approved = turn(state, env, "po, anuloje", [{ kind: "approve", instanceId: waiting.id, waitId: waiting.wait!.id, evidence: "po, anuloje" }]);
    const action = Object.values(approved.state.instances)[0].action!;
    expect(action).toMatchObject({ tool: "booking.change", input: { action: "cancel", bookingId: mine.id, bookingRevision: 3 } });
    const done = effect(approved.state, env, { bookingId: mine.id, action: "cancel", status: "cancelled" });
    expect(processCapabilityEvents(approved.state, done.state, done.notices, () => env.definitions.find(d => d.id === "auto_booking_manage"))).toEqual([expect.objectContaining({ point: "cancelled" })]);
  });

  it("moves a booking to a new date and time reviewed together", () => {
    const { env } = setup([mine]);
    const message = "a mund ta kaloj te 5 dhjetori ora 11:00?";
    let state = turn(initialSnapshot(business, "c1", "live"), env, message, [start(message, "reschedule", [
      { fieldId: key("bookingId"), value: mine.id }, { fieldId: key("date"), value: "2026-12-05" }, { fieldId: key("time"), value: "11:00" }])]).state;
    state = effect(state, env, { bookings: "[]", count: 1 }).state;
    const waiting = Object.values(state.instances)[0];
    expect(waiting.status).toBe("waiting_approval");
    state = recordPresentation(state, [waiting.wait!.id], env.now);
    const approved = turn(state, env, "po", [{ kind: "approve", instanceId: waiting.id, waitId: waiting.wait!.id, evidence: "po" }]);
    expect(Object.values(approved.state.instances)[0].action).toMatchObject({ tool: "booking.change", input: { action: "reschedule", date: "2026-12-05", time: "11:00" } });
  });

  it("does not ask which booking when the customer has only one, and still has them review it", () => {
    const { env } = setup([mine]);
    const message = "dua ta anuloj, nuk vij dot";
    let state = turn(initialSnapshot(business, "c1", "live"), env, message, [start(message, "cancel")]).state;
    state = effect(state, env, { bookings: "[]", count: 1 }).state;
    const waiting = Object.values(state.instances)[0];
    expect(waiting.status).toBe("waiting_approval");
    expect(waiting.facts[key("bookingId")]).toMatchObject({ value: mine.id, evidence: `server:${key("bookingId")}` });
    expect(waiting.facts[key("serviceName")].value).toBe("Prerje flokësh");
  });

  it("asks which booking when the customer has more than one", () => {
    const other: OwnBooking = { ...mine, id: "44444444-4444-4444-8444-444444444444", date: "2026-12-06" };
    const { env } = setup([mine, other]);
    const message = "dua ta anuloj";
    let state = turn(initialSnapshot(business, "c1", "live"), env, message, [start(message, "cancel")]).state;
    const asked = effect(state, env, { bookings: "[]", count: 2 });
    state = asked.state;
    expect(Object.values(state.instances)[0]).toMatchObject({ status: "waiting_input", stepId: key("collect_booking") });
    expect(asked.notices).toContainEqual(expect.objectContaining({ kind: "question", field: expect.objectContaining({ id: key("bookingId") }) }));
  });

  it("takes a corrected time and the date after the bookings were read, even once the question has expired", () => {
    const { env } = setup([mine]);
    const asked = "ma shty për 11.30";
    let state = turn(initialSnapshot(business, "c1", "live"), env, asked, [start(asked, "reschedule", [{ fieldId: key("time"), value: "11:30" }])]).state;
    state = effect(state, env, { bookings: "[]", count: 1 }).state;
    const waiting = Object.values(state.instances)[0];
    expect(waiting).toMatchObject({ status: "waiting_input", stepId: key("collect_date") });
    state = recordPresentation(state, [waiting.wait!.id], env.now);
    // The customer comes back after the question expired and changes the time while giving the date.
    const later = { ...env, now: env.now + 17 * 60000 };
    const message = "Ora 12.00, data 4 dhjetor";
    const corrected = turn(state, later, message, [{ kind: "facts", instanceId: waiting.id, values: [
      { fieldId: key("date"), value: "2026-12-04", evidence: message }, { fieldId: key("time"), value: "12:00", evidence: message }] }]);
    // The read of the customer's own bookings runs again (it changed nothing), then the move is reviewed.
    expect(Object.values(corrected.state.instances)[0].action).toMatchObject({ tool: "booking.mine", status: "prepared" });
    const reviewed = Object.values(effect(corrected.state, later, { bookings: "[]", count: 1 }).state.instances)[0];
    expect(reviewed.status).toBe("waiting_approval");
    expect(reviewed.facts[key("date")].value).toBe("2026-12-04");
    expect(reviewed.facts[key("time")].value).toBe("12:00");
  });

  it("still refuses to change the facts of a booking change that was already carried out", () => {
    const { env } = setup([mine]);
    const message = "dua ta anuloj";
    let state = turn(initialSnapshot(business, "c1", "live"), env, message, [start(message, "cancel")]).state;
    state = effect(state, env, { bookings: "[]", count: 1 }).state;
    const waiting = Object.values(state.instances)[0];
    state = recordPresentation(state, [waiting.wait!.id], env.now);
    state = turn(state, env, "po", [{ kind: "approve", instanceId: waiting.id, waitId: waiting.wait!.id, evidence: "po" }]).state;
    expect(Object.values(state.instances)[0].action).toMatchObject({ tool: "booking.change" });
    expect(() => turn(state, env, "jo, zhvendose", [{ kind: "facts", instanceId: waiting.id, values: [{ fieldId: key("action"), value: "reschedule", evidence: "jo, zhvendose" }] }]))
      .toThrow(TransitionError);
  });

  it("never accepts a booking that is not this customer's", () => {
    const other: OwnBooking = { ...mine, id: "44444444-4444-4444-8444-444444444444", date: "2026-12-06" };
    const { env } = setup([mine, other]);
    const message = "anuloje";
    expect(() => turn(initialSnapshot(business, "c1", "live"), env, message, [start(message, "cancel", [{ fieldId: key("bookingId"), value: foreign }])]))
      .toThrow(TransitionError);
  });

  it("says there is nothing to change when the customer has no upcoming booking", () => {
    const { env } = setup([]);
    const message = "dua ta anuloj";
    const asked = turn(initialSnapshot(business, "c1", "live"), env, message, [start(message, "cancel")]);
    const done = effect(asked.state, env, { bookings: "[]", count: 0 });
    const instance = Object.values(done.state.instances)[0];
    expect(instance.status).toBe("completed");
    expect(instance.stepId).toBe(key("none"));
    expect(processCapabilityEvents(asked.state, done.state, done.notices, () => env.definitions.find(d => d.id === "auto_booking_manage"))).toEqual([expect.objectContaining({ point: "no_booking" })]);
  });
});

describe("unfinished requests about a booking that can no longer change", () => {
  const past: OwnBooking = { ...mine, id: "44444444-4444-4444-8444-444444444444", date: "2026-11-01", changeable: false };
  function waitingMove(bookings: OwnBooking[]) {
    const { env } = setup(bookings);
    const message = "Ma shty në 11:30";
    let state = turn(initialSnapshot(business, "c1", "live"), env, message, [start(message, "reschedule", [{ fieldId: key("time"), value: "11:30" }])]).state;
    state = effect(state, env, { bookings: "[]", count: 1 }).state;
    const id = Object.keys(state.instances)[0];
    expect(state.instances[id].facts[key("bookingId")]?.value).toBe(mine.id);
    return { state, id };
  }
  it("ends a suspended move of a booking that has passed, so a new request starts fresh", () => {
    const { state, id } = waitingMove([mine]);
    state.instances[id] = { ...state.instances[id], status: "suspended", suspendedStatus: "waiting_input" };
    setup([past, { ...mine, id: "55555555-5555-4555-8555-555555555555" }]);
    expect(manage.retireStale(state)).toEqual([id]);
    expect(state.instances[id]).toMatchObject({ status: "cancelled", lastError: "booking_no_longer_changeable" });
    expect(state.focusId === null || state.focusId !== id).toBe(true);
  });
  it("keeps the request while its booking can still change, and when the bookings could not be read", () => {
    const { state, id } = waitingMove([mine]);
    setup([mine]);
    expect(manage.retireStale(state)).toEqual([]);
    manage = bookingManageContext([version], null);
    expect(manage.retireStale(state)).toEqual([]);
    expect(state.instances[id].status).not.toBe("cancelled");
  });
});
