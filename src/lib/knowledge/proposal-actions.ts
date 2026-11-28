"use server";
import { revalidatePath } from "next/cache";
import { manualCommandActor } from "@/lib/actions/command-actor";
import { applyConfiguration, ConfigurationError, currentConfigurationRevision, prepareConfiguration } from "@/lib/agent-configuration/service";
import { createServiceSupabase } from "@/lib/supabase/service";
import { isUuid } from "@/lib/agents/training/model";
import { reorganizeRequests, reviewAgentKnowledge, ReviewStale, ReviewUnavailable, type LessonTarget } from "./reorganize-review";
import { compareProposal, CompareUnavailable, ProposalMissing, TestMessageInvalid, testProposal } from "./proposal-compare";

const missing = "Ky propozim nuk pret më shqyrtim (u vendos ose ndryshoi). Rifresko faqen.";

/** Mëso Agjentin → Për shqyrtim → Krahaso: the active knowledge on the same topic. Changes nothing. */
export async function compareSourceProposal(slug: string, id: string, edit?: { title: string; body: string }) {
  let actor;
  try { actor = await manualCommandActor(slug); } catch (error) { return { error: (error as Error).message }; }
  try { return { comparison: await compareProposal(actor.business.id, id, edit) }; }
  catch (error) {
    if (error instanceof ProposalMissing) return { error: missing };
    return { error: error instanceof CompareUnavailable ? "Krahasimi nuk u krye (AI nuk u përgjigj). Asgjë nuk ndryshoi; provo përsëri." : (error as Error).message };
  }
}

/** → Provo: the same customer message answered as now and with the proposal in use. Nothing is saved or sent. */
export async function testSourceProposal(slug: string, id: string, replaces: string[], message: string, edit?: { title: string; body: string }) {
  let actor;
  try { actor = await manualCommandActor(slug); } catch (error) { return { error: (error as Error).message }; }
  if (!Array.isArray(replaces) || replaces.length > 20 || replaces.some(item => typeof item !== "string" || !/^[0-9a-f-]{36}$/i.test(item)))
    return { error: "Zgjedhja nuk është e vlefshme." };
  try { return { test: await testProposal(actor.business.id, actor.userId, id, replaces, message, edit) }; }
  catch (error) {
    if (error instanceof ProposalMissing) return { error: missing };
    return { error: error instanceof TestMessageInvalid ? error.message : "Prova nuk u krye. Asgjë nuk ndryshoi; provo përsëri." };
  }
}

/** → Rishiko dhe riorganizo: a reviewed plan over everything the agent reads. Changes nothing. */
export async function reviewKnowledgeAction(slug: string, page = 0) {
  let actor;
  try { actor = await manualCommandActor(slug); } catch (error) { return { error: (error as Error).message }; }
  try {
    const businessId = actor.business.id;
    const baseRevision = await currentConfigurationRevision(businessId);
    const { data: jobs, error } = await createServiceSupabase().from("business_discovery_jobs")
      .select("ids:checkpoint->review->knowledgeIds").eq("business_id", businessId)
      .eq("status", "completed").eq("checkpoint->review->>status", "pending");
    if (error) return { error: "Propozimet në pritje nuk u lexuan. Provo përsëri." };
    const pending = (jobs ?? []).flatMap(job => Array.isArray(job.ids) ? job.ids.filter(isUuid) : []);
    const review = await reviewAgentKnowledge(businessId, pending, page);
    return { review: { ...review, baseRevision } };
  } catch (error) {
    return { error: error instanceof ReviewUnavailable ? "Rishikimi nuk u krye (AI nuk u përgjigj). Asgjë nuk ndryshoi; provo përsëri." : (error as Error).message };
  }
}

/** → Zbato: the chosen items as one versioned change; a version that changed in the meantime asks for a new review. */
export async function applyReorganizeAction(slug: string, choices: unknown, requestId: string, baseRevision: number) {
  let actor;
  try { actor = await manualCommandActor(slug); } catch (error) { return { error: (error as Error).message }; }
  try {
    if (!Array.isArray(choices) || !choices.length || choices.length > 20 || !isUuid(requestId) || !Number.isSafeInteger(baseRevision) || baseRevision < 0) return { error: "Zgjedhja nuk është e vlefshme." };
    const lessonIds = choices.filter(choice => choice?.kind === "lesson").map(choice => choice.id).filter(isUuid);
    let lessons: LessonTarget[] = [];
    if (lessonIds.length) {
      const { data, error } = await createServiceSupabase().from("agent_training_memories")
        .select("id,kind,is_active,revision,workflow_id,step_key,visual_flow_id,visual_node_id")
        .eq("business_id", actor.business.id).in("id", lessonIds);
      if (error) return { error: "Mësimet nuk u lexuan. Provo përsëri." };
      lessons = (data ?? []) as LessonTarget[];
    }
    const requests = reorganizeRequests(choices, lessons);
    const prepared = await prepareConfiguration(actor.business.id, requests);
    if (prepared.baseRevision !== baseRevision) throw new ReviewStale();
    const receipt = await applyConfiguration(actor.business.id, actor.userId, prepared, requestId, "owner");
    revalidatePath(`/b/${actor.business.slug}`, "layout");
    return { success: receipt.created ? `U zbatua si një version (${receipt.lines.length} ${receipt.lines.length === 1 ? "ndryshim" : "ndryshime"}). Mund ta kthesh te Historiku i ndryshimeve.` : "Nuk kishte asgjë për të ndryshuar." };
  } catch (error) {
    if (error instanceof ReviewStale || error instanceof ConfigurationError && (error.code === "stale" || error.code === "missing")) return { error: "Të dhënat ndryshuan ndërkohë. Rishiko përsëri para se të zbatosh.", stale: true };
    return { error: error instanceof Error ? error.message : "Ndryshimet nuk u zbatuan. Asgjë nuk ndryshoi." };
  }
}
