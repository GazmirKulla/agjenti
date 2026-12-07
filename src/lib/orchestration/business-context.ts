import type { SupabaseClient } from "@supabase/supabase-js";
import { agentConfigurationColumns, configurationRead } from "@/lib/agents/configuration";
import { readBusinessGrounding } from "@/lib/agents/business-grounding";
import type { AgentConfigurationPreview } from "@/lib/agents/communication-configuration";
import { agentProfileContext, readProfile, statedSections } from "@/lib/business-profile/model";
import { applyTrainingPreview, type TrainingPreview } from "@/lib/conversation-training/preview";
import { readAgentContact } from "@/lib/conversations/profile";
import { businessProcessContext } from "@/lib/discovery/business-process";
import { loadBusinessProcess } from "@/lib/discovery/load-process";
import { processGroundingContext } from "./grounding-context";

type Pin = { kind: "product" | "service"; id: string };

/**
 * What the business has told its Agent, read the one way every reader of a conversation uses: the active agent's
 * instructions and communication policy, the catalog and knowledge ranked for this conversation, the business process,
 * the public profile (contacts, address, hours) and, for a verified channel identity, the contact the Inbox shows.
 * The customer agent's turn (orchestration/conversation.ts) and the owner's case reading (Phase 2A) both read it here,
 * so the owner's view of a conversation rests on the same facts as the Agent's answer in it.
 * `db` is the caller's tenant-scoped client: the service client for the Agent, the owner's own client for the owner.
 */
export async function readBusinessContext(db: SupabaseClient, businessId: string, input: {
  modules: string[] | null;
  /** The text the catalog and knowledge are ranked against (the message, or the customer's latest lines). */
  focus: string;
  /** Until when the ranking may ask a model, decided once the reads are back. */
  rankingDeadline: () => number;
  pins?: Pin[];
  contact?: Parameters<typeof readAgentContact>[1];
  /** Chat Lab and training tests: proposed knowledge and configuration on top of the stored ones. */
  trainingPreview?: TrainingPreview;
  configurationPreview?: AgentConfigurationPreview;
}) {
  const pins = input.pins ?? [];
  const [agentRead, grounding, journey, profileMemory, businessRead] = await Promise.all([
    db.from("ai_agents").select(agentConfigurationColumns).eq("business_id", businessId).eq("is_active", true).maybeSingle(),
    readBusinessGrounding(db, businessId, input.modules, pins),
    loadBusinessProcess(businessId),
    input.contact ? readAgentContact(businessId, input.contact) : Promise.resolve(undefined),
    db.from("businesses").select("name,timezone,public_profile").eq("id", businessId).maybeSingle(),
  ]);
  if (input.trainingPreview && input.trainingPreview.businessId === businessId) applyTrainingPreview(grounding, input.trainingPreview);
  if (agentRead.error) throw new Error("process_configuration_unavailable");
  const agent = input.configurationPreview ?? agentRead.data;
  const sources = await processGroundingContext(grounding, input.focus, input.rankingDeadline(), {
    productIds: pins.filter(pin => pin.kind === "product").map(pin => pin.id),
    serviceIds: pins.filter(pin => pin.kind === "service").map(pin => pin.id),
  });
  const business = businessRead.error || !businessRead.data ? null : businessRead.data;
  return {
    agent, configuration: configurationRead(agent), grounding, sources, profileMemory,
    instructions: agent?.instructions ?? "", communication: agent?.communication,
    businessProcess: businessProcessContext(journey.process),
    profile: business ? agentProfileContext(readProfile(business.public_profile), business.name, business.timezone ?? null) : undefined,
    /** For the owner's test trace: which profile sections were read, or that the read failed. */
    profileRead: { status: business ? "complete" as const : "unavailable" as const, sections: business ? statedSections(readProfile(business.public_profile)) : [] },
    timezone: business?.timezone ?? null,
  };
}
export type BusinessContext = Awaited<ReturnType<typeof readBusinessContext>>;
