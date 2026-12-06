/** Business preferences only. None of these settings authorize an operation or
 * change a required field, approval, catalog fact or staff ownership. */
export type CommunicationPolicy = {
  version: 1;
  language: "customer" | "sq" | "en";
  tone: "warm" | "neutral" | "formal";
  length: "concise" | "balanced";
  questions: "when_needed" | "on_request";
  emoji: "none" | "light";
  /** After a reply that presents catalog products, the server also sends their photos (when they have one). */
  productPhotos: "send" | "off";
  /** How much a reply says about a catalog product it presents: what helps the customer decide, or only what was asked. */
  productDetails: "helpful" | "essentials";
  /** What the customer is told when the conversation is handed to the business's staff, in the business's own words. */
  handoffMessage?: string;
};
export const handoffMessageLimit = 300;
export const defaultCommunicationPolicy: CommunicationPolicy = {
  version: 1, language: "customer", tone: "warm", length: "concise", questions: "when_needed", emoji: "light", productPhotos: "send", productDetails: "helpful",
};
const choices = {
  language: ["customer", "sq", "en"], tone: ["warm", "neutral", "formal"],
  length: ["concise", "balanced"], questions: ["when_needed", "on_request"], emoji: ["none", "light"],
  productPhotos: ["send", "off"], productDetails: ["helpful", "essentials"],
} as const;
export function parseCommunicationPolicy(value: unknown): CommunicationPolicy {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Konfigurimi i komunikimit nuk është i vlefshëm.");
  // Policies saved before the product preferences existed keep their defaults.
  const p: Record<string, unknown> = { productPhotos: defaultCommunicationPolicy.productPhotos, productDetails: defaultCommunicationPolicy.productDetails, ...(value as Record<string, unknown>) };
  if (p.version !== 1 || Object.keys(p).some(key => key !== "version" && key !== "handoffMessage" && !Object.hasOwn(choices, key))
    || Object.entries(choices).some(([key, allowed]) => !(allowed as readonly unknown[]).includes(p[key])))
    throw Error("Konfigurimi i komunikimit nuk është i vlefshëm.");
  if (p.handoffMessage !== undefined && typeof p.handoffMessage !== "string") throw Error("Konfigurimi i komunikimit nuk është i vlefshëm.");
  // An empty message means the default wording.
  const handoffMessage = typeof p.handoffMessage === "string" ? p.handoffMessage.trim() : "";
  if (handoffMessage.length > handoffMessageLimit) throw Error(`Mesazhi i kalimit te stafi duhet të ketë deri në ${handoffMessageLimit} shkronja.`);
  return { version: 1, language: p.language, tone: p.tone, length: p.length, questions: p.questions, emoji: p.emoji, productPhotos: p.productPhotos, productDetails: p.productDetails,
    ...(handoffMessage ? { handoffMessage } : {}) } as CommunicationPolicy;
}
