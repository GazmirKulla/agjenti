import { describe, expect, it } from "vitest";
import { allPlaces, deliveryArea, deliveryAreas, isPlaceId, placeById, placeLabel, placesForModel, placesNamed } from ".";

describe("the place list", () => {
  it("holds every bashkia of Albania with its administrative units, and the komuna of Kosovo and North Macedonia", () => {
    const places = allPlaces();
    const municipalities = (country: string) => new Set(places.filter(p => p.country === country).map(p => p.municipalityId)).size;
    expect(municipalities("AL")).toBe(61);
    expect(places.filter(p => p.country === "AL")).toHaveLength(373);
    expect(municipalities("XK")).toBe(38);
    expect(municipalities("MK")).toBe(80);
    expect(new Set(places.map(p => p.id)).size).toBe(places.length);
  });

  it("keeps the ids orders store", () => {
    expect(placeById("AL/tirane/kashar")).toMatchObject({ name: "Kashar", municipality: "Tiranë", country: "AL" });
    expect(placeById("AL/durres/ishem")).toMatchObject({ name: "Ishëm", municipality: "Durrës" });
    expect(placeById("AL/kruje/fushe-kruje")?.name).toBe("Fushë-Krujë");
    expect(placeById("XK/decan")).toMatchObject({ name: "Deçan", aka: "Dečani" });
    expect(placeById("MK/manastir")?.aka).toBe("Bitola");
    expect(isPlaceId("Tiranë")).toBe(false);
  });

  it("reads within the city, another city, or another country", () => {
    const tirana = placeById("AL/tirane/tirane")!, prishtina = placeById("XK/prishtine")!;
    expect(deliveryArea(tirana, placeById("AL/tirane/dajt")!)).toBe("local");
    expect(deliveryArea(tirana, placeById("AL/durres/ishem")!)).toBe("domestic");
    expect(deliveryArea(tirana, placeById("XK/ferizaj")!)).toBe("XK");
    expect(deliveryArea(prishtina, placeById("XK/ferizaj")!)).toBe("domestic");
    expect(deliveryArea(prishtina, tirana)).toBe("AL");
    expect(deliveryAreas("XK")).toEqual(["local", "domestic", "AL", "MK"]);
  });

  it("names places for people", () => {
    expect(placeLabel(placeById("AL/tirane/kashar")!)).toBe("Kashar, Tiranë");
    expect(placeLabel(placeById("AL/tirane/tirane")!)).toBe("Tiranë");
    expect(placeLabel(placeById("XK/peje")!)).toBe("Pejë, Kosovë");
  });

  it("finds a staff-written name only when it names places exactly", () => {
    expect(placesNamed("fushe kruje").map(p => p.id)).toEqual(["AL/kruje/fushe-kruje"]);
    expect(placesNamed("Peć").map(p => p.id)).toEqual(["XK/peje"]);
    expect(placesNamed("Fierzë")).toHaveLength(3);
    expect(placesNamed("Fierzë, Pukë")).toHaveLength(0);
    expect(placesNamed("Fierzë, Fushë-Arrëz").map(p => p.id)).toEqual(["AL/fushe-arrez/fierze"]);
    expect(placesNamed("Kashar, Tiranë").map(p => p.id)).toEqual(["AL/tirane/kashar"]);
    expect(placesNamed("Paris")).toHaveLength(0);
  });

  it("gives the model the ids and the other names only", () => {
    const list = placesForModel();
    expect(list.ids).toHaveLength(allPlaces().length);
    expect(list.otherNames["MK/manastir"]).toBe("Bitola");
    expect(JSON.stringify(list).length).toBeLessThan(14000);
  });
});
