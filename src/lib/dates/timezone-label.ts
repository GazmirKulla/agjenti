/** A timezone as the owner reads it ("Ora: Shqipëri" for Europe/Tirane), named by the runtime's own locale data;
 * the identifier itself where the runtime has no name for it. */
export function timezoneLabel(timezone: string | null | undefined): string {
  if (!timezone) return "";
  try {
    const name = new Intl.DateTimeFormat("sq", { timeZone: timezone, timeZoneName: "shortGeneric" }).formatToParts(new Date())
      .find((part) => part.type === "timeZoneName")?.value;
    return name && !/^GMT/.test(name) ? name : timezone;
  } catch {
    return timezone;
  }
}
