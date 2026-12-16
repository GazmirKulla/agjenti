import { Temporal } from "temporal-polyfill";
import { MAX_DAYS, type Compare, type PeriodKind } from "./catalog";
export { MAX_DAYS, type Compare, type PeriodKind };

/**
 * Step 1b: business periods resolved deterministically in the business's time zone. Every range is half-open
 * [from, to): from is the first instant of its first day, to the first instant of the day after its last day, so a day,
 * a week or a month never shares an instant with the next one, and a daylight-saving day is as long as it really is.
 *
 * - today, yesterday: the calendar day. this_week, last_week: ISO weeks (Monday to Sunday). this_month, last_month.
 * - last_n_days: the last N calendar days including today (as the report and the order chart count them).
 * - range: explicit calendar dates, both included.
 * - A period that ends after now is in progress: the result says so and counts up to now.
 *
 * Comparison:
 * - previous_period: the whole unit before (yesterday, last week, last month), or, for last_n_days and range, the same
 *   number of days just before.
 * - previous_elapsed: for a period in progress, the same elapsed span from the start of the previous unit (this month to
 *   day 11 at 14:30 against last month to day 11 at 14:30, cut at the end of last month). For a finished period the
 *   two are the same span; the result says which one was applied, never a different one silently.
 */

export type PeriodInput = { period: PeriodKind; days?: number; from?: string; to?: string };
export type ResolvedRange = {
  /** Half-open bounds as UTC instants. */
  from: string; to: string;
  /** The first and last calendar day included, in the business time zone. */
  firstDay: string; lastDay: string;
  days: number;
};
export type ResolvedPeriod = {
  timezone: string;
  /** The instant the period was resolved at. */
  now: string;
  current: ResolvedRange & { kind: PeriodKind; inProgress: boolean };
  /** Absent when no comparison was asked. */
  previous?: ResolvedRange & { applied: Exclude<Compare, "none">; asked: Exclude<Compare, "none">; cutAtElapsed: boolean };
};
export type PeriodError = "invalid_timezone" | "days_required" | "days_not_used" | "range_required" | "range_not_used" | "invalid_date" | "range_order" | "range_too_long" | "period_in_future";

/**
 * The business's own clock, for the planner: its date, time and ISO weekday (1 Monday … 7 Sunday) in its zone, with
 * the same instant in UTC kept for technical use. Dates the owner is told come from the local side, as the periods
 * above do. Production, 16 December: at 00:26 in Tirana the model was given only the UTC instant (23:26 on the 16th)
 * and wrote "until 16 December" over an analytics period that ran to the 17th. Throws for a zone it cannot resolve.
 */
export function businessClock(timezone: string, now: Temporal.Instant) {
  const local = now.toZonedDateTimeISO(timezone);
  return { local: local.toPlainDateTime().toString({ smallestUnit: "minute" }), date: local.toPlainDate().toString(), weekday: local.dayOfWeek,
    timezone, offset: local.offset, utc: now.toString() };
}

const plainDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  try { return Temporal.PlainDate.from(value, { overflow: "reject" }); } catch { return null; }
};
const startOf = (date: Temporal.PlainDate, timezone: string) => date.toZonedDateTime({ timeZone: timezone });

function range(first: Temporal.PlainDate, afterLast: Temporal.PlainDate, timezone: string): ResolvedRange {
  return { from: startOf(first, timezone).toInstant().toString(), to: startOf(afterLast, timezone).toInstant().toString(),
    firstDay: first.toString(), lastDay: afterLast.subtract({ days: 1 }).toString(), days: first.until(afterLast, { largestUnit: "days" }).days };
}

