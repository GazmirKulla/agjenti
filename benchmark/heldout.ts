import { readdirSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseScenario, scenarioHash, type Scenario } from "@/lib/benchmark/scenario";

/**
 * The held-out split lives outside the repository (AIB_HELDOUT_DIR, by default .aib-heldout/, ignored by git), so the
 * cases are not in the code a prompt is tuned against. The repository keeps only their ids and hashes
 * (benchmark/heldout-manifest.json): a run with a held-out case whose hash differs is refused, so a changed case is
 * a new case, and leakage into prompts can be checked against the manifest.
 */
export const HELDOUT_DIR = process.env.AIB_HELDOUT_DIR ?? path.resolve(__dirname, "../.aib-heldout");
const MANIFEST = path.resolve(__dirname, "heldout-manifest.json");

export type HeldoutManifest = { note: string; scenarios: Record<string, string> };
export function readManifest(): HeldoutManifest {
  return existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, "utf8")) as HeldoutManifest : { note: "", scenarios: {} };
}

export function loadHeldout(dir = HELDOUT_DIR): Scenario[] {
  if (!existsSync(dir)) return [];
  const manifest = readManifest();
  return readdirSync(dir).filter(name => name.endsWith(".json")).map(name => {
    const scenario = parseScenario(JSON.parse(readFileSync(path.join(dir, name), "utf8")));
    if (scenario.split !== "heldout") throw new Error(`${name}: only held-out scenarios belong in ${dir}`);
    const expected = manifest.scenarios[scenario.id];
    if (!expected) throw new Error(`${scenario.id}: not in heldout-manifest.json; add its hash to register it`);
    if (expected !== scenarioHash(scenario)) throw new Error(`${scenario.id}: changed since it was registered (hash differs)`);
    return scenario;
  });
}

/**
 * Registers the held-out cases now in the directory: their ids and hashes go to the manifest (in the repository),
 * their content stays outside it. A case already registered with another hash is refused: a changed case is a new
 * case under a new id, so results before and after are never compared as one.
 */
export function registerHeldout(dir = HELDOUT_DIR, note = "Held-out ids and hashes; the cases live outside the repository."): { added: string[]; total: number } {
  if (!existsSync(dir)) return { added: [], total: Object.keys(readManifest().scenarios).length };
  const manifest = readManifest();
  const added: string[] = [];
  for (const name of readdirSync(dir).filter(n => n.endsWith(".json"))) {
    const scenario = parseScenario(JSON.parse(readFileSync(path.join(dir, name), "utf8")));
    if (scenario.split !== "heldout") throw new Error(`${name}: only held-out scenarios belong in ${dir}`);
    const hash = scenarioHash(scenario);
    const known = manifest.scenarios[scenario.id];
    if (known && known !== hash) throw new Error(`${scenario.id}: already registered with another hash; give the changed case a new id`);
    if (!known) { manifest.scenarios[scenario.id] = hash; added.push(scenario.id); }
  }
  writeFileSync(MANIFEST, `${JSON.stringify({ note: manifest.note || note, scenarios: manifest.scenarios }, null, 1)}\n`);
  return { added, total: Object.keys(manifest.scenarios).length };
}
