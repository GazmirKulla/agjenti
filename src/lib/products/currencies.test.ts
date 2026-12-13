import { expect, it } from "vitest";
import { customerAmounts } from "./currencies";

it("writes Lek after an amount in ALL and touches nothing else", () => {
  expect(customerAmounts("Kushton *3500 ALL*, dërgesa 200ALL; 1200–1400 ALL.")).toBe("Kushton *3500 Lek*, dërgesa 200 Lek; 1200–1400 Lek.");
  expect(customerAmounts("38 EUR, ALL in, 3 ALLEN")).toBe("38 EUR, ALL in, 3 ALLEN");
});
