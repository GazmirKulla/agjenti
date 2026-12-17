import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ title: vi.fn(), events: vi.fn(), stored: { title: "Bisedë", title_generated: false }, titleError: null as null | { message: string },
  readError: false, calls: [] as { op: string; payload: { title?: string } }[], failed: {} as Record<string, number>, eventsError: false, eventsThrow: false }));
vi.mock("@/lib/conversations/semantic-title", () => ({ semanticConversationTitle: m.title }));
vi.mock("@/lib/business-assistant/service", () => ({ openTicket: vi.fn(), loadSelectedContext: vi.fn() }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: m.events }));
/** The title operation as the migration defines it: only while no title is set, no revision bump. */
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({
  from: (table: string) => {
    if (table === "capability_events") {
      if (m.eventsThrow) throw new TypeError("network");
      const filters: Record<string, unknown> = {};
      const e = { select: () => e, eq: (k: string, v: unknown) => { filters[k] = v; return e; },
        limit: async (n: number) => m.eventsError ? { data: null, error: { message: "x" } }
          : { data: Array.from({ length: Math.min(n, filters.point === "failed" ? m.failed[filters.ref as string] ?? 0 : 0) }, (_, i) => ({ id: i })), error: null } };
      return e;
    }
    const q = { select: () => q, eq: () => q, maybeSingle: async () => m.readError ? { data: null, error: { message: "x" } } : { data: { title_generated: m.stored.title_generated }, error: null } }; return q; },
  rpc: async (_: string, args: { p_operation: string; p_payload: { title?: string } }) => {
    m.calls.push({ op: args.p_operation, payload: args.p_payload });
    if (m.titleError) return { data: null, error: m.titleError };
    if (!m.stored.title_generated) m.stored = { title: args.p_payload.title!, title_generated: true };
    return { data: { ...m.stored, revision: 7 }, error: null };
  } }) }));
import { titleAfterReply, titleOperationAvailable } from "./persistence";

const access = { businessId: "b", userId: "u" } as never;
const point = () => m.events.mock.calls.flatMap(([events]) => events as { capability: string; point: string; reason?: string }[]).filter(e => e.capability === "assistant.conversation_title");

beforeEach(() => { vi.clearAllMocks(); m.failed = {}; m.eventsError = false; m.eventsThrow = false; m.calls = []; m.titleError = null; m.readError = false; m.stored = { title: "Bisedë", title_generated: false }; });

describe("title after the reply: duplicate writes", () => {
  it("a title the owner set meanwhile is kept: recorded as deferred, never overwritten", async () => {
    m.title.mockImplementation(async () => { m.stored = { title: "Emri im", title_generated: true }; return "Dërgesat"; }); // renamed during generation
    await titleAfterReply(access, "c3", "r1", [], Promise.resolve());
    expect(m.stored.title).toBe("Emri im");
    expect(point()).toEqual([expect.objectContaining({ point: "deferred", reason: "storage:existing_title_preserved" })]);
  });

  it("a failed title write is recorded as failed and never affects the reply", async () => {
    m.titleError = { message: "migo_busy" };
    m.title.mockResolvedValue("Dërgesat");
    await expect(titleAfterReply(access, "c4", "r1", [], Promise.resolve())).resolves.toBeUndefined();
    expect(point()).toEqual([expect.objectContaining({ point: "failed", reason: "storage:failed" })]);
    expect(titleOperationAvailable()).toBe(true);
  });
});

describe("title after the reply: duplicate paid generations", () => {
  it("one generation per conversation at a time: a quick second turn does not ask for another title", async () => {
    let release!: (t: string) => void;
    m.title.mockReturnValueOnce(new Promise<string>(r => { release = r; }));
    const first = titleAfterReply(access, "c1", "r1", [], Promise.resolve());
    expect(titleAfterReply(access, "c1", "r2", [], Promise.resolve())).toBeNull();
    await vi.waitFor(() => expect(m.title).toHaveBeenCalledTimes(1));
    release("Dërgesat");
    await first;
    expect(m.title).toHaveBeenCalledTimes(1);
    expect(m.calls).toEqual([{ op: "title", payload: { title: "Dërgesat" } }]);
    expect(point()).toEqual([expect.objectContaining({ point: "stored" })]);
  });

  it("a later turn after the title is stored makes no model call", async () => {
    m.title.mockResolvedValue("Dërgesat");
    await titleAfterReply(access, "c6", "r1", [], Promise.resolve());
    await titleAfterReply(access, "c6", "r2", [], Promise.resolve());
    expect(m.title).toHaveBeenCalledTimes(1);
  });

  it("no reply stored: no model call and no write (the next turn tries again)", async () => {
    await titleAfterReply(access, "c2", "r1", [], Promise.reject(new Error("finish failed")));
    expect(m.title).not.toHaveBeenCalled();
    expect(m.calls).toEqual([]);
  });

  it("the title state cannot be read: no model call (left to the next turn)", async () => {
    m.readError = true;
    await titleAfterReply(access, "c7", "r1", [], Promise.resolve());
    expect(m.title).not.toHaveBeenCalled();
  });

  it("no title from the model: nothing written", async () => {
    m.title.mockResolvedValue(null);
    await titleAfterReply(access, "c5", "r1", [], Promise.resolve());
    expect(m.calls).toEqual([]);
  });

  it("the database has no title operation yet: recorded, and later turns put the title in finish instead", async () => {
    m.titleError = { message: "migo_invalid" };
    m.title.mockResolvedValue("Dërgesat");
    await titleAfterReply(access, "c8", "r1", [], Promise.resolve());
    expect(point()).toEqual([expect.objectContaining({ point: "failed", reason: "storage:no_title_operation" })]);
    expect(titleOperationAvailable()).toBe(false);
  });
});

describe("title after the reply: repeated paid failures", () => {
  it("passes the conversation to the generator so every outcome is correlated with it", async () => {
    m.title.mockResolvedValue("Dërgesat");
    await titleAfterReply(access, "c7", "r1", [], Promise.resolve());
    expect(m.title).toHaveBeenCalledWith("b", [], "c7");
  });

  it("after two recorded failures a later turn makes no paid call, records why, and keeps the default title", async () => {
    m.failed.c8 = 2;
    await titleAfterReply(access, "c8", "r3", [], Promise.resolve());
    expect(m.title).not.toHaveBeenCalled();
    expect(m.calls).toEqual([]);
    expect(point()).toEqual([expect.objectContaining({ point: "deferred", reason: "generation:attempts_exhausted" })]);
  });

  it("one recorded failure still allows the second attempt", async () => {
    m.failed.c9 = 1;
    m.title.mockResolvedValue("Dërgesat");
    await titleAfterReply(access, "c9", "r2", [], Promise.resolve());
    expect(m.title).toHaveBeenCalledTimes(1);
  });

  it("a failure count read that throws is not a count either", async () => {
    m.failed.c11 = 5; m.eventsThrow = true;
    m.title.mockResolvedValue("Dërgesat");
    await titleAfterReply(access, "c11", "r2", [], Promise.resolve());
    expect(m.title).toHaveBeenCalledTimes(1);
  });

  it("an unreadable failure count is not a count: the turn tries as before", async () => {
    m.eventsError = true; m.failed.c10 = 5;
    m.title.mockResolvedValue("Dërgesat");
    await titleAfterReply(access, "c10", "r2", [], Promise.resolve());
    expect(m.title).toHaveBeenCalledTimes(1);
  });
});
