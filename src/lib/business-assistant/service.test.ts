const actionAccess = vi.hoisted(()=>vi.fn());
vi.mock("@/lib/actions/access",()=>({requireActionAccess:actionAccess}));
import { beforeEach, expect, it, vi } from "vitest";
vi.mock("@/lib/actions/operations/access", () => ({ operationActor: async () => ({ userId: "user", business: { id: "business", name: "Test business", catalog_source: "internal" } }) }));
import { defaultCommunicationPolicy } from "@/lib/agents/communication-policy";
const m = vi.hoisted(() => ({
  from: vi.fn(),
  slots: vi.fn(),
  persist: vi.fn(),
  queries: [] as { table: string; calls: [string, unknown[]][] }[],
  responses: [] as unknown[],
}));
vi.mock("@/lib/supabase/service", () => ({
  createServiceSupabase: () => ({ from: m.from }),
}));
vi.mock("@/lib/calendar/service", () => ({
  availableSlots: m.slots,
  persistBooking: m.persist,
  bookingColumns: "id,revision",
}));
vi.mock("@/lib/ai/model-roles", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/ai/model-roles")>(), agentModel: () => "test", modelFor: () => "test" }));
import { encryptSecret } from "@/lib/crypto/tokens";
import {
  searchContext,
  prepareProposal,
  prepareBookingSelection,
  executeTicket,
  openTicket,
  type Access,
  type Ticket,
} from "./service";
const id = "11111111-1111-4111-8111-111111111111";
const access: Access = {
  userId: "user",
  businessId: "business",
  modules: ["products", "services", "knowledge", "settings", "bookings"],
  catalogSource: "internal",
};
beforeEach(() => {
  vi.clearAllMocks();
  actionAccess.mockResolvedValue(undefined);
  m.queries.length = 0;
  m.responses.length = 0;
  process.env.TOKEN_ENCRYPTION_KEY = "assistant-test-only-key";
  m.from.mockImplementation((table: string) => {
    if (["business_users", "platform_admins"].includes(table)) {
      const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: table === "business_users" ? { business_id: access.businessId } : null, error: null }) };
      return q;
    }
    const calls: [string, unknown[]][] = [];
    m.queries.push({ table, calls });
    const result = m.responses.shift() ?? { data: null, error: null };
    const chain: Record<string, unknown> = {
      then: (resolve: (value: unknown) => void) =>
        Promise.resolve(result).then(resolve),
    };
    for (const name of [
      "select",
      "eq",
      "update",
      "insert",
      "returns",
      "maybeSingle",
      "ilike",
      "order",
      "limit",
      "or",
      "in",
      "range",
    ])
      chain[name] = (...args: unknown[]) => {
        calls.push([name, args]);
        return chain;
      };
    return chain;
  });
});
it("C1: persists inactive instructions without implying effectiveness or activation", async () => {
  const before = { id, name: "Synthetic agent", instructions: "Old", is_active: false, updated_at: "v1" };
  // Compatibility: this ticket was already reviewed before the cutover.
  const plan = { token: ticket({ action: "agent_update", before, values: { instructions: "New greeting" } }) };
  m.responses.push({ data: { id } }, { data: [{ ...before, instructions: "New greeting" }] });
  const result = await executeTicket({ ...access, modules: ["agents"] }, plan.token!);
  expect(result).toMatchObject({ configurationEffect: { saved: true, effective: false, status: "inactive", behaviorVerified: false } });
  expect(result.message).toContain("nuk përdoren ende");
  const update = m.queries.find(q => q.calls.some(([op]) => op === "update"));
  expect(update?.calls.find(([op]) => op === "update")?.[1][0]).not.toHaveProperty("is_active");
});
it.each(["effective", "superseded", "unverified"] as const)("C1: returns server-observed %s after an acknowledged update", async status => {
  const before = { id, name: "Synthetic", instructions: "Old", is_active: true, updated_at: "v1" };
  const plan = { token: ticket({ action: "agent_update", before, values: { instructions: "New" } }) };
  m.responses.push({ data: { id } }, status === "unverified" ? { error: { code: "failed" } } : { data: [{ ...before, instructions: status === "superseded" ? "Newer" : "New" }] });
  expect(await executeTicket({ ...access, modules: ["agents"] }, plan.token!)).toMatchObject({ configurationEffect: { status, saved: true, behaviorVerified: false, effective: status === "unverified" ? null : status === "effective" } });
});
it.each([{ data: null }, { data: null, error: { code: "write_failed" } }])("C1: no success or effectiveness read when update fails or is stale", async failure => {
  m.responses.push(failure);
  await expect(executeTicket({ ...access, modules: ["agents"] }, ticket({ action: "agent_update", before: { id, updated_at: "old", instructions: "Old" }, values: { instructions: "New" } }))).rejects.toThrow();
  expect(m.queries).toHaveLength(1);
});
it("C1: rejects expired and cross-actor/tenant agent approvals before reading instructions", async () => {
  for (const values of [{ expires: 0 }, { userId: "other" }, { businessId: "other" }]) {
    await expect(executeTicket({ ...access, modules: ["agents"] }, ticket({ action: "agent_update", ...values }))).rejects.toThrow();
  }
  expect(m.queries).toHaveLength(0);
});
it("C1: rechecks revoked membership at confirmation, before any configuration read or write", async () => {
  m.from.mockImplementation((table: string) => {
    if (!["business_users", "platform_admins"].includes(table)) throw Error("Unexpected configuration access");
    const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: null, error: null }) };
    return q;
  });
  await expect(executeTicket({ ...access, modules: ["agents"] }, ticket({ action: "agent_update", before: { id, updated_at: "old", instructions: "Old" }, values: { instructions: "New" } }))).rejects.toThrow("qasje");
  expect(m.from.mock.calls.map(([table]) => table)).toEqual(["business_users", "platform_admins"]);
});
it("C1: an agent approval is consumed by its content/revision fence", async () => {
  const token = ticket({ action: "agent_update", before: { id, updated_at: "2026-10-23T00:00:00Z", instructions: "Old" }, values: { instructions: "New" } });
  const a = { ...access, modules: ["agents"] };
  m.responses.push({ data: { id } }, { data: [{ id, is_active: true, instructions: "New" }] }, { data: null });
  expect(await executeTicket(a, token)).toHaveProperty("configurationEffect.status", "effective");
  await expect(executeTicket(a, token)).rejects.toThrow("kanë ndryshuar");
  expect(m.queries[2].calls).toContainEqual(["eq", ["updated_at", "2026-10-23T00:00:00Z"]]);
  expect(m.queries[2].calls).toContainEqual(["eq", ["instructions", "Old"]]);
});
const ticket = (overrides: Partial<Ticket> = {}) =>
  encryptSecret(
    JSON.stringify({
      purpose: "business-assistant-v1",
      userId: access.userId,
      businessId: access.businessId,
      expires: Date.now() + 60000,
      action: "product_update",
      id,
      before: { id, updated_at: "old" },
      values: { price_amount: 45 },
      ...overrides,
    }),
  );
