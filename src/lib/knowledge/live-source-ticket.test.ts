import { beforeEach, expect, it, vi } from "vitest";
import { openFoundSource, sealFoundSource, TICKET_MS } from "./live-source-ticket";
beforeEach(() => { vi.stubEnv("TOKEN_ENCRYPTION_KEY", "a".repeat(64)); });
const source = { url: "https://www.bankofalbania.org/Tregjet/Kursi_zyrtar_i_kembimit/", purpose: "Kursi zyrtar EUR/ALL", maxAgeMinutes: 360, publisher: "Banka e Shqipërisë" };

it("gives back only a source this server found, for the same business and person, while it is fresh", () => {
  const ticket = sealFoundSource("business", "owner", source, 1000);
  expect(openFoundSource(ticket, "business", "owner", 2000)).toEqual(source);
  expect(openFoundSource(ticket, "other-business", "owner", 2000)).toBeNull();
  expect(openFoundSource(ticket, "business", "someone-else", 2000)).toBeNull();
  expect(openFoundSource(ticket, "business", "owner", 1000 + TICKET_MS + 1)).toBeNull();
  expect(openFoundSource(`${ticket.slice(0, -4)}AAAA`, "business", "owner", 2000)).toBeNull();
  // An address the owner typed is not a ticket.
  expect(openFoundSource(JSON.stringify(source), "business", "owner", 2000)).toBeNull();
});
