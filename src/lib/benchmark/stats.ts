/**
 * Statistics the benchmark reports. Every rate carries its sample size and an interval; a percentile or estimate
 * that the sample cannot support is null, never a guess. Zero observed failures is reported with an upper bound.
 */

function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let result = 1;
  for (let i = 1; i <= k; i++) result = result * (n - k + i) / i;
  return result;
}

/** pass@k: the chance that at least one of k attempts passes, unbiased from c passes in n attempts (n ≥ k). */
export function passAtK(n: number, c: number, k: number): number | null {
  if (n < k || k < 1) return null;
  return 1 - choose(n - c, k) / choose(n, k);
}

/** pass^k: the chance that k attempts all pass, unbiased from c passes in n attempts (n ≥ k). The reliability measure. */
export function passHatK(n: number, c: number, k: number): number | null {
  if (n < k || k < 1) return null;
  return choose(c, k) / choose(n, k);
}

/** Wilson score interval (95%) for c successes in n trials. */
export function wilson(c: number, n: number, z = 1.96): { low: number; high: number } | null {
  if (n <= 0) return null;
  const p = c / n, z2 = z * z;
  const centre = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n)) / (1 + z2 / n);
  return { low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

/** With zero failures in n trials, the 95% upper bound of the failure rate (rule of three). */
export function ruleOfThree(n: number): number | null {
  return n > 0 ? Math.min(1, 3 / n) : null;
}

/** A rate with its sample and interval; null rate when nothing was measured. */
export type Rate = { passed: number; n: number; rate: number | null; interval: { low: number; high: number } | null; failureUpperBound: number | null };
export function rate(passed: number, n: number): Rate {
  return { passed, n, rate: n ? passed / n : null, interval: wilson(passed, n), failureUpperBound: n && passed === n ? ruleOfThree(n) : null };
}

/** The smallest sample a percentile is reported for. */
export const PERCENTILE_MIN_SAMPLE = { 50: 5, 95: 20, 99: 100 } as const;

/** Nearest-rank percentile; null when the sample is too small for it. */
export function percentile(values: readonly number[], p: 50 | 95 | 99): number | null {
  if (values.length < PERCENTILE_MIN_SAMPLE[p]) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(p / 100 * sorted.length) - 1)];
}

/** Cohen's kappa for two raters over the same items; null without items or when chance agreement is total. */
export function cohenKappa(pairs: readonly (readonly [string, string])[]): number | null {
  if (!pairs.length) return null;
  const labels = [...new Set(pairs.flat())];
  const agreed = pairs.filter(([a, b]) => a === b).length / pairs.length;
  const chance = labels.reduce((sum, label) => sum + (pairs.filter(([a]) => a === label).length / pairs.length) * (pairs.filter(([, b]) => b === label).length / pairs.length), 0);
  return chance === 1 ? null : (agreed - chance) / (1 - chance);
}

/** Exact two-sided McNemar test on discordant pairs (b: only A passed, c: only B passed). */
export function mcnemar(b: number, c: number): number | null {
  const n = b + c;
  if (!n) return null;
  const k = Math.min(b, c);
  let tail = 0;
  for (let i = 0; i <= k; i++) tail += choose(n, i);
  return Math.min(1, 2 * tail / 2 ** n);
}
