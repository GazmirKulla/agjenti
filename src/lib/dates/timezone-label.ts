/** A timezone as the owner reads it: the runtime's Albanian name where it has one ("Ora: Shqipëri" in Node), else
 * the city the timezone is named after ("Ora: Tirane"), since some browsers have no Albanian names and answer in
 * English ("CET"). The identifier itself only when it names no city. */
export function timezoneLabel(timezone: string | null | undefined): string {
  if (!timezone) return "";
  const named = (locale: string) => new Intl.DateTimeFormat(locale, { timeZone: timezone, timeZoneName: "shortGeneric" }).formatToParts(new Date())
    .find((part) => part.type === "timeZoneName")?.value ?? "";
  try {
    const albanian = named("sq");
    if (albanian && albanian !== named("en") && !/^GMT/.test(albanian)) return albanian;
  } catch {
    return timezone;
  }
  const city = timezone.split("/").pop()?.replace(/_/g, " ");
  return city && city !== timezone ? `Ora: ${city}` : timezone;
}
