import { describe, expect, it } from "vitest";
import { placePrefillItems, type ItemSlot, type ShownItems } from "./order-prefill-lines";

type Line = { key: string; productId: string; quantity: string; variantId: string };
let keys = 0;
const line = (productId = "", quantity = "", key = `k${++keys}`): Line => ({ key, productId, quantity, variantId: "" });
const io = {
  slot: (l: Line) => ({ productId: l.productId, quantity: l.quantity }),
  fill: (l: Line | null, item: ItemSlot): Line => l && l.productId === item.productId ? { ...l, quantity: item.quantity } : { ...line(item.productId, item.quantity), ...(l ? { key: l.key } : {}) },
  max: 10,
};
const place = (lines: Line[], items: ItemSlot[], shown: ShownItems = {}) => placePrefillItems(lines, items, shown, io);
const puzzle = { productId: "puzzle", quantity: "1" }, frame = { productId: "frame", quantity: "3" };

describe("placePrefillItems", () => {
  it("opens an empty form with every item, in order", () => {
    const first = line();
    const { lines, shown } = place([first], [puzzle, puzzle, frame]);
    expect(lines.map(io.slot)).toEqual([puzzle, puzzle, frame]);
    expect(lines[0].key).toBe(first.key);
    expect(Object.keys(shown)).toHaveLength(3);
  });

  it("never overwrites a line the owner changed, and skips its item", () => {
    const first = line("puzzle", "1");
    const reading = place([first], [puzzle, frame]);
    const changed = reading.lines.map((l, i) => (i === 0 ? { ...l, productId: "mug", variantId: "" } : l));
    const again = place(changed, [puzzle, frame], reading.shown);
    expect(again.lines.map(io.slot)).toEqual([{ productId: "mug", quantity: "1" }, frame]);
    // A quantity the owner typed stays too.
    const typed = reading.lines.map((l, i) => (i === 1 ? { ...l, quantity: "5" } : l));
    expect(place(typed, [puzzle, { ...frame, quantity: "2" }], reading.shown).lines.map(io.slot)).toEqual([puzzle, { productId: "frame", quantity: "5" }]);
  });

  it("keeps the owner's choices on a line whose item did not change", () => {
    const reading = place([line()], [puzzle]);
    const chosen = [{ ...reading.lines[0], variantId: "a4" }];
    expect(place(chosen, [puzzle], reading.shown).lines[0].variantId).toBe("a4");
  });

  it("takes away untouched lines an earlier reading filled that the new one no longer has, never the owner's", () => {
    const reading = place([line()], [puzzle, frame, puzzle]);
    const ownerLine = line("mug", "2");
    const again = place([...reading.lines, ownerLine], [puzzle], reading.shown);
    expect(again.lines.map(io.slot)).toEqual([puzzle, { productId: "mug", quantity: "2" }]);
  });

  it("changes nothing for a reading without items and stops at the limit", () => {
    const lines = [line("puzzle", "2")];
    expect(place(lines, []).lines).toBe(lines);
    const many = Array.from({ length: 5 }, () => puzzle);
    expect(placePrefillItems([line()], many, {}, { ...io, max: 3 }).lines).toHaveLength(3);
  });

  it("fills a line the agent had already chosen, when the agent's value was what the form showed", () => {
    const first = line("frame", "1");
    const { lines } = place([first], [puzzle, frame], { [first.key]: { productId: "frame", quantity: "1" } });
    expect(lines.map(io.slot)).toEqual([puzzle, frame]);
  });
});
