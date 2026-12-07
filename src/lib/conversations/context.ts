import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptSecret } from "@/lib/crypto/tokens";
import { readProcessProfileEntry } from "@/lib/conversations/profile";
import { loadAgentBehavior } from "@/lib/agents/behavior";
import { orderDelivery, resolveContact, type ResolvedContact } from "@/lib/customers/contact";
import type { Field, Snapshot, Value } from "@/lib/orchestration/contracts";
import { compileProcessVersion, loadProcessVersion, readCheckoutFulfillment, readOptionalCustomerFields, withCustomerPolicy } from "@/lib/orchestration/version-store";
import { statusLabels as leadStatusLabels, type LeadStatus } from "@/lib/leads/model";
import { loadThreadConversation } from "./inbox-read";
import { runtimeModules } from "@/lib/capabilities/enforcement";
import { ORDER_ITEMS_SELECT, orderItemSummary, type OrderItemSummary } from "@/lib/orders/item-summary";
import { orderStatusLabel } from "@/lib/orders/status";
import { orderFulfillmentView, type OrderFulfillmentView } from "@/lib/orders/fulfillment-view";
import { readShipments, type ShipmentView } from "@/lib/couriers/shipments";

/**
 * Everything the business already knows about one conversation, read in one
 * place for the web Inbox and the native app. Read-only: actions keep their own
 * routes and server checks. Every query is scoped to this business.
 */
/** A photo (or file) the website asks for on the item, as its catalog declares it. */
export type PendingPhotoField = { key: string; label: string; type: "photo" | "file"; required: boolean; min?: number; max?: number;
  /** output: the business's processed photo for the item, optional. */
  role?: "input" | "output" };

export type ConversationContext = {
  conversation: { id: string; name: string; handle: string; channel: string; status: string; avatarUrl?: string | null;
    /** The name the channel shows for the customer (profile name); null when it shows none. */
    channelName: string | null };
  /** What the agent collected about the person (validated values only). */
  profile: { name: string | null; phone: string | null; email: string | null; city: string | null; address: string | null };
  customer: { linked: boolean; name: string | null; phone: string | null; since: string | null };
  /** One value per contact field from the saved customer, the latest order's delivery and the
   * agent's memory (newest wins); `others` lists the differing values. Read this, not customer/profile. */
  contact: ResolvedContact;
  handoffRequested: boolean;
  processes: {
    id: string;
    name: string;
    status: string;
    statusLabel: string;
    fields: { label: string; value: string }[];
    missing: string[];
  }[];
  /** An order the agent prepared that waits for staff confirmation. */
  pendingOrder: {
    process: string;
    actionId: string;
    /** The product's photo fields the website needs: staff choose those photos before sending. */
    photoFields: PendingPhotoField[];
    /** An order of several items: each item, by its instance, with its own photo fields for the website. */
    items?: { instanceId: string; name: string; photoFields: PendingPhotoField[] }[];
  } | null;
  /** `sent`: the order is on the business website, which keeps its item photos. */
  orders: { id: string; orderNumber: number; status: string; statusLabel: string; updatedAt: string; total: number | null; currency: string | null; createdAt: string; items: OrderItemSummary[]; sent: boolean;
    /** The delivery details this order was saved with. */
    delivery: { name: string | null; phone: string | null; city: string | null; address: string | null } | null;
    /** The order's status on the business website (its own workflow), as last read or notified; null when unknown. */
    websiteStatus: { key: string; label: string; at: string | null } | null;
    /** The website answered that it no longer has this order. */
    removedFromWebsite: boolean;
    /** The order's own number on the business website. */
    websiteOrderNumber: number | null;
    /** How the order is delivered and paid (method, zone, details, payment, fee); null before delivery was configured. */
    fulfillment: OrderFulfillmentView | null;
    /** The parcel at the business's courier, once the courier accepted it. */
    shipment: { courier: string; trackingCode: string; trackingUrl: string | null; status: string | null; statusAt: string | null } | null }[];
  bookings: { id: string; service: string; startsAt: string; status: string; statusLabel: string }[];
  lead: { id: string; status: LeadStatus; statusLabel: string; interest: string } | null;
  /** Agjenti.app only: the invitation sent to this prospect and what was collected for it. */
  invitation: {
    status: string;
    statusLabel: string;
    url: string | null;
    email: string;
    businessName: string | null;
    description: string | null;
    instagram: string | null;
    expiresAt: string;
    acceptedAt: string | null;
    createdAt: string;
  } | null;
  prospectScans: { username: string; status: string; statusLabel: string; posts: number; fetchedAt: string | null }[];
  /** What the owner's "Krijo porosi" and "Cakto takim" forms start from. */
  forms: {
    order: { enabled: boolean; productId: string | null; productName: string | null; quantity: number;
      /** Customer details this business made optional (businesses.optional_customer_fields); the name never is. */
      optionalCustomer: string[] };
    booking: { enabled: boolean; services: { id: string; name: string }[]; serviceId: string | null; date: string | null; time: string | null };
  };
};

