/**
 * How many customers stand behind one or more discovery findings: the one count the findings panel, the Assistant's
 * discovery reader and the business experience (Mësimet, the experience reader) all give. Identities stay on the
 * server; only the number and whether it is exact leave this module.
 *
 * - An identified customer counts once, however many findings, quotes or readings name them.
 * - A supporter the window could not identify (a quote with no customer; the findings store it as null) may be anyone,
 *   an identified customer writing from another channel included, so it is never counted as another person. With one,
 *   the count is a lower bound (exact false); when no supporter is identified it is at least 1.
 * - A list cut at its stored cap may leave supporters out: the count is then a lower bound as well.
 * - Support counts of different findings are never added (findings share customers).
 */
export type SupporterList = { ids: readonly (string | null | undefined)[]; partial: boolean };
export type CustomerCount = { count: number; exact: boolean };

const identified = (id: string | null | undefined): id is string => typeof id === "string" && id.length > 0;

export function countCustomers(lists: readonly SupporterList[]): CustomerCount {
  const ids = new Set(lists.flatMap(list => list.ids.filter(identified)));
  const unidentified = lists.some(list => list.ids.some(id => !identified(id)));
  return { count: ids.size || (unidentified ? 1 : 0), exact: !unidentified && !lists.some(list => list.partial) };
}
