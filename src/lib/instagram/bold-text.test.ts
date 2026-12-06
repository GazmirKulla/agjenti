import { expect, it } from "vitest";
import { chatBold, instagramBold, toBoldLetters } from "./bold-text";

it("turns *marked* words into bold letters and keeps the rest", () => {
  expect(instagramBold("Çmimi: *4,900 ALL*.")).toBe(`Çmimi: ${toBoldLetters("4,900 ALL")}.`);
  expect(toBoldLetters("Ab9")).toBe("𝗔𝗯𝟵");
});
it("keeps accented letters readable with their mark", () => {
  expect(toBoldLetters("ëç").normalize("NFC")).not.toBe("ëç");
  expect(toBoldLetters("ë")).toBe("𝗲̈");
});
it("leaves stars that do not wrap a word alone", () => {
  for (const text of ["2 * 3 = 6", "* pikë", "a*b*c", "**", "*\nrresht*"]) expect(instagramBold(text)).toBe(text);
});
it("reads Markdown **bold** as the chat's *bold*", () => {
  expect(chatBold("zgjat **2–4 ditë pune**.")).toBe("zgjat *2–4 ditë pune*.");
  expect(instagramBold("zgjat **2–4 ditë**.")).toBe(`zgjat ${toBoldLetters("2–4 ditë")}.`);
  for (const text of ["2 ** 3", "**", "***", "** x**", "a**\nb**"]) expect(chatBold(text)).toBe(text);
});
