import { runActionOutcomes } from "@/lib/business-assistant/action-outcomes-service";
import { trackScheduledJob } from "@/lib/tracking/system-events";
export const maxDuration = 300;
async function runJob(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`)
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    return Response.json(await runActionOutcomes());
  } catch {
    return Response.json({ error: "Action outcomes failed" }, { status: 503 });
  }
}

/** Daily: the outcome of every executed proactive action still observed (28 days), from stored facts only (no model). */
export const GET = (request: Request) => trackScheduledJob("action-outcomes", () => runJob(request));
