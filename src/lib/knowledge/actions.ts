"use server";
import { revalidatePath } from "next/cache";
import { manualCommandActor } from "@/lib/actions/command-actor";
import { createKnowledgeEntry as create, saveKnowledgeEntry as save } from "./commands";
import { checkKnowledgeWrites, writeCheckNotice } from "./write-check";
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

/**
 * Before the knowledge form's Ruaj: the text is compared with the active knowledge, as the Assistant's change is before
 * Konfirmo. Reads only; the owner then saves anyway or edits the text. An entry switched off is not checked.
 */
export async function checkKnowledgeDraft(slug: string, draft: { id?: string; updatedAt?: string; title: string; body: string; active: boolean }) {
  let actor;
  try { actor = await manualCommandActor(slug); }
  catch (error) { return { error: (error as Error).message }; }
  const title = typeof draft?.title === "string" ? draft.title.trim() : "", body = typeof draft?.body === "string" ? draft.body.trim() : "";
  if (!title || !body || title.length > 8000 || body.length > 8000) return { error: "Plotëso titullin dhe përmbajtjen e njohurisë (deri në 8000 karaktere)." };
  const check = await checkKnowledgeWrites(actor.business.id, [{ type: "knowledge.save", ...(draft.id ? { id: draft.id, expected: draft.updatedAt ?? "" } : {}), title, body, is_active: draft.active !== false }]);
  return { status: check.status, lines: check.lines, notice: writeCheckNotice(check) };
}
