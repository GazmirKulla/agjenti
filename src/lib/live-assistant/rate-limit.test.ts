import { expect, it } from "vitest";
import { createRateLimiter } from "./rate-limit";

it("limits each person on their own, in every window, and says how long to wait", () => {
  const limit = createRateLimiter([{ max: 2, windowMs: 1_000 }, { max: 3, windowMs: 10_000 }]);
  expect([limit("a", 0), limit("a", 100)]).toEqual([null, null]);
  expect(limit("a", 200)).toBe(1);
  expect(limit("b", 200)).toBeNull();
  // A refused request is not counted.
  expect(limit("a", 1_001)).toBeNull();
  expect(limit("a", 5_000)).toBe(5);
  expect(limit("a", 10_001)).toBeNull();
});
