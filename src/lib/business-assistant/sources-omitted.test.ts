import { expect, it } from "vitest";
import { applyCitations } from "./citations";
import { newReaderTurn } from "./readers";
import { parseBlocks } from "./blocks";

/** The L2 shape (17 Dec): one follow_up read, 13 records cited in reading order. */
function turnWith(n: number) {
  const turn = newReaderTurn();
  for (let i = 1; i <= n; i++) turn.citations.set(`follow_up:${i}`, { marker: `c${i}`, cls: "verified",
    citation: { type: "follow_up", id: `id${i}`, label: i <= 8 ? `Ndjekje ${i}` : `Porosia #10${i}`, href: `/b/zana/orders?order=id${i}` } });
  return turn;
}
const markers = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, k) => `[c${from + k}]`).join(" ");

it("13 unique cited records: 8 listed, 5 named in the note, every [n] kept in the text, counted before and after the cap", () => {
  const text = `Përgjigju klientëve ${markers(1, 7)}. Kontrollo porositë ${markers(8, 13)}.`;
  const reply = applyCitations(text, turnWith(13));
  // Numbering preserved: nothing removed silently.
  expect(reply.message).toBe("Përgjigju klientëve [1] [2] [3] [4] [5] [6] [7]. Kontrollo porositë [8] [9] [10] [11] [12] [13].");
  expect(reply).toMatchObject({ cited: 8, citedUnique: 13, omitted: 5, fabricated: 0 });
  expect(reply.block!.items.map(i => i.label)).toEqual(Array.from({ length: 8 }, (_, i) => `${i + 1}. Ndjekje ${i + 1}`));
  expect(reply.block!.note).toBe("Pa vend si burime më vete: 9. Porosia #109; 10. Porosia #1010; 11. Porosia #1011; 12. Porosia #1012; 13. Porosia #1013.");
  expect(parseBlocks([reply.block!])).toEqual([reply.block]); // within the existing block limits
});

it("the same record cited twice counts once; 8 or fewer unique need no note (as before)", () => {
  const reply = applyCitations(`A ${markers(1, 8)}. B [c3] [c8].`, turnWith(8));
  expect(reply.message).toBe("A [1] [2] [3] [4] [5] [6] [7] [8]. B [3] [8].");
  expect(reply).toMatchObject({ cited: 8, citedUnique: 8, omitted: 0 });
  expect(reply.block!.note).toBeUndefined();
});

it("a long omission past the note's 400 characters falls back to numbers, still naming every one", () => {
  const turn = newReaderTurn();
  for (let i = 1; i <= 30; i++) turn.citations.set(`k${i}`, { marker: `c${i}`, cls: "verified", citation: { type: "order", id: `${i}`, label: `Porosia me një emërtim të gjatë #${1000 + i}`, href: `/b/z/orders?order=${i}` } });
  const reply = applyCitations(markers(1, 30), turn);
  expect(reply).toMatchObject({ cited: 8, citedUnique: 30, omitted: 22 });
  expect(reply.block!.note!.length).toBeLessThanOrEqual(400);
  expect(reply.block!.note).toMatch(/burimet \d+–30\.$/);
});
