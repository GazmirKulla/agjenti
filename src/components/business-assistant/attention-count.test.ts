import { expect, it } from "vitest";
import { attentionCountLabel } from "./attention";

it("names how many follow-ups are open", () => {
  expect(attentionCountLabel(1)).toBe("1 punë për t’u ndjekur");
  expect(attentionCountLabel(3)).toBe("3 punë për t’u ndjekur");
});
