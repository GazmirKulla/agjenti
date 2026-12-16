import { readOrderNumber } from "@/lib/orders/number";
import { createServiceSupabase } from "@/lib/supabase/service";
import { isIsolatedExecution, recordExternalAction } from "@/lib/runtime/execution-context";
import { loadProcessVersion, compileProcessVersion, readCheckoutFulfillment, readOptionalCustomerFields, withCustomerPolicy } from "./version-store";
import { TransitionError, type Instance } from "./contracts";
import { digest } from "./definition";
import { readOrderStock, readOrderTerms } from "./order-context";
import type { ToolAdapter, EffectResult } from "./execute";
import type { ProcessLease } from "./persistence";
import { agentOrderFiles } from "@/lib/orders/agent-photos";
import { staffRecordAfterApproval } from "./staff-records-read";
/** The basket's lines as the server wrote them into the order (JSON text of one object per item), or null for one product. */
function readLines(value: unknown): Record<string, import("./contracts").Value>[] | null {
  if (value === undefined) return null;
  try {
    const parsed = JSON.parse(String(value));
    return Array.isArray(parsed) && parsed.every(line => line && typeof line === "object" && !Array.isArray(line)) ? parsed : [];
  } catch { return []; }
}
export function orderAdapter(scope?: { businessId: string; conversationId: string; lease: ProcessLease; instance: (id: string) => Instance | undefined }): ToolAdapter {
  return { key: "order.create", version: 1,
    async execute(action, context): Promise<EffectResult> {
      if (isIsolatedExecution() || !scope || scope.businessId !== context.businessId || scope.conversationId !== context.conversationId) throw new TransitionError("effect_scope_mismatch");
      const instance = scope.instance(action.instanceId);
      // One product, or the basket's lines: each line is one of this conversation's items, read from its own instance.
      const lines = readLines(action.input.lines);
      if (!instance || (lines ? lines.length < 1 || typeof action.input.productId === "string" : typeof action.input.productId !== "string"))
        return { status: "failed", output: { code: "invalid_order_scope" } };
      const items = lines ? lines.map(line => ({ input: line, instance: typeof line.instanceId === "string" ? scope.instance(line.instanceId) : undefined }))
        : [{ input: action.input, instance }];
      if (items.some(item => !item.instance)) return { status: "failed", output: { code: "invalid_order_scope" } };
      try {
        const version = withCustomerPolicy(await loadProcessVersion(scope.businessId, instance.versionId), await readOptionalCustomerFields(scope.businessId), await readCheckoutFulfillment(scope.businessId));
        const definition = version ? compileProcessVersion(version).find(d => d.id === instance.definitionId) : undefined;
        const step = definition?.steps.find(s => s.id === action.stepId);
        if (!definition || definition.collection || definition.policyKey !== instance.policyKey || step?.kind !== "effect" || step.tool !== "order.create") return { status: "failed", output: { code: "order_definition_unavailable" } };
        const flow = version?.graph.version === 2 ? version.graph.flows.find(f => f.id === instance.definitionId) : undefined;
        for (const { input, instance: item } of items) {
          if (typeof input.productId !== "string" || !item!.productWorkflow || item!.productWorkflow.productId !== input.productId
            || item!.definitionId !== instance.definitionId || item!.versionId !== instance.versionId)
            return { status: "failed", output: { code: "product_dependency_unavailable" } };
          // An order is never taken through a workflow of the business: one pinned before that change stops here.
          if (item!.productWorkflow.versionId || item!.productWorkflow.workflowId)
            return { status: "failed", output: { code: "product_workflow_changed" } };
          if (flow?.productIds?.length && !flow.productIds.includes(input.productId)) return { status: "failed", output: { code: "product_outside_workflow" } };
          let chosen: Record<string, unknown> = {};
          try { chosen = typeof input.options === "string" ? JSON.parse(input.options) : {}; } catch { chosen = {}; }
          const current = await readOrderTerms(scope.businessId, input.productId, false, chosen && typeof chosen === "object" ? chosen : {}, input.quantity);
          if (digest(current) !== digest(Object.fromEntries(Object.keys(current).map(key => [key, input[key]])))) return { status: "failed", output: { code: "commercial_terms_changed" } };
          // Counted stock is checked by the server at the moment of the order, never by the model.
          const stock = await readOrderStock(scope.businessId, input.productId, chosen && typeof chosen === "object" ? chosen : {}, input.quantity);
          if (stock === "out") return { status: "failed", output: { code: "out_of_stock" } };
          // Some is left, but less than wanted: the staff answers for that quantity (staff hands the conversation over).
          if (stock === "short") return { status: "failed", output: { code: "quantity_above_stock", staff: true } };
          if (stock === "unverified") return { status: "failed", output: { code: "order_configuration_unverified" } };
        }
      } catch (error) {
        // A product the owner keeps for information only is a business decision, not an unverified configuration.
        return { status: "failed", output: { code: error instanceof TransitionError && error.code === "product_information_only" ? error.code : "order_configuration_unverified" } };
      }
      // The photos the customer sent to each item's photo questions go with that item; one that cannot be read stops the order.
      let files: Record<string, unknown> | null = null;
      for (const item of items) {
        const photos = await agentOrderFiles(scope.businessId, scope.conversationId, item.instance!).catch(() => ({ error: "photo_unavailable" as const }));
        if ("error" in photos) return { status: "failed", output: { code: photos.error } };
        if (!photos.files) continue;
        if (!lines) files = photos.files;
        else files = { ...(files ?? {}), [item.instance!.id]: photos.files };
      }
      // A person may have recorded this order by hand since the customer approved the review: never a second one.
      const staffCode = await staffRecordAfterApproval(scope.businessId, scope.conversationId, action);
      if (staffCode) return { status: "failed", output: { code: staffCode } };
      if (context.signal.aborted) return { status: "failed", output: { code: "dispatch_cancelled" } };
      const result = await createServiceSupabase().rpc("submit_process_order", { p_business: scope.businessId, p_conversation: scope.conversationId,
        p_revision: context.revision, p_action: action.id, p_user: null, p_job: scope.lease.jobId, p_token: scope.lease.leaseToken, p_files: files });
      if (result.error) throw new Error(result.error.message); // An uncertain response cannot authorize another dispatch.
      const receipt = result.data;
      if (!receipt || receipt.dispatch !== false || typeof receipt.status !== "string") throw new Error("invalid_order_receipt");
      const orderNumber = typeof receipt.orderId === "string" ? await readOrderNumber(scope.businessId, receipt.orderId) : null;
      return { status: "succeeded", output: { submissionStatus: receipt.status, ...(typeof receipt.orderId === "string" ? { orderId: receipt.orderId } : {}),
        ...(orderNumber !== null ? { orderNumber } : {}),
        localOrderCreated: receipt.status === "local_only", externalOrderSent: false } };
    },
    async reconcile(action, context): Promise<EffectResult | null> {
      if (isIsolatedExecution() || !scope || scope.businessId !== context.businessId || scope.conversationId !== context.conversationId) return null;
      const { data, error } = await createServiceSupabase().from("order_submissions").select("order_id,status,confirmation")
        .eq("business_id", scope.businessId).eq("conversation_id", scope.conversationId).eq("confirmation_id", action.id).maybeSingle();
      if (error) return null;
      if (!data) {
        const review = await createServiceSupabase().from("process_order_reviews").select("confirmation")
          .eq("business_id", scope.businessId).eq("conversation_id", scope.conversationId).eq("action_id", action.id).maybeSingle();
        if (review.error || review.data?.confirmation?.inputDigest !== action.inputDigest
          || digest(review.data.confirmation.approval) !== digest(action.approval)) return null;
        return { status: "succeeded", output: { submissionStatus: "awaiting_staff", localOrderCreated: false, externalOrderSent: false } };
      }
      if (data.confirmation?.inputDigest !== action.inputDigest) return null;
      const orderNumber = await readOrderNumber(scope.businessId, data.order_id);
      return { status: "succeeded", output: { orderId: data.order_id, ...(orderNumber !== null ? { orderNumber } : {}), submissionStatus: data.status, localOrderCreated: true, externalOrderSent: data.status === "accepted" } };
    },
    async simulate() { recordExternalAction({ kind: "order.create", disposition: "SIMULATED", detail: "no_order_created_or_sent" }); return { status: "simulated", localOrderCreated: false, externalOrderSent: false }; },
  };
}
