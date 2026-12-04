import { describe, expect, it } from "vitest";
import { initialSnapshot, type HistoryEntry } from "./contracts";
import { carryRequestBoundary, requestMessages } from "./transition";

// A live turn reads the conversation from the inbox, which replaces the stored history. The customer's earlier
// messages of the current request must still count as evidence (up to 6 within a day), and a finished request's
// messages must not. Before the fix the inbox copy had no times, so at most the previous message counted.
const minute = 60000, now = Date.parse("2026-12-03T18:40:00.000Z");
const user = (content: string, at: number): HistoryEntry => ({ role: "user", content, at });
const agent = (content: string, at: number): HistoryEntry => ({ role: "assistant", content, at });
const snapshot = (history: HistoryEntry[]) => ({ ...initialSnapshot("b", "c", "live"), history });

describe("the customer's earlier messages of the current request", () => {
  it("are all available from the inbox copy, not only the previous one", () => {
    const inbox = [user("Si mund ta porosis?", now - 9 * minute), { ...agent("Më dërgo emrin, telefonin dhe adresën", now - 8 * minute), author: "staff" as const },
      user("Ok", now - 7 * minute), agent("Në rregull.", now - 7 * minute + 5000), user("069 000 0000 . Rruga e Kishës", now - 6 * minute)];
    const history = carryRequestBoundary(inbox, []);
    expect(requestMessages(snapshot(history), now)).toEqual(["Si mund ta porosis?", "Ok", "069 000 0000 . Rruga e Kishës"]);
  });

  it("stop at the end of the last finished request, carried from the stored history by time", () => {
    // The stored history marked the reply that finished an order (written at the turn's time, before it was sent).
    const finishedAt = now - 20 * minute;
    const stored = [user("Po, konfirmoj", finishedAt - 3000), { ...agent("Porosia u krijua.", finishedAt), closed: true as const }];
    const inbox = [user("Dua një bluzë", now - 30 * minute), user("Po, konfirmoj", finishedAt - 3000), agent("Porosia u krijua.", finishedAt + 2000),
      user("Dua edhe një tjetër", now - 5 * minute)];
    const history = carryRequestBoundary(inbox, stored);
    expect(history.filter(entry => entry.closed).map(entry => entry.content)).toEqual(["Po, konfirmoj"]);
    expect(requestMessages(snapshot(history), now)).toEqual(["Dua edhe një tjetër"]);
  });

  it("keeps the boundary from one turn to the next", () => {
    const stored = [user("Po, konfirmoj", now - 20 * minute), { ...agent("Porosia u krijua.", now - 19 * minute), closed: true as const }];
    const inbox = [user("Po, konfirmoj", now - 20 * minute), agent("Porosia u krijua.", now - 19 * minute), user("Përshëndetje", now - minute)];
    const once = carryRequestBoundary(inbox, stored);
    expect(carryRequestBoundary(inbox, once)).toEqual(once);
  });

  it("ignores a boundary older than everything in the window, and messages older than a day", () => {
    const stored = [{ ...agent("Porosia u krijua.", now - 3 * 24 * 60 * minute), closed: true as const }];
    const inbox = [user("dje", now - 25 * 60 * minute), user("sot", now - minute)];
    expect(requestMessages(snapshot(carryRequestBoundary(inbox, stored)), now)).toEqual(["sot"]);
  });

  it("drops a stale closed marker the inbox copy carried", () => {
    const inbox = [{ ...user("e vjetër", now - 10 * minute), closed: true as const }, user("e re", now - minute)];
    expect(requestMessages(snapshot(carryRequestBoundary(inbox, [])), now)).toEqual(["e vjetër", "e re"]);
  });
});
