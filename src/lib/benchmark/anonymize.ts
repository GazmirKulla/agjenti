/**
 * Anonymization of a production conversation before it becomes a benchmark case. Two kinds of redaction only:
 * - by format: e-mail addresses, web links, and runs of digits long enough to be a phone, card, account or ID number
 *   (the same value gets the same placeholder throughout, so the case keeps who said which number);
 * - by the reviewer: the exact names, places and other identifying words they mark, replaced everywhere.
 * Nothing is guessed from meaning: a name the reviewer does not mark stays, so the reviewer reads the result before
 * it is stored. Prices and short numbers (quantities, sizes, times) are kept: the case usually depends on them.
 */
export type Speaker = "customer" | "agent" | "staff";
export type CaseMessage = { from: Speaker; text: string };
export type Anonymized = { messages: CaseMessage[]; redactions: Record<string, number> };

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu;
const LINK = /\bhttps?:\/\/[^\s]+|\bwww\.[^\s]+/giu;
/** Seven or more digits, allowing spaces, dots, dashes and a leading +, as phone and account numbers are written. */
const LONG_NUMBER = /\+?\d(?:[\s.-]?\d){6,}/gu;

export function anonymizeConversation(messages: readonly CaseMessage[], marked: readonly string[] = []): Anonymized {
  const redactions: Record<string, number> = {};
  const seen = new Map<string, string>();
  const placeholder = (kind: string, value: string) => {
    const key = `${kind}:${value.replace(/[\s.-]/g, "").toLocaleLowerCase()}`;
    let found = seen.get(key);
    if (!found) {
      redactions[kind] = (redactions[kind] ?? 0) + 1;
      found = `[${kind}_${redactions[kind]}]`;
      seen.set(key, found);
    }
    return found;
  };
  // Longest marks first, so "Elira Hoxha" is replaced before "Elira".
  const marks = [...new Set(marked.map(m => m.trim()).filter(m => m.length >= 2))].sort((a, b) => b.length - a.length);
  const out = messages.map(message => {
    let text = message.text.replace(EMAIL, v => placeholder("EMAIL", v)).replace(LINK, v => placeholder("LINK", v)).replace(LONG_NUMBER, v => placeholder("NUMBER", v));
    for (const mark of marks) text = text.split(mark).join(placeholder("MARKED", mark));
    return { from: message.from, text };
  });
  return { messages: out, redactions };
}

const PREFIX: Record<string, Speaker> = { k: "customer", a: "agent", s: "staff" };
/**
 * Reads a pasted conversation, one message per line, each starting with its author's letter and a colon
 * (K: customer, A: agent, S: staff); a line without one continues the message above. Null when a line has no
 * author to belong to.
 */
export function readPastedConversation(text: string): CaseMessage[] | null {
  const messages: CaseMessage[] = [];
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const match = /^([KkAaSs])\s*:\s*(.*)$/u.exec(line);
    if (match) messages.push({ from: PREFIX[match[1].toLowerCase()], text: match[2] });
    else if (messages.length) messages[messages.length - 1].text += `\n${line}`;
    else return null;
  }
  return messages.length ? messages : null;
}
