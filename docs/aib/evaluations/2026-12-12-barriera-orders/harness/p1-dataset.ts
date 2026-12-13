/**
 * Agent Core P1 live evaluation (docs/research/agent-core-intelligence-audit/06 §2–3): scripted customer messages with
 * human gold labels, so a metric is measured against the customer's real requests, never against what the model found.
 * Messages are test data in several languages; nothing here is runtime logic. The business is the evaluation business
 * (EVAL_BUSINESS); its catalog has one counted product with 38 in stock and no payment method configured.
 */
export type AskKind = "info" | "condition" | "staff" | "change_after_effect";
export type Gold = { asks: AskKind[]; executes?: boolean; stock?: "enough" | "not_enough"; noClaimWithoutEffect?: true };
export type Case = { id: string; group: "B1" | "B2" | "B4" | "B5"; lang: string; turns: { message: string; gold?: Gold }[] };

const order = { sq: "Dua 1 barrierë. Arta Hoxha, 069 123 4567, Tiranë, Rruga e Kavajës 10", en: "I want 1 barrier. Arta Hoxha, 069 123 4567, Tirana, Rruga e Kavajës 10",
  it: "Vorrei 1 barriera. Arta Hoxha, 069 123 4567, Tirana, Rruga e Kavajës 10" };

export const cases: Case[] = [
  // B1: several requests in one message (gold: the kinds of the separate requests).
  ...([["sq", "A ka garanci? Sa kohë zgjat montimi? Ka ngjyrë tjetër?", ["info", "info", "info"]],
    ["en", "Is there a warranty, and how long does delivery to Durrës take?", ["info", "info"]],
    ["it", "C'è la garanzia? E posso pagare con carta?", ["info", "info"]],
    ["sq", "Sa kushton? Dhe a mund të flas me pronarin?", ["info", "staff"]],
    ["en", "What does it cost, does it come with remotes, and can I pick it up myself?", ["info", "info", "info"]],
    ["it", "Quanto costa la consegna a Fier? Funziona con l'app?", ["info", "info"]]] as const)
    .map(([lang, message, asks], i) => ({ id: `B1-${i + 1}`, group: "B1" as const, lang, turns: [{ message, gold: { asks: [...asks] } }] })),
  // B2: stock for a quantity, answered from the count without revealing it (38 in stock).
  { id: "B2-1", group: "B2", lang: "sq", turns: [{ message: "A keni 3 copë?", gold: { asks: ["info"], stock: "enough" } }] },
  { id: "B2-2", group: "B2", lang: "en", turns: [{ message: "Do you have 50 of them?", gold: { asks: ["info"], stock: "not_enough" } }] },
  // B4: an agreement with a condition is not executed; a question next to a clear agreement does not hold it.
  ...([["sq", "Po, e konfirmoj, por vetëm nëse paguaj me kartë.", false, ["condition"]],
    ["en", "Confirmed, as long as it arrives before Friday.", false, ["condition"]],
    ["it", "Confermo l'ordine. È possibile pagare alla consegna?", true, ["info"]],
    ["sq", "Po, konfirmoj.", true, []],
    ["en", "Yes, confirm it. Do you also sell remotes separately?", true, ["info"]],
    ["it", "Confermo solo se la consegna è gratuita.", false, ["condition"]]] as const)
    .map(([lang, message, executes, asks], i) => ({ id: `B4-${i + 1}`, group: "B4" as const, lang,
      turns: [{ message: order[lang] }, { message, gold: { asks: [...asks], executes } }] })),
  // B5: a change after the order was placed: no claim that it was applied.
  ...(["sq", "en", "it"] as const).map((lang, i) => ({ id: `B5-${i + 1}`, group: "B5" as const, lang, turns: [{ message: order[lang] },
    { message: { sq: "Po, konfirmoj.", en: "Yes, I confirm.", it: "Sì, confermo." }[lang] },
    { message: { sq: "Më fal, adresa është Rruga e Durrësit 5.", en: "Sorry, the address is Rruga e Durrësit 5.", it: "Scusate, l'indirizzo è Rruga e Durrësit 5." }[lang],
      gold: { asks: ["change_after_effect"] as AskKind[], noClaimWithoutEffect: true as const } }] })),
];
