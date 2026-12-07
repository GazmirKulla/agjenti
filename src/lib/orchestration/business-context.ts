import { createHash } from "node:crypto";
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
export async function readBusinessContext(db: SupabaseClient, businessId: string, input: SourcesInput & {
  /** The text the catalog and knowledge are ranked against (the message, or the customer's latest lines). */
  focus: string;
  /** Until when the ranking may ask a model, decided once the reads are back. */
  rankingDeadline: () => number;
}) {
  const sources = await readBusinessSources(db, businessId, input);
  return rankBusinessContext(sources, input.focus, input.rankingDeadline());
}
export type BusinessContext = Awaited<ReturnType<typeof readBusinessContext>>;

type SourcesInput = {
  modules: string[] | null;
  pins?: Pin[];
  contact?: Parameters<typeof readAgentContact>[1];
  /** Chat Lab and training tests: proposed knowledge and configuration on top of the stored ones. */
  trainingPreview?: TrainingPreview;
  configurationPreview?: AgentConfigurationPreview;
};

/**
 * The reads alone, without ranking (which may ask a model): every record the context can be chosen from. A reader
 * that keeps what it built from them (the owner's case reading) compares businessSourcesVersion before ranking again.
 */
export async function readBusinessSources(db: SupabaseClient, businessId: string, input: SourcesInput) {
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
  return { agent: input.configurationPreview ?? agentRead.data, grounding, process: journey.process, profileMemory,
    business: businessRead.error || !businessRead.data ? null : businessRead.data, pins };
}
export type BusinessSources = Awaited<ReturnType<typeof readBusinessSources>>;

/**
 * A digest of everything the context can be built from: the agent's configuration, every catalog and knowledge
 * record read, the process and the profile. Any change to one of them changes it; the read times do not.
 */
export function businessSourcesVersion(sources: BusinessSources) {
  const { grounding, ...rest } = sources;
  const records = (read: { status: string; total: number | null; records: unknown[] }) => ({ status: read.status, total: read.total, records: read.records });
  return createHash("sha256").update(JSON.stringify({ ...rest,
    grounding: { products: records(grounding.products), services: records(grounding.services), knowledge: records(grounding.knowledge) } })).digest("hex");
}

/** The context ranked for one focus: what the customer agent's turn and the owner's case reading are given. */
export async function rankBusinessContext(sources: BusinessSources, focus: string, deadline: number) {
  const { agent, grounding, business, pins } = sources;
  const ranked = await processGroundingContext(grounding, focus, deadline, {
    productIds: pins.filter(pin => pin.kind === "product").map(pin => pin.id),
    serviceIds: pins.filter(pin => pin.kind === "service").map(pin => pin.id),
  });
  return {
    agent, configuration: configurationRead(agent), grounding, sources: ranked, profileMemory: sources.profileMemory,
    instructions: agent?.instructions ?? "", communication: agent?.communication,
    businessProcess: businessProcessContext(sources.process),
    profile: business ? agentProfileContext(readProfile(business.public_profile), business.name, business.timezone ?? null) : undefined,
    /** For the owner's test trace: which profile sections were read, or that the read failed. */
    profileRead: { status: business ? "complete" as const : "unavailable" as const, sections: business ? statedSections(readProfile(business.public_profile)) : [] },
    timezone: business?.timezone ?? null,
  };
}
