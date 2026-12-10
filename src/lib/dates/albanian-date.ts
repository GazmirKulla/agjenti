/** Albanian month names: some browsers have none for "sq" and print "May" or "Nov". */
export const albanianMonths = ["janar", "shkurt", "mars", "prill", "maj", "qershor", "korrik", "gusht", "shtator", "tetor", "nëntor", "dhjetor"];

/** "21 maj 2026" in the given timezone (the browser's own when none is given); "" for no or an invalid date. */
export function albanianDate(value: string | number | Date | null | undefined, timeZone?: string): string {
  if (value === null || value === undefined || value === "") return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, day: "numeric", month: "numeric", year: "numeric" })
    .formatToParts(date).map((part) => [part.type, part.value]));
  return `${parts.day} ${albanianMonths[Number(parts.month) - 1]} ${parts.year}`;
}

/** "05.12.2026, 22:14" in the given timezone, the same on the server and in every browser; "" for no or an invalid
 * date. Written out from the parts, since the runtimes order and punctuate a locale's date differently. */
export function shortDateTime(value: string | number | Date | null | undefined, timeZone?: string): string {
  if (value === null || value === undefined || value === "") return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  let parts: Record<string, string>;
  try {
    parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(date).map((part) => [part.type, part.value]));
  } catch {
    return "";
  }
  return `${parts.day}.${parts.month}.${parts.year}, ${parts.hour}:${parts.minute}`;
}