it("rejects tampering, expiry, other tenants/users and disabled modules before database writes", async () => {
  for (const token of [
    ticket() + "x",
    ticket({ businessId: "foreign" }),
    ticket({ userId: "other" }),
    ticket({ expires: Date.now() - 1 }),
  ])
    await expect(executeTicket(access, token)).rejects.toThrow();
  expect(() => openTicket(ticket(), { ...access, modules: [] })).toThrow();
  expect(() =>
    openTicket(ticket(), { ...access, catalogSource: "external" }),
  ).toThrow();
  expect(m.from).not.toHaveBeenCalled();
});
it("scopes row lookup to the tenant and does not prepare missing targets", async () => {
  await expect(
    prepareProposal(
      access,
      {
        action: "product_update",
        id,
        message: "",
        changes: [{ field: "price_amount", value: "45" }],
      },
      "Europe/Tirane",
    ),
  ).rejects.toThrow();
  expect(m.queries[0].calls).toContainEqual([
    "eq",
    ["business_id", "business"],
  ]);
  expect(m.queries[0].calls).toContainEqual(["eq", ["id", id]]);
});
it("prepares a product draft without writing, then inserts only on confirmation", async () => {
  const result = await prepareProposal(
    access,
    {
      action: "product_create",
      id: null,
      message: "Kontrollo",
      changes: [{ field: "name", value: "Barrierë" }],
    },
    "Europe/Tirane",
  );
  expect(m.from).not.toHaveBeenCalled();
  expect(result.preview?.notice).toContain("joaktiv");
  await executeTicket(access, result.token!);
  expect(m.queries[0].calls).toContainEqual([
    "insert",
    [
      expect.objectContaining({
        business_id: "business",
        name: "Barrierë",
        is_active: false,
      }),
    ],
  ]);
});
it("compares the prior version to avoid overwriting changes or replaying an update", async () => {
  await expect(executeTicket(access, ticket())).rejects.toThrow(
    "kanë ndryshuar",
  );
  expect(m.queries[0].calls).toContainEqual([
    "eq",
    ["business_id", "business"],
  ]);
  expect(m.queries[0].calls).toContainEqual(["eq", ["updated_at", "old"]]);
});
it("handles a retried create only when the same generated id already exists in this tenant", async () => {
  m.responses.push({ error: { code: "23505" } }, { data: { id }, error: null });
  await expect(
    executeTicket(access, ticket({ action: "product_create", before: null })),
  ).resolves.toHaveProperty("message");
  expect(m.queries[1].calls).toContainEqual([
    "eq",
    ["business_id", "business"],
  ]);
  expect(m.queries[1].calls).toContainEqual(["eq", ["id", id]]);
  m.responses.push({ error: { code: "23505" } }, { data: null, error: null });
  await expect(
    executeTicket(access, ticket({ action: "product_create", before: null })),
  ).rejects.toThrow();
});
it("cannot directly edit knowledge maintained by services", async () => {
  m.responses.push({ data: { id, intent_key: "service" }, error: null });
  await expect(
    prepareProposal(
      access,
      {
        action: "knowledge_update",
        id,
        message: "",
        changes: [{ field: "body", value: "new" }],
      },
      "Europe/Tirane",
    ),
  ).rejects.toThrow("shërbimin");
});
it("checks availability before preparing an appointment and uses the existing booking writer", async () => {
  m.responses.push({
    data: {
      id,
      name: "Konsultë",
      is_active: true,
      booking_enabled: true,
      duration_minutes: 30,
      updated_at: "v1",
    },
    error: null,
  });
  m.slots.mockResolvedValue([{ start: "2026-10-12T08:00:00.000Z" }]);
  const result = await prepareProposal(
    access,
    {
      action: "booking_create",
      id: null,
      message: "Kontrollo",
      changes: Object.entries({
        service_id: id,
        customer_name: "Arta",
        customer_contact: "0690000000",
        date: "2026-10-12",
        time: "10:00",
      }).map(([field, value]) => ({ field, value })),
    },
    "Europe/Tirane",
  );
  expect(m.persist).not.toHaveBeenCalled();
  m.responses.push({ data: { id, updated_at: "v1" }, error: null });
  m.persist.mockResolvedValue({ booking: { id }, syncError: null });
  await executeTicket(access, result.token!);
  expect(m.persist).toHaveBeenCalledWith(
    "business",
    expect.objectContaining({
      serviceId: id,
      start: "2026-10-12T08:00:00.000Z",
      requestKey: expect.stringMatching(/^assistant:/),
    }),
  );
});
it("rejects unavailable slots and never prepares a write", async () => {
  m.responses.push({
    data: {
      id,
      name: "Konsultë",
      is_active: true,
      booking_enabled: true,
      duration_minutes: 30,
      updated_at: "v1",
    },
    error: null,
  });
  m.slots.mockResolvedValue([]);
  await expect(
    prepareProposal(
      access,
      {
        action: "booking_create",
        id: null,
        message: "",
        changes: Object.entries({
          service_id: id,
          customer_name: "Arta",
          customer_contact: "123",
          date: "2026-10-12",
          time: "10:00",
        }).map(([field, value]) => ({ field, value })),
      },
      "Europe/Tirane",
    ),
  ).rejects.toThrow("nuk është e lirë");
  expect(m.persist).not.toHaveBeenCalled();
});
it("rechecks the service version and reports Google sync failures as saved", async () => {
  const token = ticket({
    action: "booking_update",
    before: { id, revision: 2 },
    serviceVersion: { id, updatedAt: "v1" },
    values: {
      service_id: id,
      customer_name: "Arta",
      customer_contact: "123",
      starts_at: "2026-10-12T08:00:00Z",
      status: "confirmed",
      notes: "",
    },
  });
  m.responses.push({ data: { id, updated_at: "v2" }, error: null });
  await expect(executeTicket(access, token)).rejects.toThrow(
    "Shërbimi ka ndryshuar",
  );
  expect(m.persist).not.toHaveBeenCalled();
  m.responses.push({ data: { id, updated_at: "v1" }, error: null });
  m.persist.mockResolvedValue({ booking: { id }, syncError: "offline" });
  await expect(executeTicket(access, token)).resolves.toMatchObject({
    message: expect.stringContaining("u ruajt, por"),
  });
  expect(m.persist).toHaveBeenCalledWith(
    "business",
    expect.objectContaining({ id, revision: 2 }),
  );
});

