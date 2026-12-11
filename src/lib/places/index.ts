import { ALBANIA, COUNTRY_NAMES, KOSOVO, NORTH_MACEDONIA, type CountryCode } from "./data";

export { COUNTRY_NAMES, type CountryCode } from "./data";
export const COUNTRY_CODES = Object.keys(COUNTRY_NAMES) as CountryCode[];

/**
 * A place a parcel goes to or leaves from: an administrative unit of an Albanian bashkia, or a komuna of Kosovo or
 * North Macedonia. `municipalityId` is the bashkia/komuna it belongs to: delivery inside it is "within the city".
 */
export type Place = { id: string; name: string; aka?: string; municipalityId: string; municipality: string; country: CountryCode };

/** An id part from a name (Kashar → kashar, Fushë-Krujë → fushe-kruje). Ids never change once stored. */
const slug = (name: string) => name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const PLACES = new Map<string, Place>();
for (const [municipality, units] of ALBANIA) {
  const municipalityId = `AL/${slug(municipality)}`;
  for (const name of units) PLACES.set(`${municipalityId}/${slug(name)}`, { id: `${municipalityId}/${slug(name)}`, name, municipalityId, municipality, country: "AL" });
}
for (const [country, list] of [["XK", KOSOVO], ["MK", NORTH_MACEDONIA]] as const)
  for (const [name, aka] of list) {
    const id = `${country}/${slug(name)}`;
    PLACES.set(id, { id, name, ...(aka ? { aka } : {}), municipalityId: id, municipality: name, country });
  }

/** Every place of the list, in its order. */
export const allPlaces = (): Place[] => [...PLACES.values()];
/** The place with this id, or null. */
export function placeById(id: unknown): Place | null {
  return typeof id === "string" ? PLACES.get(id) ?? null : null;
}
export const isPlaceId = (value: unknown): value is string => typeof value === "string" && PLACES.has(value);

/** How the place reads to a person: "Kashar, Tiranë", "Tiranë", "Prishtinë, Kosovë". */
export function placeLabel(place: Place): string {
  const local = place.country === "AL" && place.name !== place.municipality ? `${place.name}, ${place.municipality}` : place.name;
  return place.country === "AL" ? local : `${local}, ${COUNTRY_NAMES[place.country]}`;
}

/**
 * Where a parcel goes relative to where it leaves from: within the same bashkia/komuna ("local"), to another one in the
 * same country ("domestic"), or abroad (the destination's country code: one fee per country, whatever the city).
 */
export type DeliveryArea = "local" | "domestic" | CountryCode;
export function deliveryArea(origin: Place, destination: Place): DeliveryArea {
  if (origin.municipalityId === destination.municipalityId) return "local";
  return origin.country === destination.country ? "domestic" : destination.country;
}
/** The areas a business in this country can charge for: within its city, the rest of its country, each other country. */
export const deliveryAreas = (country: CountryCode): DeliveryArea[] => ["local", "domestic", ...COUNTRY_CODES.filter(c => c !== country)];
export const isDeliveryArea = (value: unknown): value is DeliveryArea => value === "local" || value === "domestic" || COUNTRY_CODES.includes(value as CountryCode);

/**
 * Every place, for the model that places what the customer wrote, as compact as it reads: the ids alone (each spells
 * its country, municipality and unit: AL/durres/ishem, XK/peje), and the other official name of those that have one.
 * The model chooses an id; the server checks it with isPlaceId.
 */
export function placesForModel() {
  const all = [...PLACES.values()];
  return { countries: COUNTRY_NAMES, ids: all.map(p => p.id), otherNames: Object.fromEntries(all.flatMap(p => p.aka ? [[p.id, p.aka]] : [])) };
}

/** A name compared without case, accents, hyphens or extra spaces (Fushë-Krujë = fushe kruje). A format rule only. */
const nameKey = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("sq").replace(/[\s-]+/g, " ").trim();
/**
 * The places a written name stands for exactly, for staff input (the Assistant's order.delivery, the settings page):
 * an id, a name or other name, or "name, municipality" when a name exists in more than one municipality. Several
 * places mean the name is ambiguous; none, that it is not a place in the list. Never used to read a customer's message.
 */
export function placesNamed(text: string): Place[] {
  const exact = placeById(text.trim());
  if (exact) return [exact];
  const key = nameKey(text);
  if (!key) return [];
  const all = [...PLACES.values()];
  const named = (p: Place) => [p.name, ...(p.aka ? p.aka.split(",") : []), placeLabel(p), `${p.name}, ${p.municipality}`].some(n => nameKey(n) === key);
  return all.filter(named);
}
