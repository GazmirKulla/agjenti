import { decryptSecret } from "@/lib/crypto/tokens";
import type { ReadDataSession } from "./read-data";
import { withOutcome } from "@/lib/actions/operations/outcome";
import type { PublicationApproval } from "@/lib/workflows/visual/publication-types";
import type { SimulationBinding } from "@/lib/workflows/visual/simulation-types";
import type { AutomationProposal } from "./automation-proposal";
import { AssistantError } from "./assistant-error";
import { withFailureKind } from "./failure-kind";
import { moduleFor, type Action, type Row } from "./model";
import type { TurnTiming } from "./turn-timing";

export type Access = {
  /** Request-scoped user JWT for RLS reads; never persisted or included in model input. */
  accessToken?: string;
  userId: string;
  businessId: string;
  modules: string[];
  catalogSource: string;
  /** The owner's own request and the business slug it named, set by the route: the readers authorize through them with
   * the panel's own checks (readers.ts). Request-scoped; never persisted or included in model input. */
  session?: { slug: string; request: Request; timing?: TurnTiming;
    /** Progressive Verified Data (read-data.ts): this request's switch, language, transport counts and stream writer. */
    data?: ReadDataSession;
    /** T0 (planner-stream.ts, ASSISTANT_PLANNER_STREAM): the planner's model request is received as a stream. Internal only. */
    plannerStream?: boolean };
};
/** The confirmation the Assistant encrypts into a token for the owner; it opens only for the same user and business before it expires. */
export type Ticket = {
  publicationApproval?: PublicationApproval;
  simulation?: SimulationBinding;
  automation?: AutomationProposal;
  purpose: "business-assistant-v1";
  userId: string;
  businessId: string;
  expires: number;
  action: Action;
  id: string;
  before: Row | null;
  values: Row;
  serviceVersion?: { id: string; updatedAt: string };
};
export function assertEnabled(access: Access, action: Action) {
  if (action === "automation_plan") throw new AssistantError("Plani është vetëm për shqyrtim; nuk është konfirmim për ekzekutim.");
  if (action === "clarify" || action === "configuration_apply" || action.startsWith("operation")) return; // Configuration validates each step's module server-side.
  // Business restrictions, checked before anything is prepared or written: nothing changed.
  if (!access.modules.includes(moduleFor(action)))
    throw withOutcome(withFailureKind(new AssistantError(
      "Ky funksion nuk është aktiv në hapësirën e biznesit.",
    ), "restriction", "module_off"), "failed");
  if (action.startsWith("product_") && access.catalogSource === "external")
    throw withOutcome(withFailureKind(new AssistantError(
      "Ky katalog menaxhohet nga burimi i jashtëm. Ndrysho produktin atje.",
    ), "restriction", "external_catalog"), "failed");
}
export function openTicket(token: string, access: Access): Ticket {
  let t: Ticket;
  try {
    t = JSON.parse(decryptSecret(token));
  } catch {
    throw withOutcome(new AssistantError(
      "Konfirmimi nuk është i vlefshëm. Përgatite kërkesën përsëri.",
    ), "failed");
  }
  if (
    t.purpose !== "business-assistant-v1" ||
    t.userId !== access.userId ||
    t.businessId !== access.businessId ||
    !Number.isFinite(t.expires) ||
    t.expires <= Date.now()
  )
    throw withOutcome(new AssistantError(
      "Konfirmimi ka skaduar ose i përket një hapësire tjetër. Përgatite kërkesën përsëri.",
      t.action === "workflow_publish" && t.userId === access.userId && t.businessId === access.businessId
        ? { mode: "assistant_strict", result: "BLOCKED", status: "stale_proposal", canPublish: false, canRequestApproval: false,
          baseRevision: Number.isInteger(t.before?.revision) ? Number(t.before?.revision) : 0, candidateGraphHash: null,
          findings: [{ code: "expired_approval", message: "Miratimi ka skaduar. Përgatite dhe kontrollo propozimin përsëri." }] }
        : undefined,
    ), Number.isFinite(t.expires) && t.expires <= Date.now() ? "expired" : "failed");
  try { assertEnabled(access, t.action); } catch (error) { throw withOutcome(error, "failed"); }
  return t;
}
