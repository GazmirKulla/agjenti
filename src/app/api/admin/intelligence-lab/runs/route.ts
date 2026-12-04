import { NextResponse } from "next/server";
import { loadDataset } from "@/lib/benchmark/dataset";
import { recountRun } from "@/lib/benchmark/recount";
import { parseRunResult } from "@/lib/benchmark/run";
import { buildScorecard } from "@/lib/benchmark/scorecard";
import { BenchmarkStorageUnavailable, markRunRequest, storeRun } from "@/lib/benchmark/store";
import { getSessionUser, isPlatformAdmin } from "@/lib/tenant/access";

const MAX_BYTES = 30 * 1024 * 1024;

/**
 * Stores a run the benchmark command line wrote (run.json). The file is validated; every deterministic check is
 * evaluated again from its observations against the repository's scenarios, and the scorecard is rebuilt from that.
 * The gate result is kept as the command line reported it.
 */
export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user || !(await isPlatformAdmin(user.id))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BYTES) return NextResponse.json({ error: "Skedari është më i madh se 30 MB." }, { status: 413 });
  const body = await request.json().catch(() => null) as { run?: unknown; gateFailures?: unknown; requestId?: unknown } | null;
  let run;
  try { run = parseRunResult(body?.run); }
  catch { return NextResponse.json({ error: "Skedari nuk është një run.json i vlefshëm i benchmark-ut." }, { status: 400 }); }
  const gate = Array.isArray(body?.gateFailures) ? body.gateFailures.filter((g): g is string => typeof g === "string").slice(0, 200) : [];
  const requestId = typeof body?.requestId === "string" && /^[0-9a-f-]{36}$/i.test(body.requestId) ? body.requestId : undefined;
  const scenarios = loadDataset();
  const recount = recountRun(run, scenarios);
  run = recount.run;
  if (recount.changed.length) gate.push(...recount.changed.map(change => `recounted ${change}`));
  try {
    const result = await storeRun(run, buildScorecard(run, scenarios), gate, requestId);
    if (result.stored && requestId) await markRunRequest(requestId, { status: "running" }).then(() => markRunRequest(requestId, { status: "completed", runId: run.meta.id }));
    return NextResponse.json({ stored: result.stored, id: run.meta.id, recounted: recount.recounted, unmatched: recount.unmatched.length, changed: recount.changed.length });
  } catch (error) {
    if (error instanceof BenchmarkStorageUnavailable)
      return NextResponse.json({ error: error.code === "not_installed" ? "Ruajtja e benchmark-ut nuk është instaluar ende." : "Ekzekutimi nuk u ruajt. Provo përsëri." }, { status: 503 });
    throw error;
  }
}
