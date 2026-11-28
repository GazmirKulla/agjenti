"use server";
import { revalidatePath } from "next/cache";
import { manualCommandActor } from "@/lib/actions/command-actor";
import { createKnowledgeEntry as create, saveKnowledgeEntry as save } from "./commands";
export async function saveKnowledgeEntry(slug: string, formData: FormData) {
  let actor;
  try { actor = await manualCommandActor(slug); }
  catch (error) { return { error: (error as Error).message }; }
  const result = await save(actor, formData);
  // Let the calling boundary distinguish cache failures after an acknowledged write.
  if (result.error) return result;
  revalidatePath(`/b/${actor.business.slug}`, "layout");
  return { ...result, next: { href: `/b/${actor.business.slug}/agents/test?knowledge=${String(formData.get("id") ?? "")}`, label: "Provo Agjentin me këtë njohuri" } };
}

/** Mëso Agjentin → Shto njohuri: a new entry, in use at once, as one versioned change. */
export async function addKnowledgeEntry(slug: string, formData: FormData) {
  let actor;
  try { actor = await manualCommandActor(slug); }
  catch (error) { return { error: (error as Error).message }; }
  const result = await create(actor, formData);
  if (result.error) return result;
  revalidatePath(`/b/${actor.business.slug}`, "layout");
  return result;
}