const processStatusLabels: Record<string, string> = {
  running: "Në proces",
  waiting_input: "Pret të dhëna nga klienti",
  waiting_approval: "Pret konfirmimin e klientit",
  waiting_event: "Në pritje",
  waiting_effect: "Duke u ekzekutuar",
  suspended: "E pezulluar",
  handoff: "Kërkon njeri",
  completed: "Përfunduar",
  cancelled: "Anuluar",
  failed: "Dështoi",
};
const bookingStatusLabels: Record<string, string> = { pending: "Në pritje", confirmed: "E konfirmuar", cancelled: "Anuluar" };
const invitationStatusLabels: Record<string, string> = { pending: "Dërguar, pa u pranuar", accepted: "E pranuar", revoked: "E anuluar", expired: "Ka skaduar" };
const scanStatusLabels: Record<string, string> = { queued: "Në radhë", running: "Duke u lexuar", ready: "Gati", not_found: "Nuk u gjet", failed: "Dështoi" };

const label = (labels: Record<string, string>, key: string) => labels[key] ?? key;

/**
 * Built-in order and booking fields carry technical labels; show them in the
 * owner's words, and hide identifiers and settings. null = never shown.
 */
const systemFields: Record<string, { label: string | null; missing?: string }> = {
  productId: { label: null, missing: "Produkti" },
  productName: { label: "Produkti" },
  // Kept hidden in conversations reviewed before global order templates were removed.
  productTypeId: { label: null },
  unitAmount: { label: "Çmimi për njësi" },
  currency: { label: null },
  quantity: { label: "Sasia" },
  options: { label: null },
  serviceId: { label: null, missing: "Shërbimi" },
  serviceName: { label: "Shërbimi" },
  date: { label: "Data" },
  time: { label: "Ora" },
  name: { label: "Emri" },
  contact: { label: "Kontakti" },
  durationMinutes: { label: null },
  bufferMinutes: { label: null },
  timezone: { label: null },
  confirmationMode: { label: null },
};
const customerFields: Record<string, string> = { name: "Emri", phone: "Telefoni", email: "Email", city: "Qyteti", address: "Adresa" };
/** A change to a booking the customer already has (bookingManageFields): the request, the booking and the new time. */
const bookingChangeFields: Record<string, { label: string | null; missing?: string; reschedule?: true }> = {
  action: { label: "Kërkesa" },
  serviceName: { label: "Shërbimi" },
  startsAt: { label: "Rezervimi aktual" },
  date: { label: "Data e re", reschedule: true },
  time: { label: "Ora e re", reschedule: true },
  bookingId: { label: null, missing: "Rezervimi" },
  serviceId: { label: null },
  status: { label: null },
  bookingRevision: { label: null },
  changeable: { label: null },
};
const bookingChangeActions: Record<string, string> = { status: "Pyet për rezervimin", cancel: "Anulim", reschedule: "Zhvendosje" };

