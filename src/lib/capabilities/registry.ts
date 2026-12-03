import { actionCatalog } from "@/lib/actions/catalog";
export type CapabilityCategory = "knowledge" | "catalog" | "orders" | "booking" | "staff" | "business";
export type CapabilityRisk = "read" | "write" | "external_effect";
export type CapabilityApprovalPolicy = "none" | "confirmation";
export type CapabilityReadiness = "ready" | "needs_setup" | "unsupported" | "needs_clarification";
export type CapabilityAvailability = "unsupported" | "module_disabled" | "missing_configuration" | "integration_unavailable" | "ready" | "unverified";

export type CapabilityDefinition = {
  key: string;
  description: string;
  category: CapabilityCategory;
  inputSchema: Record<string, string>;
  requiredModules: string[];
  requiredIntegrations: string[];
  risk: CapabilityRisk;
  approvalPolicy: CapabilityApprovalPolicy;
  executorId: string;
};

export type CapabilityAssessment = {
  capabilityKey: string;
  status: CapabilityReadiness;
  availability?: CapabilityAvailability;
  reasonCode: string;
  missingRequirements: string[];
  evidence?: string[];
  safeAlternative?: string;
};

/** Platform capabilities with verified handlers in the current runtime. */
export const capabilityRegistry: Record<string, CapabilityDefinition> = {
  "business.provision": {key:"business.provision",description:actionCatalog["business.provision"].description,category:"business",inputSchema:{name:"string",email:"email",description:"string?"},requiredModules:[],requiredIntegrations:[],risk:"write",approvalPolicy:"confirmation",executorId:"business.provision"},

  "knowledge.answer": {
    key: "knowledge.answer",
    description: "Përgjigjet nga njohuritë aktive të biznesit.",
    category: "knowledge",
    inputSchema: { message: "string" },
    requiredModules: ["knowledge"],
    requiredIntegrations: [],
    risk: "read",
    approvalPolicy: "none",
    executorId: "conversation.knowledge",
  },
  "product.search": {
    key: "product.search",
    description: "Kërkon produkte aktive në katalogun e biznesit.",
    category: "catalog",
    inputSchema: { query: "string" },
    requiredModules: ["products"],
    requiredIntegrations: [],
    risk: "read",
    approvalPolicy: "none",
    executorId: "catalog.product_search",
  },
  "product.recommend": {
    key: "product.recommend",
    description: "Sugjeron produkte nga katalogu i verifikuar.",
    category: "catalog",
    inputSchema: { query: "string", constraints: "object?" },
    requiredModules: ["products"],
    requiredIntegrations: [],
    risk: "read",
    approvalPolicy: "none",
    executorId: "catalog.product_recommend",
  },
  "order.create": {
    key: "order.create", description: "Regjistron porosinë brenda biznesit pas konfirmimit të klientit, me deri në 10 artikuj në një shportë; kur biznesi ka Dorëzimin dhe pagesën, ruan mënyrën, zonën dhe pagesën që zgjodhi klienti me tarifën që llogarit serveri. Nuk e merr pagesën dhe nuk krijon pakon te korrieri.",
    category: "orders", inputSchema: {conversationId: "uuid"}, requiredModules: ["products","orders"], requiredIntegrations: [],
    risk: "write", approvalPolicy: "confirmation", executorId: "conversation.local_order_creation",
  },
  "order.prepare": {
    key: "order.prepare",
    description: "Përgatit dhe konfirmon të dhënat e porosisë për stafin; nuk krijon ose dërgon porosi.",
    category: "orders",
    inputSchema: { productId: "uuid", conversationId: "string" },
    requiredModules: ["products", "orders"],
    requiredIntegrations: [],
    risk: "write",
    approvalPolicy: "confirmation",
    executorId: "conversation.order_preparation",
  },
  "order.status.read": {
    key: "order.status.read",
    description: "Lexon vetëm statusin e porosive të klientit të bisedës.",
    category: "orders",
    inputSchema: { conversationId: "string" },
    requiredModules: ["orders"],
    requiredIntegrations: [],
    risk: "read",
    approvalPolicy: "none",
    executorId: "conversation.order_status",
  },
  "booking.availability.read": {
    key: "booking.availability.read",
    description: "Kontrollon oraret e lira për një shërbim aktiv.",
    category: "booking",
    inputSchema: { serviceId: "uuid", date: "date" },
    requiredModules: ["bookings", "services"],
    requiredIntegrations: [],
    risk: "read",
    approvalPolicy: "none",
    executorId: "calendar.available_slots",
  },
  "booking.create": {
    key: "booking.create",
    description: "Krijon një rezervim pasi serveri verifikon shërbimin dhe orarin.",
    category: "booking",
    inputSchema: { serviceId: "uuid", customer: "object", startsAt: "datetime" },
    requiredModules: ["bookings", "services"],
    requiredIntegrations: [],
    risk: "external_effect",
    approvalPolicy: "confirmation",
    executorId: "calendar.save_booking",
  },
  "booking.status.read": {
    key: "booking.status.read",
    description: "Lexon vetëm rezervimet e ardhshme të klientit të bisedës.",
    category: "booking",
    inputSchema: { conversationId: "string" },
    requiredModules: ["bookings"],
    requiredIntegrations: [],
    risk: "read",
    approvalPolicy: "none",
    executorId: "conversation.booking_status",
  },
  "booking.change": {
    key: "booking.change",
    description: "Anulon ose zhvendos rezervimin e klientit pas konfirmimit të tij; serveri verifikon pronësinë dhe orarin e lirë.",
    category: "booking",
    inputSchema: { bookingId: "uuid", action: "string", startsAt: "datetime?" },
    requiredModules: ["bookings", "services"],
    requiredIntegrations: [],
    risk: "external_effect",
    approvalPolicy: "confirmation",
    executorId: "calendar.change_workflow_booking",
  },
  "staff.handoff": {
    key: "staff.handoff",
    description: "Ndalon përgjigjet automatike dhe ia kalon bisedën stafit.",
    category: "staff",
    inputSchema: { conversationId: "string", reason: "string?" },
    requiredModules: ["inbox"],
    requiredIntegrations: [],
    risk: "write",
    approvalPolicy: "none",
    executorId: "conversation.staff_handoff",
  },
};

export function getCapability(key: string) {
  return Object.hasOwn(capabilityRegistry, key) ? capabilityRegistry[key] : undefined;
}
