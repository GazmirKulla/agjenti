import { runLearningReflections } from "@/lib/business-assistant/learning-service";
import { trackScheduledJob } from "@/lib/tracking/system-events";
export const maxDuration = 300;
async function runJob(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`)
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    return Response.json(await runLearningReflections());
  } catch {
    return Response.json({ error: "Learning reflection failed" }, { status: 503 });
  }
}

/** Weekly: one bounded reflection per business with learning_reflection on (off by default); skipped without a model call when nothing changed. */
export const GET = (request: Request) => trackScheduledJob("learning-reflection", () => runJob(request));