/** The owner-facing label of a field, null to hide it, and the label to list when it is missing. */
/** The item photo and file fields of a product's catalog declaration (products.external_spec). */
/** The items of a basket order from its lines (JSON text the server wrote), shape only. */
export function readPendingLines(value: unknown): { instanceId: string; productId: string; name: string }[] {
  if (typeof value !== "string") return [];
  try {
    const lines = JSON.parse(value);
    return Array.isArray(lines) ? lines.flatMap(line => typeof line?.instanceId === "string" && typeof line.productId === "string" && /^[0-9a-f-]{36}$/i.test(line.productId)
      ? [{ instanceId: line.instanceId, productId: line.productId, name: typeof line.productName === "string" ? line.productName : "" }] : []) : [];
  } catch { return []; }
}
export function pendingPhotoFields(spec: unknown): PendingPhotoField[] {
  const fields = spec && typeof spec === "object" && Array.isArray((spec as { fields?: unknown }).fields) ? (spec as { fields: unknown[] }).fields : [];
  return fields.flatMap((raw) => {
    const f = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    if ((f.type !== "photo" && f.type !== "file") || (f.appliesTo ?? "item") !== "item" || typeof f.key !== "string" || typeof f.label !== "string") return [];
    const count = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 10 ? v : undefined);
    const min = count(f.min), max = count(f.max);
    const output = f.role === "output";
    return [{ key: f.key, label: f.label, type: f.type, required: !output && f.required === true, ...(min !== undefined && !output ? { min } : {}), ...(max !== undefined ? { max } : {}),
      ...(output ? { role: "output" as const } : {}) }];
  });
}

export function fieldPresentation(field: Field): { label: string | null; missing: string | null; values?: Record<string, string>; onlyWhenMoving?: true } {
  const change = /^bookingm_[0-9a-f]{16}_([A-Za-z]+)$/.exec(field.id);
  if (change) {
    const spec = bookingChangeFields[change[1]] ?? { label: null };
    return { label: spec.label, missing: field.source === "server" ? null : spec.missing ?? spec.label,
      ...(change[1] === "action" ? { values: bookingChangeActions } : {}), ...(spec.reschedule ? { onlyWhenMoving: true as const } : {}) };
  }
  const customer = /^customer_([a-z]+)$/.exec(field.id);
  if (customer) {
    const label = customerFields[customer[1]] ?? field.label;
    return { label, missing: label };
  }
  const system = /^(?:order|booking)_[0-9a-f]{16}_([A-Za-z]+)$/.exec(field.id);
  if (system) {
    const spec = systemFields[system[1]] ?? { label: null };
    return { label: spec.label, missing: field.source === "server" ? null : spec.missing ?? spec.label };
  }
  if (field.source === "server" || field.type === "reference" || field.type === "photo") return { label: null, missing: null };
  return { label: field.label, missing: field.label };
}

function display(value: Value): string | null {
  if (typeof value === "boolean") return value ? "Po" : "Jo";
  if (Array.isArray(value)) return value.length ? value.join(", ") : null;
  const text = String(value).trim();
  return text ? text.slice(0, 300) : null;
}

function text(value: unknown, max = 500) {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
}

