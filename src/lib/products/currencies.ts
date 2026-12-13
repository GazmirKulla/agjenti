/**
 * The currencies a product's price is chosen in (Produktet → the product form). A product imported earlier with
 * another ISO code keeps it and is shown with its code.
 */
export const PRODUCT_CURRENCIES = ["ALL", "EUR", "USD"] as const;
const NAMES: Record<string, string> = { ALL: "Lekë", EUR: "€", USD: "$" };
const LABELS: Record<string, string> = { ALL: "Lekë (ALL)", EUR: "Euro (EUR)", USD: "Dollarë (USD)" };

/** How an amount is followed: "3500 Lekë", "25 €", "30 $"; any other code as itself. */
export const productCurrencyName = (code: string) => NAMES[code] ?? code;
/** The currency as the product form's choice names it. */
export const productCurrencyLabel = (code: string) => LABELS[code] ?? code;

/** How a customer reads the currency: an amount in ALL is in "Lek" (owner's decision, 2026-12-13); other codes stay. */
export const customerAmounts = (text: string) => text.replace(/(\d)\s*ALL(?![\p{L}\p{N}])/gu, "$1 Lek");
