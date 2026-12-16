import { assistantActions } from "@/lib/registry/business-capabilities";
import { readerArgumentFields } from "./reader-contracts";
import { parseService } from "@/lib/services/model";
import { instructionGuidanceNotice } from "@/lib/agents/configuration-contract";
import { AssistantError, type ContractIssue } from "./assistant-error";
import { REPLY_SUMMARY_MAX } from "./blocks";
import { automationIntentContract, readAutomationIntent, type AutomationIntent } from "./automation-intent";
import { modelJsonSchema } from "@/lib/ai/model-schema";
import { z } from "zod";
import { localInstant, validDate, validTime, uuid } from "@/lib/calendar/model";

export const actions = assistantActions;
export type Action = (typeof actions)[number];
export type Proposal = {
  planRelation?: "continue" | "new" | null;
  automation?: AutomationIntent;
  /** Set by the server from the current owner request, never parsed from model output. */
  requestedText?: string;
  choices?: string[];
  action: Action;
  id: string | null;
  message: string;
  changes: { field: string; value: string }[];
};
export type Row = Record<string, unknown>;
export type Preview = {
  agentConfiguration?: { agentId: string; active: boolean | null };
  title: string;
  subject?: string;
  fields: { label: string; before: string; after: string }[];
  notice?: string;
  /** A change to the agent's configuration: the owner accepts or refuses it as one whole. */
  configuration?: true;
};
export { AssistantError, type ContractIssue };
export const fields: Record<string, string[]> = {
  operation: ["key", "input", "form"],
  workflow: ["operations", "version_id"],
  search: ["kind", "query", "offset", "customer_id", "status", "filters", "group_by", "sort"],
  product: ["name", "description", "sku", "price_amount", "currency"],
  service: [
    "name",
    "description",
    "category",
    "price_amount",
    "currency",
    "price_mode",
    "booking_enabled",
    "duration_minutes",
    "buffer_minutes",
    "is_active",
  ],
  knowledge: ["title", "body", "is_active"],
  profile: ["name"],
  agent: ["instructions"],
  availability: ["service_id", "date"],
  booking: [
    "service_id",
    "customer_name",
    "customer_contact",
    "date",
    "time",
    "status",
    "notes",
  ],
};
export function moduleFor(action: Action) {
  return (
    (
      {
        operation: "settings",
        workflow: "workflows",
        product: "products",
        service: "services",
        knowledge: "knowledge",
        profile: "settings",
        agent: "agents",
        availability: "bookings",
        booking: "bookings",
      } as Record<string, string>
    )[action.split("_")[0]] ?? ""
  );
}
/**
 * The Assistant's proposal (business_action), written once with Zod. The model's schema and the server's checks
 * come from the same definitions below. Lengths and counts are written as `.max()`, so modelJsonSchema states them to
 * the model (maxLength, maxItems) from the very numbers the server checks; only what JSON Schema cannot say here (a
 * real UUID, a non-blank choice) stays a hidden `refine`. The check runs in stages, in a fixed order, and each stage
 * refuses with its own message for the owner; the broken limit itself (ContractIssue: a code, the field, numbers) is
 * what goes back to the model to correct the proposal, and into telemetry. Rules that relate fields to the action
 * follow in readProposal as before.
 */
export const PLAN_RELATIONS = ["continue", "new"] as const;
/**
 * The proposal's limits, in one place. `message` is the longest answer text the owner is shown whole: blockReply keeps
 * a summary whole only up to REPLY_SUMMARY_MAX (3,998) beside the largest text appendix, within the 12,000 characters
 * a stored reply holds. It bounds the text as shown, after cite and quote markers are resolved (service.ts).
 */
export const PROPOSAL_LIMITS = { message: REPLY_SUMMARY_MAX, changes: 12, choices: 4, choice: 160 } as const;
const planRelation = z.literal([...PLAN_RELATIONS, null]).meta({ type: ["string", "null"] });
const proposalId = z.union([z.string().refine(value => uuid(value)), z.null()]);
const proposalMessage = z.string().max(PROPOSAL_LIMITS.message);
const proposalChoices = z.array(z.string().max(PROPOSAL_LIMITS.choice).refine(value => value.trim().length > 0)).max(PROPOSAL_LIMITS.choices);
const change = z.object({ field: z.string(), value: z.string() });

