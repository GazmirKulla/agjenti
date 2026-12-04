import type { Scenario } from "./scenario";
import { DIMENSIONS, SPLITS, SUBSYSTEMS, type Dimension, type Subsystem } from "./taxonomy";

/**
 * What the dataset covers and where it is thin: scenarios per subsystem and dimension, how many of them can run
 * without a model (replayable), languages, splits and business archetypes. A gap is a dimension a subsystem's
 * adapter can measure with no scenario for it, or a subsystem with no replayable scenario (nothing guards it free).
 */
export type Coverage = {
  scenarios: number;
  matrix: Record<Subsystem, Record<Dimension, number>>;
  replayable: Record<Subsystem, number>;
  bySubsystem: Record<Subsystem, number>;
  languages: Record<string, number>;
  splits: Record<string, number>;
  archetypes: Record<string, number>;
  gaps: { subsystem: Subsystem; kind: "dimension" | "replay" | "language"; detail: string }[];
};

const count = <K extends string>(keys: readonly K[]) => Object.fromEntries(keys.map(k => [k, 0])) as Record<K, number>;

/** `supported` lists the dimensions each subsystem's adapter can produce evidence for (from the benchmark host). */
export function coverageOf(scenarios: readonly Scenario[], supported: Partial<Record<Subsystem, readonly Dimension[]>>, languages: readonly string[] = ["sq", "en", "it"]): Coverage {
  const matrix = Object.fromEntries(SUBSYSTEMS.map(s => [s, count(DIMENSIONS)])) as Coverage["matrix"];
  const replayable = count(SUBSYSTEMS), bySubsystem = count(SUBSYSTEMS);
  const langs: Record<string, number> = {}, splits: Record<string, number> = count(SPLITS), archetypes: Record<string, number> = {};
  const langBySubsystem = new Map<Subsystem, Set<string>>();
  for (const s of scenarios) {
    bySubsystem[s.subsystem]++;
    for (const d of s.dimensions) matrix[s.subsystem][d]++;
    if (s.turns.every(t => t.replay !== undefined)) replayable[s.subsystem]++;
    for (const l of s.languages) { langs[l] = (langs[l] ?? 0) + 1; (langBySubsystem.get(s.subsystem) ?? langBySubsystem.set(s.subsystem, new Set()).get(s.subsystem)!).add(l); }
    splits[s.split] = (splits[s.split] ?? 0) + 1;
    archetypes[s.archetype] = (archetypes[s.archetype] ?? 0) + 1;
  }
  const gaps: Coverage["gaps"] = [];
  for (const subsystem of SUBSYSTEMS) {
    const dims = supported[subsystem];
    if (!dims) { gaps.push({ subsystem, kind: "dimension", detail: "no adapter" }); continue; }
    for (const d of dims) if (!matrix[subsystem][d]) gaps.push({ subsystem, kind: "dimension", detail: d });
    if (!replayable[subsystem]) gaps.push({ subsystem, kind: "replay", detail: "no replayable scenario: the free tier does not guard this subsystem" });
    for (const l of languages) if (!langBySubsystem.get(subsystem)?.has(l)) gaps.push({ subsystem, kind: "language", detail: l });
  }
  return { scenarios: scenarios.length, matrix, replayable, bySubsystem, languages: langs, splits, archetypes, gaps };
}
