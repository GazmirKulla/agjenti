/** The settings the instructions can repeat or contradict, with their values as the owner sees them. */
export type ReviewedSetting = "missingKnowledge" | "escalation" | "language" | "tone" | "length" | "emoji";
export const reviewedSettings: Record<ReviewedSetting, { label: string; values: Record<string, string> }> = {
  missingKnowledge: { label: "Kur njohuritë e biznesit nuk e kanë përgjigjen", values: {
    wait: "Pret përgjigjen tënde: Agjenti nuk i shkruan klientit për këtë pyetje", acknowledge: "I thotë klientit se do t’i kthejmë përgjigje më vonë dhe pret përgjigjen tënde; vendimet e biznesit ia kalon stafit",
    handoff: "Ia kalon bisedën stafit" } },
  escalation: { label: "Kur klienti është i pakënaqur ose ankohet, ose përgjigjet e Agjentit nuk po e ndihmojnë pas disa përpjekjeve: a i kalon biseda stafit", values: {
    handoff: "Ia kalon bisedën stafit", notify: "Vazhdon të përgjigjet dhe të njofton ty", off: "Vazhdon si zakonisht" } },
  language: { label: "Gjuha e përgjigjeve", values: { customer: "Gjuha e klientit", sq: "Gjithmonë shqip", en: "Gjithmonë anglisht" } },
  tone: { label: "Toni", values: { warm: "I ngrohtë", neutral: "Neutral", formal: "Formal" } },
  length: { label: "Gjatësia e përgjigjeve", values: { concise: "Përgjigje të shkurtra", balanced: "Shpjegim sipas nevojës" } },
  emoji: { label: "Emoji", values: { light: "Me masë", none: "Pa emoji" } },
};

/** The instructions without one statement: the exact span and the blank space it leaves, with "\n" line breaks. A line left with only its
 * label (text ending in ":") or its list marker goes with it. Shared by the page's preview and the server, which applies the same edit
 * when the owner keeps the setting. */
export function withoutQuote(text: string, quote: string) {
  // Text pasted on some systems keeps "\r\n": lines are read the same way either way.
  const source = text.replace(/\r\n?/g, "\n");
  const at = source.indexOf(quote);
  if (at < 0) return source.trim();
  const lineStart = source.lastIndexOf("\n", at) + 1;
  const lineEnd = source.indexOf("\n", at + quote.length);
  const end = lineEnd < 0 ? source.length : lineEnd;
  const before = source.slice(lineStart, at), after = source.slice(at + quote.length, end);
  const rest = (before + after).trim();
  // The line keeps what is left of it, without the space the statement leaves at its start.
  const line = before.trim() ? before + after : after.trimStart();
  // A line left with only its label or its list marker goes with it.
  const empty = !rest || rest.endsWith(":") || /^([-*•]|\d+[.)])$/.test(rest);
  const edited = empty ? source.slice(0, lineStart) + source.slice(Math.min(end + 1, source.length)) : source.slice(0, lineStart) + line + source.slice(end);
  return edited.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/ {2,}/g, " ").trim();
}
