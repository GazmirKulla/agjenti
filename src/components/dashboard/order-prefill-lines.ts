/** The product and quantity of one order item, as a reading of the conversation gives them and as a form line holds them. */
export type ItemSlot = { productId: string; quantity: string };
/** What the last reading put into each line, by line key, so a later reading never undoes what the owner changed. */
export type ShownItems = Record<string, ItemSlot>;

/**
 * Puts the items a reading found into the order's lines, item n into line n. A line takes its item only while it
 * is empty or still holds what the last reading put there; a line the owner changed keeps its place and its item
 * is skipped. Untouched lines an earlier reading filled that this reading no longer has go away; items beyond the
 * lines become new lines, up to `max`. A reading without items changes nothing.
 */
export function placePrefillItems<L extends { key: string }>(lines: L[], items: ItemSlot[], shown: ShownItems, io: {
  slot: (line: L) => ItemSlot;
  /** The line holding the item: `line` itself when it already has the item's product, otherwise a fresh one (keeping its key). */
  fill: (line: L | null, item: ItemSlot) => L;
  max: number;
}): { lines: L[]; shown: ShownItems } {
  if (!items.length) return { lines, shown };
  const next: L[] = [];
  const now: ShownItems = {};
  lines.forEach((line, index) => {
    const slot = io.slot(line);
    const before = shown[line.key];
    const untouched = (!slot.productId && !slot.quantity.trim()) || (before && slot.productId === before.productId && slot.quantity === before.quantity);
    if (!untouched) return void next.push(line);
    const item = items[index];
    if (!item) {
      if (!before) next.push(line);
      return;
    }
    const filled = io.fill(line, item);
    next.push(filled);
    now[filled.key] = item;
  });
  for (let index = lines.length; index < items.length && next.length < io.max; index++) {
    const filled = io.fill(null, items[index]);
    next.push(filled);
    now[filled.key] = items[index];
  }
  return { lines: next, shown: now };
}
