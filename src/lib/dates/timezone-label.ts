/** A timezone as the owner reads it: the city the timezone is named after ("Ora: Tirane"). It does not use the
 * runtime's names: Node has Albanian ones ("Shqipëri") and some browsers answer in English ("CET"), so a page drawn on
 * the server and again in the browser would differ (a hydration error that also dropped the dark theme). The
 * identifier itself when it names no city or is not a timezone. */
export function timezoneLabel(timezone: string | null | undefined): string {
  if (!timezone) return "";
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone });
  } catch {
    return timezone;
  }
  const city = timezone.split("/").pop()?.replace(/_/g, " ");
  return city && city !== timezone ? `Ora: ${city}` : timezone;
}
