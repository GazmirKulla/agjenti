import { zonedParts } from "@/lib/calendar/model";
import { dayBoundary, shiftDate } from "@/lib/business-assistant/briefing-model";

/** Kreu: the calendar periods the numbers cover, in the business's time. */
export const HOME_PERIODS = ["today", "yesterday", "week", "month", "last_month"] as const;
/** Rolling periods asked for by app versions already installed; accepted, no longer offered. */
const LEGACY_PERIODS = ["7", "30"] as const;
export type HomePeriod = (typeof HOME_PERIODS)[number] | (typeof LEGACY_PERIODS)[number];
export const HOME_PERIOD_LABELS: Record<HomePeriod, string> = {
  today: "Sot", yesterday: "Dje", week: "Këtë javë", month: "Këtë muaj", last_month: "Muajin e kaluar", "7": "7 ditë", "30": "30 ditë",
};
export const homePeriod = (value: unknown): HomePeriod =>
  ([...HOME_PERIODS, ...LEGACY_PERIODS] as readonly string[]).includes(String(value)) ? value as HomePeriod : "today";

/** The first day (inclusive) and the day after the last (exclusive) of a period, as dates. */
function periodDates(period: HomePeriod, today: string): { first: string; end: string } {
  const tomorrow = shiftDate(today, 1);
  const monthStart = `${today.slice(0, 8)}01`;
  switch (period) {
    case "today": return { first: today, end: tomorrow };
    case "yesterday": return { first: shiftDate(today, -1), end: today };
    // The week starts on Monday.
    case "week": return { first: shiftDate(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7)), end: tomorrow };
    case "month": return { first: monthStart, end: tomorrow };
    case "last_month": return { first: `${shiftDate(monthStart, -1).slice(0, 8)}01`, end: monthStart };
    default: return { first: shiftDate(today, 1 - Number(period)), end: tomorrow };
  }
}

/** The period from the start of its first day to the start of the day after its last (in the business's time),
 * plus today and tomorrow, for the bookings card. */
export function homeRange(period: HomePeriod, timezone: string, now: Date) {
  const today = zonedParts(now, timezone).date;
  const { first, end } = periodDates(period, today);
  return {
    from: dayBoundary(first, timezone),
    to: dayBoundary(end, timezone),
    firstDay: first,
    endDay: end,
    todayFrom: dayBoundary(today, timezone),
    tomorrowFrom: dayBoundary(shiftDate(today, 1), timezone),
    dayAfterFrom: dayBoundary(shiftDate(today, 2), timezone),
  };
}

/** Whole days from a date to today, both included. */
export const daysSince = (first: string, today: string) => Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 86400000) + 1;

export type HomeCard = {
  id: string; label: string; icon: string; href: string;
  /** The big number and what it counts. */
  value: number; caption: string;
  /** What was added in the period, or a second figure. */
  detail?: string; detailTone?: "up";
  /** Where a new one is added, with its form open; absent where nothing is added by hand. */
  add?: { label: string; href: string };
  /** At most one thing to act on. */
  attention?: { text: string; href: string; tone: "warning" | "danger" };
  /** Nothing recorded yet: what the module is for and the first step. */
  empty?: { text: string; actions: { label: string; href: string }[] };
};

/** A module that is not highlighted: listed under "all modules". */
export type HomeModuleLink = { id: string; label: string; description: string; icon: string; href: string; requires: string[] };

export type HomeMessages = { inbound: number; agentReplies: number; handoffs: number; days: { day: string; value: number }[] };

/** "+3 të reja" only when something was added. */
export const added = (count: number, noun: string) => (count > 0 ? `+${count} ${noun}` : undefined);

/** Totals by currency, the largest first: "184 €", or "184 € · 20 USD". */
export function money(rows: { total_amount: number | string | null; currency: string | null }[]) {
  const totals = new Map<string, number>();
  for (const row of rows) {
    const amount = Number(row.total_amount);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const currency = (row.currency || "EUR").toUpperCase();
    totals.set(currency, (totals.get(currency) ?? 0) + amount);
  }
  const symbol = (currency: string) => (currency === "EUR" ? "€" : currency === "ALL" ? "Lekë" : currency);
  return [...totals].sort((a, b) => b[1] - a[1])
    .map(([currency, total]) => `${Math.round(total).toLocaleString("sq-AL")} ${symbol(currency)}`).join(" · ");
}

/**
 * The orders card from the shared definition (assistant_analytics orders.value, the SQL every Assistant and report path
 * reads): orders placed (confirmed + submitted) and their stated value per currency, counted in the database instead of
 * over fetched rows (a read returns at most 1000). An order without a stated total still counts as placed.
 */
export function placedOrdersCard(result: { totals: { currency: string | null; n: number; total: number | null }[]; gaps: Record<string, number> }) {
  const count = result.totals.reduce((sum, t) => sum + t.n, 0) + (result.gaps.ordersWithoutValue ?? 0);
  const symbol = (currency: string) => (currency === "EUR" ? "€" : currency === "ALL" ? "Lekë" : currency);
  const value = [...result.totals].filter(t => t.currency && t.total !== null && t.total > 0).sort((a, b) => (b.total ?? 0) - (a.total ?? 0))
    .map(t => `${(t.total as number).toLocaleString("sq-AL", { maximumFractionDigits: 2 })} ${symbol(t.currency as string)}`).join(" · ");
  return { count, value };
}
