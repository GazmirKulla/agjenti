/**
 * Instagram shows no bold, so a reply written with *bold* (the same mark WhatsApp uses) goes to Instagram in
 * Mathematical Sans-Serif Bold letters. Accented letters keep their mark as a combining character (ë, ç); anything
 * without a bold form stays as it is. Only the text sent to Instagram changes: the stored reply keeps *bold*.
 */
const UPPER_A = 0x1d5d4;
const LOWER_A = 0x1d5ee;
const DIGIT_0 = 0x1d7ec;

function boldChar(char: string) {
  const code = char.codePointAt(0)!;
  if (code >= 65 && code <= 90) return String.fromCodePoint(UPPER_A + code - 65);
  if (code >= 97 && code <= 122) return String.fromCodePoint(LOWER_A + code - 97);
  if (code >= 48 && code <= 57) return String.fromCodePoint(DIGIT_0 + code - 48);
  return char;
}

export function toBoldLetters(text: string) {
  return Array.from(text.normalize("NFD"), boldChar).join("");
}

/** *word* → bold letters, when the marks wrap text that starts and ends with a non-space on one line. */
export function instagramBold(text: string) {
  return chatBold(text).replace(/(^|[^\p{L}\p{N}*])\*(?=\S)([^*\n]*?\S)\*(?![\p{L}\p{N}*])/gu, (_match, before: string, inner: string) => before + toBoldLetters(inner));
}

/** Markdown **bold** written for a chat (Instagram, WhatsApp) becomes the chat's own *bold*; other stars stay. */
export function chatBold(text: string) {
  return text.replace(/(^|[^*])\*\*(?=\S)([^*\n]*?\S)\*\*(?!\*)/g, (_match, before: string, inner: string) => `${before}*${inner}*`);
}