it("searches beyond the initial context using tenant-scoped escaped names", async () => {
  m.responses.push({ data: [{ id, name: "Barrierë" }], error: null });
  const result = await searchContext(access, {
    action: "search",
    id: null,
    message: "",
    changes: [
      { field: "kind", value: "product" },
      { field: "query", value: "50%_" },
    ],
  });
  expect(result.rows).toHaveLength(1);
  expect(m.queries[0].calls).toContainEqual([
    "eq",
    ["business_id", "business"],
  ]);
  expect(m.queries[0].calls.find(([name]) => name === "ilike")?.[1][1]).toBe(
    "%50\\%\\_%",
  );
  await expect(
    searchContext(access, {
      action: "search",
      id: null,
      message: "",
      changes: [
        { field: "kind", value: "users" },
        { field: "query", value: "test" },
      ],
    }),
  ).rejects.toThrow();
});
it("does not read an operational section the business turned off", async () => {
  const before = m.queries.length;
  const off = await searchContext({ ...access, modules: ["products"] }, { action: "search", id: null, message: "", changes: [{ field: "kind", value: "order" }, { field: "query", value: "*" }] });
  expect(off).toMatchObject({ kind: "order", status: "module_off", module: "orders", rows: [] });
  const customers = await searchContext({ ...access, modules: ["products"] }, { action: "search", id: null, message: "", changes: [{ field: "kind", value: "customer" }, { field: "query", value: "Ana" }] });
  expect(customers).toMatchObject({ status: "module_off", module: "customers" });
  expect(m.queries.length).toBe(before);
});
it("allows read-only external catalog search for bindings while still blocking product mutations", async () => {
  const external = { ...access, catalogSource: "external" };
  m.responses.push({ data: [{ id, name: "Produkt i importuar" }], error: null });
  expect(await searchContext(external, { action: "search", id: null, message: "", changes: [{ field: "kind", value: "product" }, { field: "query", value: "importuar" }] })).toMatchObject({ rows: [{ id }] });
  expect(() => openTicket(ticket(), external)).toThrow();
  await expect(searchContext({ ...external, modules: [] }, { action: "search", id: null, message: "", changes: [{ field: "kind", value: "product" }, { field: "query", value: "importuar" }] })).rejects.toThrow();
});
it("rejects records changed while the model was composing a proposal", async () => {
  m.responses.push({
    data: { id, name: "Barrierë", updated_at: "v2" },
    error: null,
  });
  await expect(
    prepareProposal(
      access,
      {
        action: "product_update",
        id,
        message: "",
        changes: [{ field: "price_amount", value: "45" }],
      },
      "Europe/Tirane",
      { id, updated_at: "v1" },
    ),
  ).rejects.toThrow("gjatë analizës");
});

