import { createServiceSupabase } from "@/lib/supabase/service";
import { businessProvisionAdapter } from "./business-provision";
import { usesTool, type DomainSetup, type TurnDomain } from "./turn-domains";

/** Creating a business from a conversation: allowed only by the server's permission and only from a process in force. */
export function businessProvisionDomain({ businessId, definitions, current }: DomainSetup): TurnDomain {
  return {
    tools: async () => {
      if (!usesTool(definitions, "business.provision")) return [];
      const permission = await createServiceSupabase().rpc("can_execute_business_action", { p_business: businessId, p_user: null, p_action: "business.provision", p_automated: true });
      return [{ key: "business.provision", version: 1, effect: "write", approval: "required", allowed: !permission.error && permission.data === true && !!current,
        inputs: [{ key: "name", type: "text", required: true, min: 2, max: 120 }, { key: "email", type: "email", required: true }, { key: "description", type: "text", required: false, max: 2000 }] }];
    },
    adapters: scope => [businessProvisionAdapter(scope && { businessId: scope.businessId, conversationId: scope.conversationId, lease: scope.lease,
      versionForInstance: id => scope.instance(id)?.versionId })],
  };
}
