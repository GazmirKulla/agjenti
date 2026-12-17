/** The scheduled runs (vercel.json), each one a folder under src/app/api/cron; the coverage test checks the list. */
export const scheduledJobs = {
  "account-deletions": "Fshirja e llogarive", "action-outcomes": "Matja e rezultateve të veprimeve", "attention-findings": "Zbulimet javore nga bisedat", "attention-reasoning": "Leximi automatik i rasteve", "booking-reminders": "Kujtesat e rezervimeve", "business-attention": "Njoftimet për pronarët", "business-discovery": "Analiza e bizneseve (radha)", "knowledge-review": "Rishikimi i njohurive të Agjentit", "learning-reflection": "Reflektimi javor mbi përvojën (faza 6)",
  campaigns: "Fushatat (radha)", "capability-health": "Matja ditore e shëndetit", "conversation-training": "Importi i bisedave (radha)",
  "courier-tracking": "Gjurmimi i dërgesave te korrieri",
  "live-sources": "Leximi i burimeve të gjalla",
  "mobile-notifications": "Njoftimet në celular", "participant-avatars": "Fotot e kontakteve", "prospect-scans": "Leximi i profileve të klientëve",
  "refresh-instagram-tokens": "Rifreskimi i token-ave të Instagram", "source-refresh": "Rifreskimi javor i burimeve", "workflow-inbound": "Radha e proceseve",
} as const;
/** Hours between two expected completed runs of each job: its schedule in vercel.json (a test keeps them equal). A
 * successful run is recorded at most once an hour, so the per-minute queue is expected hourly. The jobs pg_cron runs
 * more often than vercel.json (supabase/operations/*-schedule.sql) are listed in pgCronJobs. attention-reasoning runs hourly as a Coolify task, like the daily jobs. */
export const pgCronJobs: readonly (keyof typeof scheduledJobs)[] = ["workflow-inbound", "courier-tracking", "mobile-notifications"];
export const scheduledJobEveryHours: Record<keyof typeof scheduledJobs, number> = {
  "account-deletions": 24, "action-outcomes": 24, "attention-findings": 24, "attention-reasoning": 1, "booking-reminders": 24, "business-attention": 24, "business-discovery": 24, "knowledge-review": 24, "learning-reflection": 168, campaigns: 24,
  "capability-health": 24, "conversation-training": 24, "courier-tracking": 1, "live-sources": 24, "mobile-notifications": 1, "participant-avatars": 24,
  "prospect-scans": 24, "refresh-instagram-tokens": 24, "source-refresh": 168, "workflow-inbound": 1,
};
/** Margin after the period before a job counts as missed: a late start or a slow run is not a missed one. */
export const MISSED_MARGIN_HOURS = 3;
/** Jobs with no completed run within their period and margin, oldest gap first. A job that never completed is missed. */
export function missedScheduledJobs(lastCompleted: Partial<Record<string, string | null>>, now: number) {
  return (Object.keys(scheduledJobEveryHours) as (keyof typeof scheduledJobs)[])
    .map(job => ({ job, label: scheduledJobs[job], everyHours: scheduledJobEveryHours[job], last: lastCompleted[job] ?? null }))
    .filter(({ everyHours, last }) => !last || now - Date.parse(last) > (everyHours + MISSED_MARGIN_HOURS) * 3600_000)
    .sort((a, b) => (a.last ? Date.parse(a.last) : 0) - (b.last ? Date.parse(b.last) : 0));
}
export const scheduledJobCapability = (job: string) => `system.cron.${job.replace(/-/g, "_")}`;
