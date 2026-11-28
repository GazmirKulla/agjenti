"use server";
import { manualCommandActor } from "@/lib/actions/command-actor";
import { compareProposal, CompareUnavailable, ProposalMissing, TestMessageInvalid, testProposal } from "./proposal-compare";

const missing = "Ky propozim nuk pret më shqyrtim (u vendos ose ndryshoi). Rifresko faqen.";

/** Mëso Agjentin → Për shqyrtim → Krahaso: the active knowledge on the same topic. Changes nothing. */
export async function compareSourceProposal(slug: string, id: string) {
  let actor;
  try { actor = await manualCommandActor(slug); } catch (error) { return { error: (error as Error).message }; }
  try { return { comparison: await compareProposal(actor.business.id, id) }; }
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
