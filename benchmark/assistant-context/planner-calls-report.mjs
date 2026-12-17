#!/usr/bin/env node
// Planner cache behaviour from production logs (P0-1 telemetry). Research only: reads a saved container log, never the
// network or the database. Observational: the groups show where cached tokens appear, not why; no causal claim.
//
//   node benchmark/assistant-context/planner-calls-report.mjs <container.log> [--json]
//
// Each `[assistant.planning]` line carries `calls`: [attempt, ms, status, model, schemaFp, instructionsFp, input,
// cached, output, reasoning] per planner call, plus `cache`, `usage`, `repairs`, `reads`. Lines from before P0-1 have
// no `calls` and are counted apart. A call is "cold" when it is the first planner call seen for that business with the
// same instructions fingerprint within the window (default 30 min, the provider's documented default retention for
// GPT-5.6+; earlier models document 5–10 min): an approximation, since other traffic on the same prefix is invisible.
import { readFileSync } from "node:fs";

const [file, ...flags] = process.argv.slice(2);
if (!file) { console.error("usage: planner-calls-report.mjs <container.log> [--json] [--window-min=30]"); process.exit(2); }
const windowMs = Number((flags.find(f => f.startsWith("--window-min=")) ?? "--window-min=30").split("=")[1]) * 60_000;

const turns = [];
let withoutCalls = 0;
for (const line of readFileSync(file, "utf8").split("\n")) {
  const at = line.indexOf("[assistant.planning] ");
  if (at < 0) continue;
  let body;
  try { body = JSON.parse(line.slice(at + "[assistant.planning] ".length)); } catch { continue; }
  if (!Array.isArray(body.calls)) { withoutCalls++; continue; }
  // Docker/Coolify prefix a timestamp when shown with timestamps; otherwise order is all we have.
  const stamp = Date.parse(line.slice(0, at).trim().split(/\s+/)[0] ?? "");
  turns.push({ ...body, at: Number.isFinite(stamp) ? stamp : null });
}

const groups = new Map();
const add = (dimension, key, call) => {
  const id = `${dimension}\u0000${key}`;
  const g = groups.get(id) ?? { dimension, key, calls: 0, failed: 0, input: 0, cached: 0, inputUnknown: 0, cachedUnknown: 0, withCached: 0 };
  g.calls++;
  if (call.status === "failed") g.failed++;
  if (call.input === null) g.inputUnknown++; else g.input += call.input;
  if (call.cached === null) g.cachedUnknown++; else { g.cached += call.cached; if (call.cached > 0) g.withCached++; }
  groups.set(id, g);
};
const lastSeen = new Map();
let unordered = 0;
for (const turn of turns) {
  const repairs = (turn.repairs?.proposal ?? 0) + (turn.repairs?.workflow ?? 0);
  const readKinds = Array.isArray(turn.reads) ? turn.reads.map(r => r[0]).join("+") || "none" : "unknown";
  turn.calls.forEach(([attempt, , status, model, schema, instructions, input, cached], index) => {
    const call = { status, input, cached };
    const coldKey = `${turn.business}|${instructions}`;
    let temperature = "unknown";
    if (turn.at !== null) {
      const seen = lastSeen.get(coldKey);
      temperature = index > 0 ? "subsequent_in_turn" : seen !== undefined && turn.at - seen <= windowMs ? "warm_from_earlier_turn" : "cold";
      lastSeen.set(coldKey, turn.at);
    } else { unordered++; temperature = index > 0 ? "subsequent_in_turn" : "first_in_turn"; }
    add("model", model ?? "unknown", call);
    add("attempt", String(attempt), call);
    add("schema", schema || "unknown", call);
    add("instructions", instructions || "unknown", call);
    add("cache_config", JSON.stringify(turn.cache ?? null), call);
    add("temperature", temperature, call);
    add("repairs_in_turn", String(repairs), call);
    add("reads_in_turn", readKinds, call);
    add("status", status, call);
  });
}

const rows = [...groups.values()].map(g => ({ ...g, cachedShareOfKnownInput: g.input ? Math.round(1000 * g.cached / g.input) / 10 : null }));
const summary = {
  file, turns: turns.length, turnsWithoutPerCallTelemetry: withoutCalls, callsWithoutTimestamp: unordered,
  reconciled: turns.filter(t => t.usage?.ok).length, notReconciled: turns.filter(t => t.usage && !t.usage.ok).length,
  caveat: "Observational grouping of production calls. A difference between groups is a correlation, not a measured effect of any change.",
};
if (flags.includes("--json")) console.log(JSON.stringify({ summary, rows }, null, 1));
else {
  console.log(summary);
  for (const dimension of [...new Set(rows.map(r => r.dimension))]) {
    console.log(`\n## ${dimension}`);
    console.table(rows.filter(r => r.dimension === dimension).sort((a, b) => b.calls - a.calls)
      .map(({ key, calls, failed, input, cached, inputUnknown, cachedUnknown, withCached, cachedShareOfKnownInput }) =>
        ({ key, calls, failed, input, cached, "cached %": cachedShareOfKnownInput, "calls with cache": withCached, "input unknown": inputUnknown, "cached unknown": cachedUnknown })));
  }
}
