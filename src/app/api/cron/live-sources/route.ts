import { refreshLiveSources } from "@/lib/knowledge/live-source";
import { trackScheduledJob } from "@/lib/tracking/system-events";
export const maxDuration = 60;

/**
 * Reads again the live sources of knowledge that are due (missing, for a new address, or older than their age).
 * Each read is recorded per source; a page that fails keeps its last good text and is tried again later.
 */
async function runJob(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`)
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  const result = await refreshLiveSources(25);
  return Response.json(result);
}

/** Each run is recorded in Shëndeti i Agjentit: how it ended and, when it failed, why. */
export const GET = (request: Request) => trackScheduledJob("live-sources", () => runJob(request));
