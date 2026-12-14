/** What a price can be for, as the owner picks it. An article is the usual case and is stored as no unit: the agent
 * gets no word for it, so it never says "per piece". Any other text is the owner's own unit (a box, a pair). */
export const measureUnits = [
  { value: "m³", label: "m³ (metër kub)" }, { value: "m²", label: "m² (metër katror)" }, { value: "m", label: "Metër" },
  { value: "kg", label: "Kilogram" }, { value: "litër", label: "Litër" },
] as const;
export type PriceUnitChoice = "article" | "other" | typeof measureUnits[number]["value"];
export function priceUnitChoice(unit: string | null | undefined): PriceUnitChoice {
  const own = unit?.trim();
  return !own ? "article" : measureUnits.find(m => m.value === own)?.value ?? "other";
}
