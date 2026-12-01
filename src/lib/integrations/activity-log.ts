export type IntegrationLogRow = { id: string; target: string; status: string; error: string | null; created_at: string };
export type IntegrationLogEntry = { id: string; label: string; ok: boolean; error: string | null; count: number; latest: string; earliest: string };

const labels: Record<string, [ok: string, failed: string]> = {
  orders: ["Porosia u dërgua në faqe", "Porosia nuk u dërgua në faqe"],
  order_status: ["Statusi i porosisë u përditësua", "Statusi i porosisë nuk u lexua"],
  order_files: ["Skedarët e porosisë u dërguan", "Skedarët e porosisë nuk u dërguan"],
  order_change: ["Ndryshimi i porosisë u dërgua", "Ndryshimi i porosisë nuk u dërgua"],
};

/** Presentation only: names a logged integration call; it never retries or judges delivery. */
export function describeIntegrationLog(log: Pick<IntegrationLogRow, "target" | "status">) {
  const ok = log.status === "ok";
  const known = labels[log.target];
  return { ok, label: known ? known[ok ? 0 : 1] : `${log.target} · ${log.status}` };
}

/** Collapses consecutive identical outcomes (newest first) into one row with a count. */
export function groupIntegrationLogs(logs: IntegrationLogRow[]): IntegrationLogEntry[] {
  const entries: IntegrationLogEntry[] = [];
  for (const log of logs) {
    const { label, ok } = describeIntegrationLog(log);
    const last = entries.at(-1);
    if (last && last.label === label && last.error === log.error) { last.count++; last.earliest = log.created_at; continue; }
    entries.push({ id: log.id, label, ok, error: log.error, count: 1, latest: log.created_at, earliest: log.created_at });
  }
  return entries;
}

/** "24 nën, 09:12 – 14:32" within one day; both dates otherwise. */
// Month names written here, not read from the runtime's date data: the server and the browser can ship different
// locale data (the server wrote "22 Nov" where the browser wrote "22 nën"), and the page must read the same in both.
const months: Record<string, string[]> = {
  sq: ["jan", "shk", "mar", "pri", "maj", "qer", "korr", "gush", "sht", "tet", "nën", "dhj"],
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
};
/** Day, month, hour and minute in Tirana time, as numbers every runtime gives the same way. */
function tiranaParts(value: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { year: "numeric", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/Tirane" })
    .formatToParts(new Date(value)).map(part => [part.type, part.value]));
  return { year: parts.year, day: Number(parts.day), month: Number(parts.month), time: `${parts.hour}:${parts.minute}` };
}
const monthName = (month: number, locale: string) => (months[locale.slice(0, 2)] ?? months.sq)[month - 1];

export function formatActivityRange(from: string, to: string, locale = "sq-AL") {
  if (from === to) return formatActivityTime(to, locale);
  const start = tiranaParts(from), end = tiranaParts(to);
  const sameDay = start.year === end.year && start.month === end.month && start.day === end.day;
  return `${formatActivityTime(from, locale)} – ${sameDay ? end.time : formatActivityTime(to, locale)}`;
}

export function formatActivityTime(value: string, locale = "sq-AL") {
  const { day, month, time } = tiranaParts(value);
  return `${day} ${monthName(month, locale)}, ${time}`;
}
