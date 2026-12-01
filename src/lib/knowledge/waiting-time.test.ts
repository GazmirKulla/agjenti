import { expect, it } from "vitest";
import { timeAgo, timeLeft } from "./waiting-time";
const now = Date.parse("2026-12-01T12:00:00Z");
it("says how long the Agent may still write, and nothing once the window lapsed", () => {
  expect(timeLeft("2026-12-02T11:00:00Z", now)).toBe("edhe 23 orë");
  expect(timeLeft("2026-12-01T12:40:00Z", now)).toBe("edhe 40 min");
  expect(timeLeft("2026-12-01T11:59:00Z", now)).toBeNull();
  expect(timeLeft(null, now)).toBeNull();
});
it("says when the customer asked", () => {
  expect(timeAgo("2026-12-01T11:56:00Z", now)).toBe("para 4 min");
  expect(timeAgo("2026-12-01T09:00:00Z", now)).toBe("para 3 orësh");
  expect(timeAgo("2026-11-29T12:00:00Z", now)).toBe("para 2 ditësh");
});