/** The schema the model fills on one attempt: the actions it may choose now, and whether an automation is required. */
/** `presentation`: this turn's composition contract (presentation/composition.ts), offered only when datasets exist. */
export function proposalModelSchema(choices: readonly Action[], automationRequired: boolean, presentation?: z.ZodType) {
  return modelJsonSchema(z.object({
    planRelation,
    automation: automationRequired ? automationIntentContract : automationIntentContract.meta({ type: ["object", "null"] }),
    choices: proposalChoices,
    action: z.enum(choices as [Action, ...Action[]]),
    id: proposalId,
    message: proposalMessage,
    changes: z.array(change).max(PROPOSAL_LIMITS.changes),
    ...(presentation ? { presentation: presentation.nullable() } : {}),
  }));
}

const relationStage = z.object({ planRelation: planRelation.optional() });
// The changes are only counted here; each one is checked against the action's fields below, with its own message.
const coreStage = z.object({ action: z.enum(actions), message: proposalMessage, id: proposalId, changes: z.array(z.unknown()).max(PROPOSAL_LIMITS.changes) });
const choicesStage = z.object({ choices: proposalChoices.optional() });
const changesStage = (allowed: string[], limit: number) => z.object({ changes: z.array(z.object({ field: z.string().refine(field => allowed.includes(field)), value: z.string().max(limit) }))
  .refine(list => new Set(list.map(c => c.field)).size === list.length) });
function stage(schema: z.ZodType, value: unknown, message: string) {
  const checked = schema.safeParse(value);
  if (!checked.success) throw new AssistantError(message, undefined, contractIssues(checked.error.issues, value));
}

const lengthOf = (value: unknown) => typeof value === "string" || Array.isArray(value) ? value.length : undefined;
/** What a stage's refusal broke, as codes and numbers (never the value), one per field, in the stage's field order. */
function contractIssues(issues: z.core.$ZodIssue[], input: unknown): ContractIssue[] {
  const read = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const seen = new Set<string>();
  return issues.flatMap(issue => {
    const [field, item] = issue.path.map(String);
    const where = item === undefined ? field : `${field}.${item}`;
    const key = issue.path.map(String).join(".");
    if (!field || seen.has(key)) return [];
    seen.add(key);
    const value = item === undefined ? read[field] : (read[field] as unknown[] | undefined)?.[Number(item)];
    const tooBig = issue.code === "too_big";
    if (field === "message") return [tooBig ? { code: "message_too_long", field, actual: lengthOf(value), limit: PROPOSAL_LIMITS.message } : { code: "message_invalid", field }];
    if (field === "id") return [{ code: "id_not_uuid", field }];
    if (field === "changes" && item === undefined) return [tooBig ? { code: "too_many_changes", field, actual: lengthOf(value), limit: PROPOSAL_LIMITS.changes }
      : issue.code === "custom" ? { code: "duplicate_fields", field } : { code: "changes_invalid", field }];
    if (field === "choices" && item === undefined) return [tooBig ? { code: "too_many_choices", field, actual: lengthOf(value), limit: PROPOSAL_LIMITS.choices } : { code: "choices_invalid", field }];
    if (field === "choices") return [tooBig ? { code: "choice_too_long", field: where, actual: lengthOf(value), limit: PROPOSAL_LIMITS.choice } : { code: "choice_empty", field: where }];
    // One change of the action (changesStage): a field the action does not have, or a value past its limit.
    if (field === "changes") {
      const part = String(issue.path[2] ?? "");
      const at = part ? `${where}.${part}` : where;
      if (part === "value" && issue.code === "too_big") return [{ code: "value_too_long", field: at, actual: lengthOf((value as { value?: unknown } | undefined)?.value), limit: Number(issue.maximum) }];
      return [{ code: part === "field" ? "field_not_allowed" : "change_invalid", field: at }];
    }
    if (field === "action") return [{ code: "action_invalid", field }];
    if (field === "planRelation") return [{ code: "plan_relation_invalid", field }];
    return [{ code: "field_invalid", field }];
  });
}

