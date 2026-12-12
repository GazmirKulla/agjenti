/**
 * One formatter for every place a bound value is shown: the web renderer and the text form. A value keeps its unit:
 * money always carries its currency (the research harness printed "Çmimi 990" without it), a percent its sign, and
 * a missing value says so instead of becoming zero.
 */
import { albanianDate, shortDateTime } from "@/lib/dates/albanian-date";
import { formatNumber } from "@/lib/numbers/format";
export { formatNumber };
import type { FIELD_TYPES, UNITS } from "./protocol";

export type ValueUnit = (typeof UNITS)[number] | (typeof FIELD_TYPES)[number];
export const UNAVAILABLE = "e padisponueshme";

const number = formatNumber;

/** A moment as day.month.year, hour:minute in the given zone (one helper for the whole panel). */
export const formatMoment = (iso: string, timeZone = "UTC") => shortDateTime(iso, timeZone);

/** timeZone: the business's, for a date (a day is the business's day, not the server's). An image is never text. */
export function formatValue(value: unknown, unit: ValueUnit, currency?: string, timeZone?: string): string {
  if (value === null || value === undefined || value === "") return UNAVAILABLE;
  if (unit === "text") return String(value);
  if (unit === "date") return typeof value === "string" ? albanianDate(value, timeZone) || UNAVAILABLE : UNAVAILABLE;
  if (unit === "image") return UNAVAILABLE;
  if (typeof value !== "number" || !Number.isFinite(value)) return UNAVAILABLE;
  if (unit === "money") return currency ? `${number(value, 2)} ${currency}` : UNAVAILABLE;
  if (unit === "percent") return `${number(value, 1)}%`;
  return number(value, 2);
}

/** Change against the previous period, in percent; null when there is nothing to compare with. */
export function change(value: number | null, previous: number | null | undefined): number | null {
  if (value === null || previous === null || previous === undefined || previous === 0) return null;
  return Math.round(((value - previous) / previous) * 1000) / 10;
}

export function formatChange(delta: number | null): string | null {
  if (delta === null) return null;
  return `${delta > 0 ? "+" : delta < 0 ? "−" : "±"}${number(Math.abs(delta), 1)}%`;
}
