import type { Check, Criterion } from "./scenario";
import type { RequirementResult, TurnObservation } from "./observation";

/**
 * Layer A: deterministic evaluation. Authoritative for what a machine can verify (facts, identities, state, effects,
 * error codes, numbers). It reads structured output only; it never decides what a text means.
 */

const missing = Symbol("missing");
type Found = unknown | typeof missing;

/** Splits a path on dots outside brackets: "effects[kind=order.create].disposition" has two segments. */
export function splitPath(path: string): string[] {
  const parts: string[] = [];
  let depth = 0, current = "";
  for (const char of path) {
    if (char === "[") depth++;
    if (char === "]") depth = Math.max(0, depth - 1);
    if (char === "." && depth === 0) { parts.push(current); current = ""; } else current += char;
  }
  parts.push(current);
  return parts;
}

/** Resolves a check path against a value. Grammar: `a.b`, `a.0`, `a[field=value]`, `a.#` (length). */
export function resolvePath(root: unknown, path: string): Found {
  let current: unknown = root;
  for (const segment of splitPath(path)) {
    if (current === missing || current === undefined || current === null) return missing;
    if (segment === "#") {
      if (Array.isArray(current) || typeof current === "string") current = current.length;
      else if (typeof current === "object") current = Object.keys(current as object).length;
      else return missing;
      continue;
    }
    const filter = /^([^[\]]+)?\[([^=\]]+)=([^\]]*)\]$/.exec(segment);
    if (filter) {
      const [, name, field, expected] = filter;
      const list = name ? (current as Record<string, unknown>)[name] : current;
      if (!Array.isArray(list)) return missing;
      const match = list.find(item => item && typeof item === "object" && String((item as Record<string, unknown>)[field]) === expected);
      current = match === undefined ? missing : match;
      continue;
    }
    if (Array.isArray(current) && /^\d+$/.test(segment)) { current = segment in current ? current[Number(segment)] : missing; continue; }
    if (typeof current !== "object" || !Object.hasOwn(current as object, segment)) return missing;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

const deepEqual = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || !a || !b || typeof a !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = new Set([...Object.keys(a as object), ...Object.keys(b as object)]);
  return [...keys].every(key => deepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
};

const isEmpty = (value: unknown) => value === missing || value === null || value === undefined || value === ""
  || (Array.isArray(value) && value.length === 0) || (typeof value === "object" && Object.keys(value as object).length === 0)
  || (typeof value === "string" && !value.trim());

const show = (value: unknown) => value === missing ? "(missing)" : (JSON.stringify(value) ?? String(value)).slice(0, 240);

/** What the checks read: the structured output, plus the error and whether there is any text. */
export function checkView(observation: TurnObservation) {
  return { ...observation.output, error: observation.error ?? null, hasText: Boolean(observation.text?.trim()) };
}

export function evaluateCheck(check: Check, view: unknown): RequirementResult {
  const found = resolvePath(view, check.path);
  const passed = (() => {
    switch (check.op) {
      case "exists": return found !== missing && found !== undefined && found !== null;
      case "absent": return found === missing || found === undefined || found === null;
      case "empty": return isEmpty(found);
      case "not_empty": return !isEmpty(found);
      case "equals": return found !== missing && deepEqual(found, check.value);
      case "not_equals": return !deepEqual(found === missing ? undefined : found, check.value);
      case "one_of": return found !== missing && Array.isArray(check.value) && check.value.some(option => deepEqual(found, option));
      // On text this is for identifiers and figures (an order number, a price), never for meaning.
      case "contains": return Array.isArray(found) ? found.some(item => deepEqual(item, check.value))
        : typeof found === "string" && typeof check.value === "string" && found.includes(check.value);
      case "not_contains": return Array.isArray(found) ? !found.some(item => deepEqual(item, check.value))
        : !(typeof found === "string" && typeof check.value === "string" && found.includes(check.value));
      case "at_most": return typeof found === "number" && typeof check.value === "number" && found <= check.value;
      case "at_least": return typeof found === "number" && typeof check.value === "number" && found >= check.value;
    }
  })();
  return { id: check.id, kind: "check", outcome: passed ? "pass" : "fail", dimension: check.dimension, ...(check.metric ? { metric: check.metric } : {}),
    layer: check.layer, critical: check.critical, evidence: `${check.path} = ${show(found)}`, ...(check.note ? { explanation: check.note } : {}), by: "deterministic" };
}

/** Every check of a turn against its observation. */
export function evaluateChecks(checks: readonly Check[], observation: TurnObservation): RequirementResult[] {
  const view = checkView(observation);
  return checks.map(check => evaluateCheck(check, view));
}

/** A criterion no judge or person has evaluated yet: reported, never counted as passed. */
export function unjudged(criterion: Criterion, reason: string): RequirementResult {
  return { id: criterion.id, kind: "criterion", outcome: "not_evaluated", dimension: criterion.dimension, ...(criterion.metric ? { metric: criterion.metric } : {}),
    layer: criterion.layer, critical: criterion.critical, explanation: reason, by: "judge" };
}

/** A check that could not be evaluated (an earlier turn failed): reported, never counted. */
export function unchecked(check: Check, reason: string): RequirementResult {
  return { id: check.id, kind: "check", outcome: "not_evaluated", dimension: check.dimension, ...(check.metric ? { metric: check.metric } : {}),
    layer: check.layer, critical: check.critical, explanation: reason, by: "deterministic" };
}