it("normalizes old agent_update proposals into the same reviewed save used by the manual UI", async () => {
  const before = { id, name: "Shitjet", instructions: "Udhëzimet e vjetra", updated_at: "v1", communication: defaultCommunicationPolicy, configuration_revision: 1, configuration_draft: null, is_active: true };
  // Read once to check the request, once more to fix the stamp in the configuration proposal.
  m.responses.push({ data: before }, { data: before });
  const result = await prepareProposal({ ...access, modules: ["agents"] }, {
    action: "agent_update", id, message: "Kontrollo", changes: [{ field: "instructions", value: "Përgjigju shkurt." }],
  }, "Europe/Tirane");
  expect(result.preview?.subject).toBe("Shitjet");
  const prepared = openTicket(result.token!, { ...access, modules: ["agents"] });
  expect(prepared.action).toBe("operation");
  expect(prepared.values.operation).toMatchObject({ key: "agent.communication", input: { id, mode: "apply" }, snapshot: { values: { instructions: "Përgjigju shkurt." },
    configuration: { changes: [{ type: "agent.update", id, instructions: "Përgjigju shkurt.", expected: "v1" }] } } });
  expect(result.preview?.configuration).toBe(true);
  expect(m.queries).toHaveLength(2);
  expect(m.queries[0].calls).toContainEqual(["eq", ["business_id", "business"]]);
  expect(m.queries[0].calls.some(([name]) => name === "update")).toBe(false);
});
it('loads a selected entity directly with tenant ownership, independently of initial list limits', async()=>{
  const {loadSelectedContext}=await import('./service');
  m.responses.push({data:{id,name:'Selected product',updated_at:'v1'},error:null});
  const row=await loadSelectedContext(access,{page:'products',entryPoint:'contextual',entityType:'product',entityId:id});
  expect(row?.id).toBe(id);
  expect(m.queries[0].calls).toContainEqual(['eq',['id',id]]);
  expect(m.queries[0].calls).toContainEqual(['eq',['business_id',access.businessId]]);
});
it('does not fall back to another entity when the selected record is inaccessible',async()=>{
  const {loadSelectedContext}=await import('./service');
  m.responses.push({data:null,error:null});
  await expect(loadSelectedContext(access,{page:'products',entryPoint:'contextual',entityType:'product',entityId:id})).rejects.toThrow('nuk u gjet');
});
it('blocks selections from disabled modules before reading business data',async()=>{
  const {loadSelectedContext}=await import('./service');
  await expect(loadSelectedContext({...access,modules:[]},{page:'products',entryPoint:'contextual',entityType:'product',entityId:id})).rejects.toThrow();
  expect(m.from).not.toHaveBeenCalled();
});

