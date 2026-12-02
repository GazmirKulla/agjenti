"use server";
import { revalidatePath } from "next/cache";
import { getSessionUser, requireBusinessAccess } from "@/lib/tenant/access";
import { withAiUsage } from "@/lib/ai/usage";
import { applyInstructionSplit, currentSettings, loadReviewedAgent, proposeInstructionSplit, type ConflictChoice, type InstructionConflict,
  type InstructionFact, type InstructionRepeat } from "./instruction-facts";

type Proposal = { agentId: string; updatedAt: string; original: string; instructions: string; facts: InstructionFact[]; notes?: string[];
  repeats: InstructionRepeat[]; conflicts: InstructionConflict[] };

async function authorize(slug: string) {
  const user = await getSessionUser();
  if (!user) throw Error("Sesioni ka skaduar. Hyr përsëri.");
  const access = typeof slug === "string" && slug.length <= 150 ? await requireBusinessAccess(user.id, slug) : null;
  if (!access) throw Error("Nuk ke qasje në këtë biznes.");
  return { userId: user.id, business: access.business };
}

/** Finds the facts written into the agent's instructions, the statements that only repeat a setting or a platform
 * rule, and those that go against a setting. */
export async function checkInstructionFacts(slug: string): Promise<{ proposal: Proposal | null; notes: string[] } | { error: string }> {
  try {
    const { business } = await authorize(slug);
    const agent = await loadReviewedAgent(business.id);
    if (!agent?.instructions?.trim()) return { proposal: null, notes: [] };
    const current = await currentSettings(business.id, agent.communication);
    const split = await withAiUsage(business.id, () => proposeInstructionSplit(agent.instructions, current));
    const found = split.facts.length || split.repeats.length || split.conflicts.length;
    return { proposal: found ? { agentId: agent.id, updatedAt: agent.updated_at, original: agent.instructions, ...split } : null, notes: split.notes };
  } catch (error) { return { error: error instanceof Error ? error.message : "Kontrolli nuk u krye." }; }
}

/** Applies what the owner confirmed: facts to Knowledge, repeats out, and each conflict as chosen, as one version. */
export async function moveInstructionFacts(slug: string, proposal: { agentId: string; updatedAt: string; instructions: string; facts: InstructionFact[]; conflicts: ConflictChoice[] }): Promise<{ success: string } | { error: string }> {
  try {
    const { business, userId } = await authorize(slug);
    const result = await applyInstructionSplit(business.id, userId, proposal ?? {});
    revalidatePath(`/b/${business.slug}`, "layout");
    return { success: `${result.knowledge ? `${result.knowledge} njohuri u shtuan te Njohuritë. ` : ""}${result.message}` };
  } catch (error) { return { error: error instanceof Error ? error.message : "Ndryshimi nuk u ruajt." }; }
}
