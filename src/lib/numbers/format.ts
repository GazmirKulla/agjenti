/**
 * Albanian number form, written out rather than read from the runtime's locale data: browsers without Albanian data
 * fall back to English ("2,758"), so the server's text and the panel would differ. Decimal comma; thousands grouped
 * with a narrow no-break space from five digits on, as Albanian CLDR does (2758, 12 758,5).
 */
export function formatNumber(value: number, digits = 0): string {
  const factor = 10 ** digits;
  const rounded = Math.round(Math.abs(value) * factor) / factor;
  const [whole, fraction] = rounded.toFixed(digits).split(".");
  const grouped = whole.length >= 5 ? whole.replace(/\B(?=(\d{3})+$)/g, "\u202f") : whole;
  const decimals = fraction?.replace(/0+$/, "");
  return `${value < 0 && rounded !== 0 ? "−" : ""}${grouped}${decimals ? `,${decimals}` : ""}`;
}
