import { createServiceSupabase } from "@/lib/supabase/service";

/** One incoming task of the platform team, done or not (Platform Admin → Detyrat). */
export type PlatformTask = { id: string; title: string; done: boolean; done_at: string | null; created_at: string };
export const TASK_TITLE_MAX = 500;

/** Open tasks first, each group oldest first. Null when the list could not be read. */
export async function loadPlatformTasks(): Promise<PlatformTask[] | null> {
  const { data, error } = await createServiceSupabase().from("platform_tasks")
    .select("id,title,done,done_at,created_at").order("done").order("created_at").limit(500);
  return error ? null : (data ?? []) as PlatformTask[];
}