/** Null when the conversation is not in this business. */
export async function loadConversationContext(db: SupabaseClient, businessId: string, conversationId: string): Promise<ConversationContext | null> {
  const conversation = await loadThreadConversation(db, businessId, conversationId);
  if (!conversation) return null;
  const [identity, state, orders, effects, lead, executions, scans] = await Promise.all([
    db.from("conversations").select("instagram_participant_id,whatsapp_participant_id")
      .eq("business_id", businessId).eq("id", conversationId).maybeSingle(),
    db.from("conversation_states").select("collected").eq("business_id", businessId).eq("conversation_id", conversationId).maybeSingle(),
    conversation.customer_id
      ? db.from("orders").select(`id,order_number,status,total_amount,currency,created_at,updated_at,external_system,external_order_id,external_status,external_status_label,external_status_at,external_removed_at,external_order_number,delivery:payload->customer,items_amount,fulfillment_fee,fulfillment,payment,fulfillment_delivery:delivery,${ORDER_ITEMS_SELECT}`).eq("business_id", businessId)
          .or(`conversation_id.eq.${conversationId},customer_id.eq.${conversation.customer_id}`).order("created_at", { ascending: false }).limit(10)
      : db.from("orders").select(`id,order_number,status,total_amount,currency,created_at,updated_at,external_system,external_order_id,external_status,external_status_label,external_status_at,external_removed_at,external_order_number,delivery:payload->customer,items_amount,fulfillment_fee,fulfillment,payment,fulfillment_delivery:delivery,${ORDER_ITEMS_SELECT}`).eq("business_id", businessId)
          .eq("conversation_id", conversationId).order("created_at", { ascending: false }).limit(10),
    db.from("workflow_booking_effects").select("booking_id").eq("business_id", businessId).eq("conversation_id", conversationId).limit(20),
    db.from("conversations").select("lead_status,lead_interest").eq("business_id", businessId).eq("id", conversationId).maybeSingle(),
    db.from("action_executions").select("id").eq("business_id", businessId).eq("action_key", "business.provision")
      .eq("conversation_id", conversationId).eq("status", "succeeded").order("created_at", { ascending: false }).limit(5),
    db.from("prospect_scans").select("username,status,posts,fetched_at").eq("business_id", businessId)
      .eq("conversation_id", conversationId).order("created_at", { ascending: false }).limit(5),
  ]);
  for (const result of [identity, state, orders, effects, lead, executions, scans])
    if (result.error) throw new Error("conversation_context_unavailable");

  const snapshot = (state.data?.collected ?? null) as Partial<Snapshot> | null;
  const live = snapshot?.schemaVersion === 4 && snapshot.businessId === businessId && snapshot.conversationId === conversationId ? snapshot : null;

  // Profile: the shared per-person memory, else the copy in this conversation's state.
  const participant = conversation.channel === "whatsapp" ? identity.data?.whatsapp_participant_id : identity.data?.instagram_participant_id;
  // The remaining reads only need the first batch; run them together.
  const instances = Object.values(live?.instances ?? {});
  const versions = new Map<string, ReturnType<typeof compileProcessVersion>>();
  const bookingIds = (effects.data ?? []).map((row) => row.booking_id);
  const bookingColumns = "id,service_name,starts_at,status";
  const executionIds = (executions.data ?? []).map((row) => row.id);
  const optionalCustomer = readOptionalCustomerFields(businessId).catch(() => [] as string[]);
  const checkoutFulfillment = readCheckoutFulfillment(businessId).catch(() => null);
  const behavior = loadAgentBehavior(businessId);
  const [savedMemory, , [byEffect, byConversation], [modules, services], invitations] = await Promise.all([
    participant
      ? readProcessProfileEntry(businessId, participant, conversation.channel === "whatsapp" ? "whatsapp" : "instagram").catch(() => undefined)
      : Promise.resolve(undefined),
    Promise.all([...new Set(instances.map((i) => i.versionId))].map(async (versionId) => {
      const version = withCustomerPolicy(await loadProcessVersion(businessId, versionId).catch(() => null), await optionalCustomer, await checkoutFulfillment);
      if (version) versions.set(versionId, compileProcessVersion(version));
    })),
    Promise.all([
      bookingIds.length
        ? db.from("bookings").select(bookingColumns).eq("business_id", businessId).in("id", bookingIds)
        : Promise.resolve({ data: [] as { id: string; service_name: string; starts_at: string; status: string }[], error: null }),
      db.from("bookings").select(bookingColumns).eq("business_id", businessId).eq("conversation_id", conversationId).limit(20),
    ]),
    runtimeModules(businessId).catch(() => [] as string[]).then(async (modules) => {
      const allowed = modules === null || ["bookings", "services"].every((key) => modules.includes(key));
      const services = allowed
        ? await db.from("booking_services").select("id,name").eq("business_id", businessId).eq("is_active", true).eq("booking_enabled", true).order("name").limit(100)
        : { data: [] as { id: string; name: string }[], error: null };
      return [modules, services] as const;
    }),
    executionIds.length
      ? db.from("business_invitations").select("email,details,status,expires_at,accepted_at,created_at,token_ciphertext")
          .eq("source_business_id", businessId).in("execution_id", executionIds).order("created_at", { ascending: false }).limit(1)
      : Promise.resolve({ data: [], error: null }),
  ]);
  // The in-conversation copy has no write time, so it only fills fields nothing else has.
  const memory = savedMemory?.memory ?? live?.profileMemory ?? {};
  const memoryAt = savedMemory?.memory ? savedMemory.updatedAt : null;
  const profile = {
    name: memory.name?.value ?? null,
    phone: memory.phone?.value ?? null,
    email: memory.email?.value ?? null,
    city: memory.city?.value ?? null,
    address: memory.address?.value ?? null,
  };

  // Processes: field labels come from the pinned version the instance runs on.
  let pendingOrder: ConversationContext["pendingOrder"] = null;
  let pendingProductId: string | null = null;
  // An order of several items (the basket's lines): each item's instance, product and name.
  let pendingLines: { instanceId: string; productId: string; name: string }[] = [];
  // Latest values the agent collected for the built-in order and booking fields.
  const collectedSystem: Record<string, string | number> = {};
  for (const instance of instances)
    for (const [id, fact] of Object.entries(instance.facts ?? {})) {
      const match = /^(?:order|booking)_[0-9a-f]{16}_([A-Za-z]+)$/.exec(id);
      if (match && (typeof fact.value === "string" || typeof fact.value === "number")) collectedSystem[match[1]] = fact.value;
    }
  const processes = instances
    .filter((instance) => instance.status !== "cancelled")
    .map((instance) => {
      const definition = versions.get(instance.versionId)?.find((d) => d.id === instance.definitionId);
      const fields: { label: string; value: string }[] = [];
      const missing: string[] = [];
      for (const field of definition?.fields ?? []) {
        const presentation = fieldPresentation(field);
        const fact = instance.facts[field.id];
        // A new date and time belong only to moving a booking; a cancellation or a question never shows them.
        const moving = Object.entries(instance.facts).some(([id, f]) => /^bookingm_[0-9a-f]{16}_action$/.test(id) && f.value === "reschedule");
        const shown = !presentation.onlyWhenMoving || moving;
        const value = fact && presentation.label && shown ? presentation.values?.[String(fact.value)] ?? display(fact.value) : null;
        if (value && presentation.label) fields.push({ label: presentation.label, value });
        else if (!fact && field.required && presentation.missing && shown && !instance.skippedFields?.[field.id] && !missing.includes(presentation.missing)
          // The runtime fills customer fields from the person's saved profile.
          && !memory[field.id.replace(/^customer_/, "") as keyof typeof memory])
          missing.push(presentation.missing);
      }
      const name = definition?.name ?? "Proces";
      if (instance.action?.tool === "order.create" && instance.action.output?.submissionStatus === "awaiting_staff") {
        pendingOrder = { process: name, actionId: instance.action.id, photoFields: [] };
        const input = instance.action.input as { productId?: unknown; lines?: unknown } | undefined;
        const product = input?.productId;
        pendingProductId = typeof product === "string" && /^[0-9a-f-]{36}$/i.test(product) ? product : null;
        pendingLines = readPendingLines(input?.lines);
      }
      return {
        id: instance.id,
        name,
        status: instance.status,
        statusLabel: label(processStatusLabels, instance.status),
        fields,
        missing: instance.status === "completed" ? [] : missing,
      };
    });

  // Agent bookings (through their workflow effect) and bookings the owner made from this conversation.
  const bookingRows = new Map([...(byEffect.data ?? []), ...(byConversation.data ?? [])].map((row) => [row.id, row]));
  const bookings = {
    error: byEffect.error ?? byConversation.error,
    data: [...bookingRows.values()].sort((a, b) => b.starts_at.localeCompare(a.starts_at)),
  };
  if (bookings.error) throw new Error("conversation_context_unavailable");

  // Photos only matter when the order goes to the business website: then staff choose them.
  // Set inside the map above, so TypeScript cannot see it here.
  const pending = pendingOrder as ConversationContext["pendingOrder"];
  if (pending && pendingLines.length) {
    const [products, integration] = await Promise.all([
      db.from("products").select("id,external_spec").eq("business_id", businessId).in("id", [...new Set(pendingLines.map(l => l.productId))]),
      db.from("integrations").select("orders_url").eq("business_id", businessId).eq("kind", "http").maybeSingle(),
    ]);
    const sends = typeof integration.data?.orders_url === "string" && integration.data.orders_url.trim() !== "";
    if (!products.error && !integration.error && sends) {
      const specs = new Map((products.data ?? []).map(row => [row.id as string, row.external_spec]));
      pending.items = pendingLines.map((line, i) => ({ instanceId: line.instanceId, name: `${i + 1}. ${line.name}`, photoFields: pendingPhotoFields(specs.get(line.productId)) }));
    }
  } else if (pending && pendingProductId) {
    const [product, integration] = await Promise.all([
      db.from("products").select("external_spec").eq("business_id", businessId).eq("id", pendingProductId).maybeSingle(),
      db.from("integrations").select("orders_url").eq("business_id", businessId).eq("kind", "http").maybeSingle(),
    ]);
    const sends = typeof integration.data?.orders_url === "string" && integration.data.orders_url.trim() !== "";
    if (!product.error && !integration.error && sends) pending.photoFields = pendingPhotoFields(product.data?.external_spec);
  }

  const allowed = (...keys: string[]) => modules === null || keys.every((key) => modules.includes(key));
  const bookingEnabled = allowed("bookings", "services");
  if (services.error) throw new Error("conversation_context_unavailable");
  const text36 = (value: unknown) => (typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value) ? value : null);
  const quantity = Number(collectedSystem.quantity);
  const forms: ConversationContext["forms"] = {
    order: {
      enabled: allowed("orders", "products"),
      productId: text36(collectedSystem.productId),
      productName: typeof collectedSystem.productName === "string" ? collectedSystem.productName : null,
      quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 1,
      optionalCustomer: await optionalCustomer,
    },
    booking: {
      enabled: bookingEnabled,
      services: services.data ?? [],
      serviceId: text36(collectedSystem.serviceId),
      date: typeof collectedSystem.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(collectedSystem.date) ? collectedSystem.date : null,
      time: typeof collectedSystem.time === "string" && /^\d{2}:\d{2}$/.test(collectedSystem.time) ? collectedSystem.time : null,
    },
  };

  if (invitations.error) throw new Error("conversation_context_unavailable");
  const invite = invitations.data?.[0];
  let invitation: ConversationContext["invitation"] = null;
  if (invite) {
    const expired = invite.status === "pending" && Date.parse(invite.expires_at) <= Date.now();
    const status = expired ? "expired" : invite.status;
    let url: string | null = null;
    if (status === "pending") {
      try {
        url = `${process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") ?? ""}/join?request=${decryptSecret(invite.token_ciphertext)}`;
      } catch {
        url = null;
      }
    }
    const details = (invite.details ?? {}) as Record<string, unknown>;
    invitation = {
      status,
      statusLabel: label(invitationStatusLabels, status),
      url,
      email: invite.email,
      businessName: text(details.name, 200),
      description: text(details.description, 1000),
      instagram: text(details.instagramUsername, 60),
      expiresAt: invite.expires_at,
      acceptedAt: invite.accepted_at,
      createdAt: invite.created_at,
    };
  }

  // Each order's parcel at the courier; a failed read leaves the orders shown without it.
  const parcels = await readShipments(businessId, (orders.data ?? []).map(order => String(order.id))).catch(() => new Map<string, ShipmentView>());
  const deliveryOf = (raw: unknown) => {
    const values = orderDelivery({ customer: raw });
    return values ? { name: values.name ?? null, phone: values.phone ?? null, city: values.city ?? null, address: values.address ?? null } : null;
  };
  const latestDelivery = (orders.data ?? []).map((order) => ({ values: orderDelivery({ customer: order.delivery }), at: order.created_at as string }))
    .find((entry) => entry.values);
  const contact = resolveContact({
    crm: conversation.customer
      ? { values: { name: conversation.customer.display_name, phone: conversation.customer.phone }, at: conversation.customer.updated_at ?? conversation.customer.created_at ?? null }
      : null,
    order: latestDelivery?.values ? { values: latestDelivery.values, at: latestDelivery.at } : null,
    agent: { values: profile, at: memoryAt },
    channelName: (await behavior).nameFromChannel ? conversation.participant_display_name : null,
  });
  const leadRow = lead.data;
  return {
    conversation: { id: conversation.id, name: conversation.name, handle: conversation.handle, channel: conversation.channel, status: conversation.status, avatarUrl: conversation.avatarUrl,
      channelName: conversation.participant_display_name?.trim() || null },
    profile,
    customer: {
      linked: Boolean(conversation.customer),
      name: conversation.customer?.display_name || null,
      phone: conversation.customer?.phone ?? null,
      since: conversation.customer?.created_at ?? null,
    },
    contact,
    handoffRequested: live?.handoffRequested === true,
    processes,
    pendingOrder,
    orders: (orders.data ?? []).map((order) => ({
      id: order.id,
      orderNumber: order.order_number,
      status: order.status,
      statusLabel: orderStatusLabel(order.status),
      updatedAt: order.updated_at,
      total: order.total_amount,
      currency: order.currency,
      createdAt: order.created_at,
      items: orderItemSummary(order.order_items),
      sent: order.external_system === "external" && Boolean(order.external_order_id),
      // The website answered that it no longer has this order (deleted there); its last status no longer holds.
      removedFromWebsite: order.external_system === "external" && Boolean(order.external_removed_at),
      // The order's own number on the business website, as staff and the website's messages name it.
      websiteOrderNumber: order.external_system === "external" && typeof order.external_order_number === "number" ? order.external_order_number : null,
      delivery: deliveryOf(order.delivery),
      websiteStatus: !order.external_removed_at && typeof order.external_status === "string" && order.external_status
        ? { key: order.external_status, label: typeof order.external_status_label === "string" && order.external_status_label ? order.external_status_label : order.external_status,
          at: typeof order.external_status_at === "string" ? order.external_status_at : null }
        : null,
      fulfillment: orderFulfillmentView({ ...order, delivery: order.fulfillment_delivery }),
      shipment: (() => {
        const parcel = parcels.get(order.id);
        return parcel?.state === "created" && parcel.trackingCode
          ? { courier: parcel.courier, trackingCode: parcel.trackingCode, trackingUrl: parcel.trackingUrl, status: parcel.status?.label ?? null, statusAt: parcel.status?.at ?? null } : null;
      })(),
    })),
    bookings: (bookings.data ?? []).map((booking) => ({
      id: booking.id,
      service: booking.service_name,
      startsAt: booking.starts_at,
      status: booking.status,
      statusLabel: label(bookingStatusLabels, booking.status),
    })),
    // The lead is the conversation's own state; its id is the conversation's (app versions send it back).
    lead: leadRow?.lead_status
      ? { id: conversationId, status: leadRow.lead_status as LeadStatus, statusLabel: leadStatusLabels[leadRow.lead_status as LeadStatus] ?? leadRow.lead_status, interest: leadRow.lead_interest ?? "" }
      : null,
    invitation,
    prospectScans: (scans.data ?? []).map((scan) => ({
      username: scan.username,
      status: scan.status,
      statusLabel: label(scanStatusLabels, scan.status),
      posts: Array.isArray(scan.posts) ? scan.posts.length : 0,
      fetchedAt: scan.fetched_at,
    })),
    forms,
  };
}