/** The calendar unit of a period and the one before it, as [first day, day after last). */
function bounds(input: PeriodInput, today: Temporal.PlainDate): { first: Temporal.PlainDate; after: Temporal.PlainDate; prevFirst: Temporal.PlainDate; prevAfter: Temporal.PlainDate } | PeriodError {
  const monday = today.subtract({ days: today.dayOfWeek - 1 });
  const month = today.with({ day: 1 });
  switch (input.period) {
    case "today": return { first: today, after: today.add({ days: 1 }), prevFirst: today.subtract({ days: 1 }), prevAfter: today };
    case "yesterday": { const y = today.subtract({ days: 1 }); return { first: y, after: today, prevFirst: y.subtract({ days: 1 }), prevAfter: y }; }
    case "this_week": return { first: monday, after: monday.add({ weeks: 1 }), prevFirst: monday.subtract({ weeks: 1 }), prevAfter: monday };
    case "last_week": { const w = monday.subtract({ weeks: 1 }); return { first: w, after: monday, prevFirst: w.subtract({ weeks: 1 }), prevAfter: w }; }
    case "this_month": return { first: month, after: month.add({ months: 1 }), prevFirst: month.subtract({ months: 1 }), prevAfter: month };
    case "last_month": { const m = month.subtract({ months: 1 }); return { first: m, after: month, prevFirst: m.subtract({ months: 1 }), prevAfter: m }; }
    case "last_n_days": {
      const n = input.days!;
      const first = today.subtract({ days: n - 1 });
      return { first, after: today.add({ days: 1 }), prevFirst: first.subtract({ days: n }), prevAfter: first };
    }
    case "range": {
      const first = plainDate(input.from!), last = plainDate(input.to!);
      if (!first || !last) return "invalid_date";
      if (Temporal.PlainDate.compare(first, last) > 0) return "range_order";
      const after = last.add({ days: 1 });
      const n = first.until(after, { largestUnit: "days" }).days;
      if (n > MAX_DAYS) return "range_too_long";
      return { first, after, prevFirst: first.subtract({ days: n }), prevAfter: first };
    }
  }
}

/**
 * Resolves a period (and its comparison) at `now` in `timezone`. A refusal names what is wrong; nothing is guessed or
 * replaced. `allowFuture`: the metric can count what lies ahead (appointments), so a period after today is valid.
 */
export function resolvePeriod(input: PeriodInput, compare: Compare, timezone: string, now: Temporal.Instant, allowFuture = false): { ok: true; period: ResolvedPeriod } | { ok: false; error: PeriodError } {
  let zonedNow: Temporal.ZonedDateTime;
  try { zonedNow = now.toZonedDateTimeISO(timezone); } catch { return { ok: false, error: "invalid_timezone" }; }
  if (input.period === "last_n_days" ? input.days === undefined : input.days !== undefined) return { ok: false, error: input.period === "last_n_days" ? "days_required" : "days_not_used" };
  if (input.period === "last_n_days" && (!Number.isInteger(input.days) || input.days! < 1 || input.days! > MAX_DAYS)) return { ok: false, error: "range_too_long" };
  const hasRange = input.from !== undefined || input.to !== undefined;
  if (input.period === "range" ? input.from === undefined || input.to === undefined : hasRange) return { ok: false, error: input.period === "range" ? "range_required" : "range_not_used" };
  const today = zonedNow.toPlainDate();
  const unit = bounds(input, today);
  if (typeof unit === "string") return { ok: false, error: unit };
  if (!allowFuture && Temporal.PlainDate.compare(unit.first, today) > 0) return { ok: false, error: "period_in_future" };
  const current = range(unit.first, unit.after, timezone);
  const inProgress = Temporal.Instant.compare(Temporal.Instant.from(current.to), now) > 0 && Temporal.Instant.compare(Temporal.Instant.from(current.from), now) <= 0;
  const resolved: ResolvedPeriod = { timezone, now: now.toString(), current: { ...current, kind: input.period, inProgress } };
  if (compare === "none") return { ok: true, period: resolved };
  const previous = range(unit.prevFirst, unit.prevAfter, timezone);
  if (compare === "previous_elapsed" && inProgress) {
    // The wall-clock span elapsed since the period began, added to the previous unit's start, cut at that unit's end.
    const elapsed = startOf(unit.first, timezone).toPlainDateTime().until(zonedNow.toPlainDateTime(), { largestUnit: "days" });
    const end = unit.prevFirst.toPlainDateTime().add(elapsed).toZonedDateTime(timezone).toInstant();
    const cut = Temporal.Instant.compare(end, Temporal.Instant.from(previous.to)) < 0;
    resolved.previous = { ...previous, ...(cut ? { to: end.toString(), lastDay: end.toZonedDateTimeISO(timezone).subtract({ nanoseconds: 1 }).toPlainDate().toString() } : {}),
      applied: "previous_elapsed", asked: compare, cutAtElapsed: cut };
  } else resolved.previous = { ...previous, applied: "previous_period", asked: compare, cutAtElapsed: false };
  return { ok: true, period: resolved };
}
