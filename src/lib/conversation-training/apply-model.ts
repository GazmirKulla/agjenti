import { sha256 } from "./analysis-model";

/** The style learned from conversations lives in its own block of the agent's
 * instructions; what the owner wrote by hand stays as it is. */
export const STYLE_START = "## Stili i mësuar nga bisedat";
export const STYLE_END = "## Fund i stilit të mësuar";

export function withStyleBlock(instructions: string, block: string): string {
  const section = `${STYLE_START}\n${block.trim()}\n${STYLE_END}`;
  const start = instructions.indexOf(STYLE_START), end = instructions.indexOf(STYLE_END);
  if (start >= 0 && end > start) return `${instructions.slice(0, start)}${section}${instructions.slice(end + STYLE_END.length)}`.trim();
  return `${instructions.trim()}\n\n${section}`.trim();
}

/** A uuid derived from the suggestion: the same step of the same suggestion is
 * the same operation, so a retry returns the first result instead of writing twice. */
export function operationId(suggestionId: string, step: string) {
  const h = sha256(`training|${suggestionId}|${step}`);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
