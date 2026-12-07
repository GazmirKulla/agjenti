import { runFindings } from "@/lib/business-assistant/attention-findings-service";
import { trackScheduledJob } from "@/lib/tracking/system-events";
export const maxDuration = 300;
async function runJob(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`)
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    return Response.json(await runFindings());
  } catch {
    return Response.json({ error: "Attention findings failed" }, { status: 503 });
  }
}

/** Daily: each business with discovery on is read once a week (the run is keyed by week); a failed week is retried once. */
export const GET = (request: Request) => trackScheduledJob("attention-findings", () => runJob(request));