/** A reader search carries exactly its contract's arguments (reader-contracts.ts); any other search the operational fields. */
function searchFields(changes: unknown): string[] {
  const kind = Array.isArray(changes) ? (changes as { field?: unknown; value?: unknown }[]).find(c => c?.field === "kind")?.value : undefined;
  const reader = readerArgumentFields(kind);
  return reader ? ["kind", ...reader] : fields.search;
}

export function readProposal(input: unknown): Proposal {
  if (!input || typeof input !== "object")
    throw new AssistantError(
      "Kërkesa nuk u kuptua. Provo ta shkruash më qartë.",
    );
  // A list has none of a proposal's fields: it is read as an object without them, and refused below, as before.
  const read = Array.isArray(input) ? {} : input;
  stage(relationStage, read, "Lidhja me planin nuk është e vlefshme.");
  stage(coreStage, read, "Përgjigjja e asistentit nuk është e vlefshme.");
  stage(choicesStage, read, "Zgjedhje të pavlefshme.");
  const p = input as Proposal;
  if (p.action === "product_import" && (p.id !== null || p.changes.length > 1)) throw new AssistantError("Importi përdor vetëm CSV-në ngarkuar.");
  const allowed = ["operation_plan", "configuration_apply"].includes(p.action) ? ["steps"] : ["operation_resume", "configuration_resume"].includes(p.action) ? ["plan_id"] : p.action === "product_import" ? ["fields"]
    : p.action === "search" ? searchFields(p.changes) : fields[p.action.split("_")[0]] ?? [];
  stage(changesStage(allowed, ["operation", "operation_plan", "configuration_apply", "configuration_resume", "workflow_draft"].includes(p.action) ? 24000 : 8000),
    { changes: p.changes }, "Asistenti propozoi një fushë të pavlefshme.");
  if (p.action.endsWith("_update") && p.action !== "profile_update" && !p.id)
    throw new AssistantError("Specifiko cilin element dëshiron të ndryshosh.");
  if (p.action.endsWith("_create") && p.id)
    throw new AssistantError(
      "Krijimi nuk mund të ndryshojë një element ekzistues.",
    );
  if (p.action.startsWith("workflow_") && (p.id !== null || (!["workflow_draft", "workflow_restore"].includes(p.action) && p.changes.length > 0)))
    throw new AssistantError("Kërkesë e pavlefshme për rrjedhën.");
  if (p.action === "workflow_draft" && (p.changes.length !== 1 || p.changes[0]?.field !== "operations")) throw new AssistantError("Mungojnë ndryshimet e rrjedhës.");
  if (p.action === "workflow_restore" && (p.changes.length !== 1 || p.changes[0]?.field !== "version_id" || !uuid(p.changes[0].value))) throw new AssistantError("Zgjidh një version të vlefshëm.");
  if (p.action === "automation_plan" && (p.id !== null || p.changes.length || !readAutomationIntent(p.automation)))
    throw new AssistantError("Plani kërkon qëllimin e strukturuar, pa ndryshime për ekzekutim.");
  if (p.action !== "clarify" && p.action !== "automation_plan" && !p.action.startsWith("workflow_") && !["product_import"].includes(p.action) && !p.changes.length)
    throw new AssistantError("Nuk ka ndryshime për të ruajtur.");
  return { ...p, automation: readAutomationIntent((input as Proposal).automation), requestedText: undefined };
}
function text(value: unknown, min: number, max: number, label: string) {
  if (
    typeof value !== "string" ||
    value.trim().length < min ||
    value.trim().length > max
  )
    throw new AssistantError(`Kontrollo fushën “${label}”.`);
  return value.trim();
}
function bool(value: unknown) {
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  throw new AssistantError("Zgjidh Po ose Jo.");
}
function money(value: unknown) {
  if (
    (typeof value !== "string" && typeof value !== "number") ||
    !/^\d+(\.\d{1,2})?$/.test(String(value)) ||
    Number(value) > 9999999999.99
  )
    throw new AssistantError(
      "Vendos një çmim të vlefshëm, me deri në dy shifra pas presjes.",
    );
  return Number(value);
}
export function valuesFor(
  p: Proposal,
  existing: Row | null,
  timezone: string,
): Row {
  const patch: Row = Object.fromEntries(
    p.changes.map((c) => [c.field, c.value]),
  );
  const value = { ...existing, ...patch };
  const kind = p.action.split("_")[0];
  if (kind === "product") {
    const all: Row = {
      name: text(value.name, 2, 120, "Emri"),
      description: text(value.description ?? "", 0, 8000, "Përshkrimi") || null,
      sku: text(value.sku ?? "", 0, 120, "SKU") || null,
      currency: text(value.currency ?? "ALL", 3, 3, "Monedha").toUpperCase(),
      price_amount:
        value.price_amount == null ? null : money(value.price_amount),
    };
    if (!/^[A-Z]{3}$/.test(String(all.currency)))
      throw new AssistantError("Monedha është e pavlefshme.");
    return existing
      ? Object.fromEntries(Object.keys(patch).map((k) => [k, all[k]]))
      : { ...all, source: "manual", is_active: false };
  }
  if (kind === "service") {
    const f = new FormData();
    const mapping = {
      name: "name",
      description: "description",
      category: "category",
      price_amount: "price",
      currency: "currency",
      price_mode: "priceMode",
      duration_minutes: "duration",
      buffer_minutes: "buffer",
    };
    const merged = {
      description: "",
      category: "",
      currency: "EUR",
      price_mode: value.price_amount != null ? "fixed" : "request",
      duration_minutes: 30,
      buffer_minutes: 0,
      ...value,
    };
    for (const [key, field] of Object.entries(mapping))
      if (merged[key as keyof typeof merged] != null)
        f.set(field, String(merged[key as keyof typeof merged]));
    for (const [key, field] of [
      ["booking_enabled", "bookingEnabled"],
      ["is_active", "active"],
    ])
      if (bool(value[key] ?? false)) f.set(field, "on");
    if (value.hours) {
      f.set("customHours", "on");
      f.set("hours", JSON.stringify(value.hours));
    }
    try {
      const parsed = parseService(f);
      if (existing && !parsed.booking_enabled) {
        parsed.duration_minutes = Number(existing.duration_minutes ?? 30);
        parsed.buffer_minutes = Number(existing.buffer_minutes ?? 0);
        parsed.hours = existing.hours as typeof parsed.hours;
      }
      return parsed;
    } catch (e) {
      throw new AssistantError((e as Error).message);
    }
  }
  if (kind === "knowledge") {
    const all: Row = {};
    if (!existing || "title" in patch)
      all.title = text(value.title, 2, 160, "Titulli");
    if (!existing || "body" in patch)
      all.body = text(value.body, 1, 8000, "Përmbajtja");
    if (!existing || "is_active" in patch)
      all.is_active = bool(value.is_active ?? true);
    return all;
  }
  if (kind === "agent")
    return { instructions: text(value.instructions, 1, 8000, "Udhëzimet") };
  if (kind === "profile")
    return { name: text(value.name, 2, 120, "Emri i biznesit") };
  if (!uuid(value.service_id))
    throw new AssistantError("Zgjidh një shërbim konkret.");
  const date = text(value.date, 10, 10, "Data");
  if (!validDate(date)) throw new AssistantError("Data është e pavlefshme.");
  if (kind === "availability") return { service_id: value.service_id, date };
  const time = text(value.time, 5, 5, "Ora");
  if (!validTime(time)) throw new AssistantError("Ora është e pavlefshme.");
  const status = value.status ?? "pending";
  if (!["pending", "confirmed", "cancelled"].includes(String(status)))
    throw new AssistantError("Statusi i takimit është i pavlefshëm.");
  return {
    service_id: value.service_id,
    customer_name: text(value.customer_name, 2, 120, "Emri i klientit"),
    customer_contact: text(value.customer_contact, 1, 200, "Kontakti"),
    starts_at: localInstant(date, time, timezone),
    status,
    notes: text(value.notes ?? "", 0, 1000, "Shënime"),
  };
}
const labels: Record<string, string> = {
  name: "Emri",
  description: "Përshkrimi",
  sku: "SKU",
  price_amount: "Çmimi",
  currency: "Monedha",
  category: "Kategoria",
  price_mode: "Lloji i çmimit",
  booking_enabled: "Lejon rezervime",
  duration_minutes: "Kohëzgjatja (min)",
  buffer_minutes: "Pushimi (min)",
  is_active: "Aktiv",
  title: "Titulli",
  body: "Përmbajtja",
  service_id: "Shërbimi",
  customer_name: "Klienti",
  customer_contact: "Kontakti",
  starts_at: "Fillimi",
  ends_at: "Përfundimi",
  status: "Statusi",
  notes: "Shënime",
  instructions: "Udhëzimet e Agjentit",
};
const words: Record<string, string> = {
  pending: "Në pritje",
  confirmed: "Konfirmuar",
  cancelled: "Anuluar",
  fixed: "Fiks",
  from: "Duke filluar nga",
  request: "Sipas kërkesës",
};
export function previewFor(
  action: Action,
  before: Row | null,
  after: Row,
  timezone: string,
  serviceName?: string,
): Preview {
  const names: Record<string, string> = {
    product: "produktin",
    service: "shërbimin",
    knowledge: "njohuritë",
    profile: "profilin e biznesit",
    agent: "udhëzimet e Agjentit",
    booking: "takimin",
  };
  function display(key: string, value: unknown, previous = false) {
    if (value == null || value === "") return "—";
    if (typeof value === "boolean") return value ? "Po" : "Jo";
    if (key === "price_amount")
      return `${value} ${previous ? (before?.currency ?? "") : (after.currency ?? before?.currency ?? "")}`.trim();
    if (key === "service_id")
      return previous
        ? String(before?.service_name ?? serviceName ?? "Shërbimi")
        : (serviceName ?? "Shërbimi");
    if (key === "starts_at" || key === "ends_at")
      return (
        new Intl.DateTimeFormat("sq-AL", {
          dateStyle: "medium",
          timeStyle: "short",
          timeZone: timezone,
        }).format(new Date(String(value))) + ` (${timezone})`
      );
    return words[String(value)] ?? String(value);
  }
  return {
    title: `${action.endsWith("_create") ? "Krijo" : "Ndrysho"} ${names[action.split("_")[0]]}`,
    ...(action === "agent_update" ? { agentConfiguration: { agentId: String(before?.id ?? ""), active: typeof before?.is_active === "boolean" ? before.is_active : null } } : {}),
    subject: String(
      before?.name ??
        before?.title ??
        before?.customer_name ??
        after.name ??
        after.title ??
        after.customer_name ??
        "",
    ),
    fields: Object.entries(after)
      .filter(
        ([k, v]) =>
          labels[k] && JSON.stringify(v) !== JSON.stringify(before?.[k]),
      )
      .map(([k, v]) => ({
        label: labels[k],
        before: display(k, before?.[k], true),
        after: display(k, v),
      })),
    ...(action === "agent_update" ? { notice: `${before?.is_active === false
      ? "Agjenti i klientëve është joaktiv. Konfirmimi ndryshon vetëm udhëzimet; ato nuk përdoren derisa ta aktivizosh veçmas te Agjentët."
      : before?.is_active === true
        ? "Agjenti i klientëve është aktiv. Konfirmimi ndryshon vetëm udhëzimet; pas ruajtjes verifikohet nëse ato janë ende konfigurimi aktiv për përgjigjet e reja."
        : "Statusi i agjentit nuk u verifikua. Konfirmimi ndryshon vetëm udhëzimet, jo aktivizimin."} ${instructionGuidanceNotice}` } : {}),
    ...(action === "product_create" || action === "service_create"
      ? {
          notice:
            "Krijohet si joaktiv. Mund ta aktivizosh pasi të kontrollosh konfigurimin.",
        }
      : {}),
  };
}