it("rechecks the structured form selection and requires a separate confirmation to save", async () => {
  const selection = { serviceId: id, name: "Arta", contact: "0690000000", date: "2026-12-01", time: "15:00", timezone: "UTC" };
  m.responses.push({ data: { timezone: "UTC" } }, { data: { id, name: "Konsultë", is_active: true, booking_enabled: true, duration_minutes: 30, updated_at: "v1" } });
  m.slots.mockResolvedValue([{ start: "2026-12-01T15:00:00Z" }]);
  const result = await prepareBookingSelection(access, selection);
  expect(openTicket(result.token!, access).values).toMatchObject({ service_id: id, customer_name: "Arta", status: "pending" });
  expect(m.persist).not.toHaveBeenCalled();
  m.responses.push({ data: { timezone: "Europe/Tirane" } });
  await expect(prepareBookingSelection(access, selection)).rejects.toThrow("Zona kohore ndryshoi");
});
it("accepts a tenant-bound configuration review ticket and rejects expired or foreign approvals", () => {
  const ticket: Ticket = { purpose: "business-assistant-v1", businessId: access.businessId, userId: access.userId,
    action: "configuration_apply", id, expires: Date.now() + 60000, before: null, values: { fingerprint: "reviewed-version" } };
  expect(openTicket(encryptSecret(JSON.stringify(ticket)), access).values.fingerprint).toBe("reviewed-version");
  expect(() => openTicket(encryptSecret(JSON.stringify({ ...ticket, expires: 1 })), access)).toThrow();
  expect(() => openTicket(encryptSecret(JSON.stringify({ ...ticket, businessId: "other" })), access)).toThrow();
});
