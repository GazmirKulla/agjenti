"use server";
import { revalidatePath } from "next/cache";
import { manualCommandActor } from "@/lib/actions/command-actor";
import { ConfigurationError, saveConfiguration } from "@/lib/agent-configuration/service";
import { sourcesState } from "@/lib/discovery/sources-step";
import { reorganizeRequests, reviewAgentKnowledge, ReviewUnavailable } from "./reorganize-review";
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
export async function reviewKnowledgeAction(slug: string) {
  let actor;
  try { actor = await manualCommandActor(slug); } catch (error) { return { error: (error as Error).message }; }
  try {
    const pending = await sourcesState(actor.business.id).then(state => state.review?.knowledge.map(item => item.id) ?? []);
    return { review: await reviewAgentKnowledge(actor.business.id, pending) };
  } catch (error) {
    return { error: error instanceof ReviewUnavailable ? "Rishikimi nuk u krye (AI nuk u përgjigj). Asgjë nuk ndryshoi; provo përsëri." : (error as Error).message };
  }
}

/** → Zbato: the chosen items as one versioned change; a version that changed in the meantime asks for a new review. */
export async function applyReorganizeAction(slug: string, choices: unknown, requestId: string) {
  let actor;
  try { actor = await manualCommandActor(slug); } catch (error) { return { error: (error as Error).message }; }
  let requests;
  try { requests = reorganizeRequests(choices); } catch (error) { return { error: (error as Error).message }; }
  try {
    const receipt = await saveConfiguration(actor.business.id, actor.userId, requests, "owner", /^[0-9a-f-]{36}$/i.test(requestId) ? requestId : undefined);
    revalidatePath(`/b/${actor.business.slug}`, "layout");
    return { success: receipt.created ? `U zbatua si një version (${receipt.lines.length} ${receipt.lines.length === 1 ? "ndryshim" : "ndryshime"}). Mund ta kthesh te Historiku i ndryshimeve.` : "Nuk kishte asgjë për të ndryshuar." };
  } catch (error) {
    if (error instanceof ConfigurationError && error.code === "stale") return { error: "Të dhënat ndryshuan ndërkohë. Rishiko përsëri para se të zbatosh.", stale: true };
    return { error: error instanceof ConfigurationError ? error.message : "Ndryshimet nuk u zbatuan. Asgjë nuk ndryshoi." };
  }
}
