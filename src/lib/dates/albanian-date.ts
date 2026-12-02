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
