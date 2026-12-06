"use server";
import { revalidatePath } from "next/cache";
import { getSessionUser, isPlatformAdmin } from "@/lib/tenant/access";
import { createServiceSupabase } from "@/lib/supabase/service";
import { TASK_TITLE_MAX } from "./tasks";

type Result = { error?: string; success?: string };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function admin() {
  const user = await getSessionUser();
  return user && await isPlatformAdmin(user.id) ? user : null;
}

/** Adds a task to Platform Admin → Detyrat, not done. */
export async function addPlatformTask(form: FormData): Promise<Result> {
  const user = await admin();
  if (!user) return { error: "Kërkohet qasja e administratorit." };
  const title = String(form.get("title") ?? "").trim();
  if (!title) return { error: "Shkruaj detyrën." };
  if (title.length > TASK_TITLE_MAX) return { error: `Detyra mund të ketë deri në ${TASK_TITLE_MAX} karaktere.` };
  const { error } = await createServiceSupabase().from("platform_tasks").insert({ title, created_by: user.id });
  if (error) return { error: "Detyra nuk u ruajt. Provo përsëri." };
  revalidatePath("/admin/tasks");
  return { success: "Detyra u shtua." };
}

/** Marks a task done or not done. */
export async function setPlatformTaskDone(id: string, done: boolean): Promise<Result> {
  if (!await admin()) return { error: "Kërkohet qasja e administratorit." };
  if (!uuid.test(id) || typeof done !== "boolean") return { error: "Detyra nuk është e vlefshme." };
  const { data, error } = await createServiceSupabase().from("platform_tasks")
    .update({ done, done_at: done ? new Date().toISOString() : null }).eq("id", id).select("id").maybeSingle();
  if (error || !data) return { error: "Statusi nuk u ruajt. Rifresko faqen." };
  revalidatePath("/admin/tasks");
  return { success: done ? "U shënua e kryer." : "U rihap." };
}

/** Removes a task from the list. */
export async function deletePlatformTask(id: string): Promise<Result> {
  if (!await admin()) return { error: "Kërkohet qasja e administratorit." };
  if (!uuid.test(id)) return { error: "Detyra nuk është e vlefshme." };
  const { error } = await createServiceSupabase().from("platform_tasks").delete().eq("id", id);
  if (error) return { error: "Detyra nuk u fshi. Provo përsëri." };
  revalidatePath("/admin/tasks");
  return { success: "Detyra u fshi." };
}
