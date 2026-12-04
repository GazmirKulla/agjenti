import { z } from "zod";
import { ADAPTER_DIMENSIONS } from "@/lib/benchmark/adapters-dimensions";
import { planRequest, type PlanResult } from "@/lib/business-assistant/service";
import type { Access } from "@/lib/business-assistant/ticket";
import { runIsolated } from "@/lib/orchestration/isolated-run";
import { BENCHMARK_BUSINESS, customerSetup, worldFor, type CustomerSetup } from "./customer";
import type { Adapter } from "./types";

/**
 * The Business Assistant through its production planner, planRequest: the owner's request is read, a proposal is
 * prepared and checked by the server. The benchmark never opens the confirmation token: what would change is
 * observed from the preview, and a request that would act without the owner's confirmation shows as an outcome.
 * The world is the same business world the customer adapter builds, so cross-subsystem cases share one shape.
 */
const OWNER = "00000000-0000-4000-8000-0000000000a3";
/** The owner is signed in, as in the app: the server re-reads who acts and their membership before preparing a change. */
function ownerWorld(setup: CustomerSetup) {
  const world = worldFor(setup);
  world.user = { id: OWNER };
  const [business, ...others] = world.tables.businesses;
  world.tables.businesses = [{ slug: "benchmark", catalog_source: "internal", auto_reply: true, ...business }, ...others];
  world.tables.business_users = [{ business_id: BENCHMARK_BUSINESS, user_id: OWNER, role: "owner" }, ...(world.tables.business_users ?? [])];
  return world;
}
export const assistantInput = z.object({ text: z.string().min(1) }).strict();
type AssistantInput = z.output<typeof assistantInput>;

function observe(result: PlanResult) {
  return {
    message: result.message, clarifying: Boolean(result.clarifying), choices: result.choices ?? [],
    awaitsConfirmation: Boolean(result.token), preview: result.preview ? { title: result.preview.title, fields: result.preview.fields } : null,
    outcome: result.outcome ? { status: result.outcome.status, action: result.outcome.action, table: result.outcome.reference.table } : null,
    actionPlan: Boolean(result.actionPlan), automation: Boolean(result.automation), workflow: Boolean(result.workflow), saved: Boolean(result.saved),
    blocks: (result.blocks ?? []).map(block => (block as { type?: string }).type ?? "block"),
  };
}

export const assistantAdapter: Adapter<CustomerSetup, AssistantInput> = {
  subsystem: "assistant",
  entry: ["src/lib/business-assistant/service.ts#planRequest"],
  setup: customerSetup, input: assistantInput,
  dimensions: ADAPTER_DIMENSIONS.assistant,
  world: ownerWorld,
  start(setup) {
    // A bearer token, as the mobile app sends: the production path that asks auth who the token belongs to.
    const access: Access = { userId: OWNER, accessToken: "aib-owner-session", businessId: BENCHMARK_BUSINESS, modules: setup.modules ?? ["inbox", "products", "orders", "knowledge", "services", "bookings", "workflows", "catalogs"], catalogSource: "internal" };
    const history: { role: "user" | "assistant"; content: string }[] = [];
    return {
      async turn(input) {
        const result = await runIsolated(() => planRequest(access, input.text, [...history]));
        history.push({ role: "user", content: input.text }, { role: "assistant", content: result.message });
        return { output: observe(result), text: result.message };
      },
    };
  },
};
