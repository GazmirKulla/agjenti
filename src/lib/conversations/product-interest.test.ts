import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ events: [] as unknown[] }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: vi.fn(async (e: unknown[]) => { m.events.push(...e); }) }));
import { productInterestEvents, recordProductInterest, recordTurnInterest } from "./product-interest";
import type { ConversationStatePayload } from "@/lib/workflows/engine";

const P1 = "11111111-1111-4111-8111-111111111111", P2 = "22222222-2222-4222-8222-222222222222", P3 = "33333333-3333-4333-8333-333333333333";
const state = (instances: Record<string, string | undefined>) => ({ runtime: { instances: Object.fromEntries(Object.entries(instances)
  .map(([id, product]) => [id, { id, ...(product ? { productWorkflow: { productId: product, workflowId: null, versionId: null } } : {}) }])) } }) as unknown as ConversationStatePayload;
beforeEach(() => { m.events = []; });

it("keeps the three classes apart: shown by the agent, pointed at by the customer, begun as an order", () => {
  const events = productInterestEvents({ presented: [{ id: P1 }, { id: P2 }], referenced: [P1], previous: state({}), next: state({ i1: P3 }), interest: true });
  expect(events).toEqual([
    { product_id: P1, kind: "presented", with_interest: false },
    { product_id: P2, kind: "presented", with_interest: false },
    { product_id: P1, kind: "referenced", with_interest: true },
    { product_id: P3, kind: "requested", with_interest: true },
  ]);
});

it("a presentation is never interest, and an order already under way is not begun again", () => {
  expect(productInterestEvents({ presented: [{ id: P1 }], referenced: [], previous: null, next: null, interest: true }))
    .toEqual([{ product_id: P1, kind: "presented", with_interest: false }]);
  expect(productInterestEvents({ presented: [], referenced: [], previous: state({ i1: P1 }), next: state({ i1: P1 }), interest: false })).toEqual([]);
  // The same instance changing product is a new request; an instance without a product is none.
  expect(productInterestEvents({ presented: [], referenced: [], previous: state({ i1: P1 }), next: state({ i1: P2, i2: undefined }), interest: false }))
    .toEqual([{ product_id: P2, kind: "requested", with_interest: false }]);
});

it("takes only ids, once each, and never a name or a malformed id", () => {
  const events = productInterestEvents({ presented: [{ id: P1 }, { id: P1 }, { id: "Puzzle" }], referenced: ["not-an-id", P1.toUpperCase()], previous: null, next: null, interest: false });
  expect(events).toEqual([{ product_id: P1, kind: "presented", with_interest: false }, { product_id: P1, kind: "referenced", with_interest: false }]);
});

it("records once per turn with its evidence key and tracks the outcome by codes only", async () => {
  const rpc = vi.fn(async () => ({ data: 2, error: null }));
  await recordProductInterest({ rpc } as never, { businessId: "b", conversationId: "c", messageId: P3, jobId: 7, at: "2026-12-12T10:00:00Z",
    events: [{ product_id: P1, kind: "presented", with_interest: false }, { product_id: P1, kind: "requested", with_interest: true }] });
  expect(rpc).toHaveBeenCalledWith("record_product_interest", expect.objectContaining({ p_business: "b", p_conversation: "c", p_evidence: `message:${P3}` }));
  expect(m.events).toEqual([expect.objectContaining({ capability: "customer.product_interest", point: "recorded", reason: "presented+requested" })]);
  // Without a stored message the job is the evidence; a database refusal is a tracked failure, never a thrown error.
  const refused = vi.fn(async () => ({ data: null, error: { code: "P0001", message: "invalid_product_interest" } }));
  await recordProductInterest({ rpc: refused } as never, { businessId: "b", conversationId: "c", messageId: null, jobId: 9, at: "2026-12-12T10:00:00Z",
    events: [{ product_id: P1, kind: "presented", with_interest: false }] });
  expect(refused).toHaveBeenCalledWith("record_product_interest", expect.objectContaining({ p_evidence: "job:9" }));
  expect(m.events.at(-1)).toMatchObject({ point: "failed", reason: "store_failed" });
  // Nothing to record: no call.
  const none = vi.fn();
  await recordProductInterest({ rpc: none } as never, { businessId: "b", conversationId: "c", messageId: null, jobId: 1, at: "x", events: [] });
  expect(none).not.toHaveBeenCalled();
});

it("after the commit it never throws, never retries and never waits past its bound", async () => {
  const tracked: string[] = [];
  const track = async (reason: string) => { tracked.push(reason); };
  const event = [{ product_id: P3, kind: "presented" as const, with_interest: false }];
  // Building the events fails: tracked, nothing recorded, no throw.
  const record = vi.fn(async () => undefined);
  await expect(recordTurnInterest(() => { throw new Error("bad state"); }, record, track)).resolves.toBeUndefined();
  expect(record).not.toHaveBeenCalled();
  // The write rejects: no throw, called once (no retry here).
  const failing = vi.fn(async () => { throw new Error("db down"); });
  await expect(recordTurnInterest(() => event, failing, track)).resolves.toBeUndefined();
  expect(failing).toHaveBeenCalledTimes(1);
  // The write hangs: the turn goes on after the bound.
  const started = Date.now();
  await recordTurnInterest(() => event, () => new Promise<void>(() => undefined), track, 30);
  expect(Date.now() - started).toBeLessThan(1000);
  // Tracking itself failing changes nothing.
  await expect(recordTurnInterest(() => { throw new Error("x"); }, record, async () => { throw new Error("tracking down"); })).resolves.toBeUndefined();
  expect(tracked).toEqual(["build_failed", "timeout"]);
  // No events: no write at all.
  await recordTurnInterest(() => [], record, track);
  expect(record).not.toHaveBeenCalled();
});
