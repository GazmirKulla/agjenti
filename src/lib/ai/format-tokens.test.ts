import { expect, it } from "vitest";
import { formatTokens } from "./format-tokens";

it.each([
  [0, "0"],
  [999, "999"],
  [1_000, "1K"],
  [12_500, "12.5K"],
  [999_950, "1M"],
  [1_250_000, "1.3M"],
])("displays %i tokens as %s", (tokens, label) => {
  expect(formatTokens(tokens)).toBe(label);
});
