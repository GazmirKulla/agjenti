/**
 * The currency people pay in, by the ISO 3166-1 alpha-2 code of the country (the delivery country of an order).
 * Only the countries the businesses here deliver to or meet; a country not listed gives no currency.
 */
const EURO = ["AT", "BE", "BG", "CY", "DE", "EE", "ES", "FI", "FR", "GR", "HR", "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PT", "SI", "SK",
  // Euro without being in the euro area.
  "XK", "ME", "AD", "MC", "SM", "VA"];
const OTHERS: Record<string, string> = {
  AL: "ALL", MK: "MKD", RS: "RSD", BA: "BAM", CH: "CHF", LI: "CHF", GB: "GBP", US: "USD", CA: "CAD", AU: "AUD",
  SE: "SEK", NO: "NOK", DK: "DKK", PL: "PLN", CZ: "CZK", HU: "HUF", RO: "RON", TR: "TRY",
};

export function countryCurrency(country: string | null | undefined): string | null {
  const code = (country ?? "").trim().toUpperCase();
  return EURO.includes(code) ? "EUR" : OTHERS[code] ?? null;
}
