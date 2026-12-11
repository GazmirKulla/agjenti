import { describe, expect, it } from "vitest";
import { allPlaces, deliveryArea, placeById, placeLabel } from "@/lib/places";

/** The database's own checks of a fee by destination, run against the real database, read-only (the functions
 * called only compute and validate; nothing is written). Only on request, with the env of .env.local:
 *   AGJENTI_DB_EVAL=1 NEXT_PUBLIC_SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… npx vitest run src/lib/fulfillment/location-database.live.test.ts
 * Written after two faults that only the database could show (a profile check refusing the city, and an operator
 * precedence error in order_fulfillment). Uses whichever business has a "location" method and a city. */
const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const live = process.env.AGJENTI_DB_EVAL === "1" && Boolean(url && key);

async function sql<T>(query: string): Promise<T[]> {
  const response = await fetch(`${url}/pg/query`, { method: "POST", body: JSON.stringify({ query }),
    headers: { apikey: key!, Authorization: `Bearer ${key}`, "Content-Type": "application/json" } });
  const body = await response.json();
  if (!Array.isArray(body)) throw new Error(String(body?.message ?? "query_failed"));
  return body;
}
const text = (value: string) => `'${value.replaceAll("'", "''")}'`;

describe.skipIf(!live)("the database's checks of a fee by destination", () => {
  it("accepts the business's city in the profile only as a place id", async () => {
    const [row] = await sql<{ ok: boolean; name: boolean; number: boolean }>(`select
      public.valid_business_profile('{"version":1,"location":{"address":"x","placeId":"AL/tirane/kashar"}}') ok,
      public.valid_business_profile('{"version":1,"location":{"placeId":"Tirane"}}') name,
      public.valid_business_profile('{"version":1,"location":{"placeId":5}}') number`);
    expect(row).toEqual({ ok: true, name: false, number: false });
    expect(allPlaces().every(p => /^(AL\/[a-z0-9-]+\/[a-z0-9-]+|(XK|MK)\/[a-z0-9-]+)$/.test(p.id))).toBe(true);
  });

  it("charges each zone for a place of its area, and refuses a place of another area", async () => {
    const methods = await sql<{ business: string; method: string; payment: string | null; origin: string; zones: { id: string; area: string; fee: number }[] }>(`
      select m.business_id business, m.id method, (select payment_method_id from public.fulfillment_method_payments where method_id=m.id limit 1) payment,
        b.public_profile->'location'->>'placeId' origin,
        (select jsonb_agg(jsonb_build_object('id',z.id,'area',z.area,'fee',z.fee)) from public.fulfillment_zones z where z.method_id=m.id) zones
      from public.fulfillment_methods m join public.businesses b on b.id=m.business_id
      where m.fee_mode='location' and m.is_active and b.public_profile->'location'->>'placeId' is not null limit 1`);
    expect(methods.length, "no business has a location method and a city").toBe(1);
    const { business, method, payment, origin, zones } = methods[0], from = placeById(origin)!;
    const quote = async (zone: { id: string; fee: number }, placeId: string) => {
      const place = placeById(placeId)!;
      const input = { methodId: method, zoneId: zone.id, paymentId: payment, fee: Number(zone.fee), fields: { city: placeLabel(place), address: "Rr. 1" },
        place: { id: place.id, name: place.name, municipality: place.municipality, country: place.country } };
      try {
        const [row] = await sql<{ r: { fee: number; delivery: { place: { id: string } } } }>(
          `select public.order_fulfillment(${text(business)}::uuid, jsonb_build_object('fulfillment', ${text(JSON.stringify(input))}), '[]'::jsonb, 1000, true) r`);
        return row.r;
      } catch (error) { return (error as Error).message; }
    };
    for (const zone of zones) {
      const inArea = allPlaces().find(p => p.id !== origin && deliveryArea(from, p) === zone.area)!;
      const elsewhere = allPlaces().find(p => deliveryArea(from, p) !== zone.area)!;
      expect(await quote(zone, inArea.id)).toMatchObject({ fee: Number(zone.fee), delivery: { place: { id: inArea.id } } });
      expect(await quote(zone, elsewhere.id)).toBe("fulfillment_changed");
    }
  }, 60000);
});
