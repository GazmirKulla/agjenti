import { createHash } from "node:crypto";

/**
 * For contract tests. When the model-output contracts moved to Zod, each was compared with the hand-written schema
 * and check it replaced, on hundreds of cases, until it had run live. These snapshots keep what was proven then:
 * a change to the schema the model sees, or to what a reader keeps or refuses, shows up as a snapshot difference
 * to review instead of passing silently.
 */

/** The schema as the model receives it: key order matters, since the model writes properties in that order. */
export const schemaText = (schema: unknown) => JSON.stringify(schema, null, 1);

/**
 * One line per case: what the reader kept, or why it refused. A short kept value is written as it is; a long one
 * as a fingerprint, so a snapshot of thousands of cases stays small. `refusal` says what of an error counts (by
 * default only that it refused).
 */
export function readings(cases: [string, unknown][], read: (value: unknown) => unknown, refusal: (error: Error) => string = () => ""): string {
  return cases.map(([label, value]) => {
    let result: string;
    try {
      const kept = JSON.stringify(read(structuredClone(value))) ?? "undefined";
      result = `kept ${kept.length <= 80 ? kept : createHash("sha256").update(kept).digest("hex").slice(0, 16)}`;
    } catch (error) { result = `refused ${refusal(error as Error)}`.trimEnd(); }
    return `${label.slice(0, 120)} → ${result}`;
  }).join("\n");
}

/** A label for a case given only by its value. */
export const label = (value: unknown) => JSON.stringify(value) ?? "undefined";
