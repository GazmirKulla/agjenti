/**
 * Exact decimal arithmetic for the analytics results: the database returns sums as JSON numbers, and differences,
 * shares and percentage changes are computed here on scaled integers, so 0.1 + 0.2 never becomes 0.30000000000000004
 * and a rounding is always half away from zero at a stated number of decimals.
 */
type Dec = { units: bigint; scale: number };
// BigInt() calls, not literals: the project targets ES2017.
const B0 = BigInt(0), B1 = BigInt(1), B2 = BigInt(2), B10 = BigInt(10), B100 = BigInt(100);

function parse(value: number | string): Dec {
  const text = typeof value === "number" ? (Number.isFinite(value) ? numberText(value) : "NaN") : value.trim();
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) throw new RangeError("not a decimal");
  const fraction = match[3] ?? "";
  return { units: BigInt(`${match[1]}${match[2]}${fraction}`), scale: fraction.length };
}
/** The shortest decimal text that reads back as the same number, without exponent notation. */
function numberText(value: number) {
  const text = String(value);
  if (!/e/i.test(text)) return text;
  return value.toFixed(20).replace(/\.?0+$/, "");
}
const align = (a: Dec, b: Dec): [bigint, bigint, number] => {
  const scale = Math.max(a.scale, b.scale);
  return [a.units * B10 ** BigInt(scale - a.scale), b.units * B10 ** BigInt(scale - b.scale), scale];
};
/** numerator / denominator rounded half away from zero to `decimals`, as a number. */
function divide(numerator: bigint, denominator: bigint, decimals: number): number {
  const negative = (numerator < B0) !== (denominator < B0);
  const n = numerator < B0 ? -numerator : numerator, d = denominator < B0 ? -denominator : denominator;
  const scaled = n * B10 ** BigInt(decimals);
  const quotient = scaled / d + ((scaled % d) * B2 >= d ? B1 : B0);
  return Number(`${negative && quotient !== B0 ? "-" : ""}${toText(quotient, decimals)}`);
}
const toText = (units: bigint, scale: number) => {
  const digits = units.toString().padStart(scale + 1, "0");
  return scale ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}` : digits;
};

/** a − b, exact. */
export function subtract(a: number | string, b: number | string): number {
  const [x, y, scale] = align(parse(a), parse(b));
  const diff = x - y;
  return Number(`${diff < B0 ? "-" : ""}${toText(diff < B0 ? -diff : diff, scale)}`);
}
/** (a − b) / b × 100 to one decimal; null when b is zero (no percentage of nothing). */
export function percentChange(a: number | string, b: number | string): number | null {
  const [x, y] = align(parse(a), parse(b));
  return y === B0 ? null : divide((x - y) * B100, y, 1);
}
/** part / whole × 100 to one decimal; null when the whole is zero. */
export function share(part: number | string, whole: number | string): number | null {
  const [x, y] = align(parse(part), parse(whole));
  return y === B0 ? null : divide(x * B100, y, 1);
}
/** a + b + …, exact. */
export function sum(values: (number | string)[]): number {
  let total: Dec = { units: B0, scale: 0 };
  for (const value of values) {
    const [x, y, scale] = align(total, parse(value));
    total = { units: x + y, scale };
  }
  return Number(`${total.units < B0 ? "-" : ""}${toText(total.units < B0 ? -total.units : total.units, total.scale)}`);
}

/** a × b, rounded half away from zero to `decimals` (calculations: a price times a quantity or a rate). */
export function multiply(a: number | string, b: number | string, decimals: number): number {
  const x = parse(a), y = parse(b);
  return divide(x.units * y.units, B10 ** BigInt(x.scale + y.scale), decimals);
}
/** a / b rounded half away from zero to `decimals`; null when b is zero. */
export function quotient(a: number | string, b: number | string, decimals: number): number | null {
  const [x, y] = align(parse(a), parse(b));
  return y === B0 ? null : divide(x, y, decimals);
}
/** The smallest whole number n with n × b ≥ a, for a ≥ 0 and b > 0 (how many orders or units reach a target); null when b ≤ 0. */
export function ceilQuotient(a: number | string, b: number | string): number | null {
  const [x, y] = align(parse(a), parse(b));
  if (y <= B0 || x < B0) return null;
  return Number(x / y + (x % y === B0 ? B0 : B1));
}
