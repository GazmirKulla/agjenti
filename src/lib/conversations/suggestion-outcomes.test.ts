import { describe, expect, it } from "vitest";
import { sameText, suggestionOutcomes, summarizeOutcomes, type StoredMessage, type StoredSuggestion } from "./suggestion-outcomes";

const at = (minutes: number) => new Date(Date.UTC(2026, 11, 17, 10, 0) + minutes * 60_000).toISOString();
const suggestion = (id: string, minutes: number, reply = "Çmimi është 1200 ALL.", conversation = "c1"): StoredSuggestion =>
  ({ id, business_id: "b1", conversation_id: conversation, reply, created_at: at(minutes) });
const owner = (minutes: number, body: string, sentVia: string | null = null, status = "sent", conversation = "c1"): StoredMessage =>
  ({ conversation_id: conversation, direction: "outbound", source: "staff", sent_via: sentVia, delivery_status: status, body, created_at: at(minutes) });
const customer = (minutes: number, conversation = "c1"): StoredMessage =>
  ({ conversation_id: conversation, direction: "inbound", source: "customer", sent_via: null, delivery_status: null, body: "x", created_at: at(minutes) });
const agent = (minutes: number): StoredMessage =>
  ({ conversation_id: "c1", direction: "outbound", source: "agent", sent_via: null, delivery_status: "sent", body: "y", created_at: at(minutes) });
const one = (s: StoredSuggestion[], m: StoredMessage[]) => suggestionOutcomes(s, m).map(r => [r.id, r.outcome, r.channel]);

describe("suggestion outcomes", () => {
  it("the same text sent by the owner is exact, wherever it was written", () => {
    expect(one([suggestion("s1", 0)], [owner(3, "  Çmimi  është\n1200 ALL. ")])).toEqual([["s1", "exact", "agjenti"]]);
    expect(one([suggestion("s1", 0)], [owner(3, "Çmimi është 1200 ALL.", "instagram_app")])).toEqual([["s1", "exact", "instagram_app"]]);
    expect(one([suggestion("s1", 0)], [owner(3, "Çmimi është 1200 ALL.", "whatsapp_app")])).toEqual([["s1", "exact", "whatsapp_app"]]);
  });

  it("any other owner text is different: not an edit, a rejection or a wrong suggestion", () => {
    expect(one([suggestion("s1", 0)], [owner(5, "Po, e kemi.")])).toEqual([["s1", "different", "agjenti"]]);
    // A paraphrase is still only "different": no meaning is read.
    expect(one([suggestion("s1", 0)], [owner(5, "1200 ALL është çmimi.")])).toEqual([["s1", "different", "agjenti"]]);
  });

  it("only the first owner message counts, and only inside the window", () => {
    expect(one([suggestion("s1", 0)], [owner(5, "Po."), owner(6, "Çmimi është 1200 ALL.")])).toEqual([["s1", "different", "agjenti"]]);
    expect(one([suggestion("s1", 0)], [owner(121, "Çmimi është 1200 ALL.")])).toEqual([["s1", "no_reply", null]]);
    expect(one([suggestion("s1", 0)], [owner(0, "Çmimi është 1200 ALL.")])).toEqual([["s1", "no_reply", null]]); // not after it
  });

  it("one owner message is never attributed to two suggestions", () => {
    const rows = one([suggestion("s1", 0), suggestion("s2", 10)], [owner(20, "Çmimi është 1200 ALL.")]);
    expect(rows).toEqual([["s1", "superseded", null], ["s2", "exact", "agjenti"]]);
    expect(rows.filter(r => r[1] === "exact" || r[1] === "different")).toHaveLength(1);
  });

  it("a customer or Agent message before the owner's reply interrupts the suggestion", () => {
    expect(one([suggestion("s1", 0)], [customer(2), owner(5, "Çmimi është 1200 ALL.")])).toEqual([["s1", "interrupted", null]]);
    expect(one([suggestion("s1", 0)], [agent(2), owner(5, "Çmimi është 1200 ALL.")])).toEqual([["s1", "interrupted", null]]);
  });

  it("campaigns, offer-preference notices and undelivered messages are not replies", () => {
    expect(one([suggestion("s1", 0)], [owner(3, "Çmimi është 1200 ALL.", "campaign"), owner(4, "x", "marketing_preference"), owner(5, "Çmimi është 1200 ALL.", null, "failed")]))
      .toEqual([["s1", "no_reply", null]]);
  });

  it("an empty suggestion is nothing_suggested; other conversations never count", () => {
    expect(one([suggestion("s1", 0, "")], [owner(3, "")])).toEqual([["s1", "nothing_suggested", null]]);
    expect(one([suggestion("s1", 0)], [owner(3, "Çmimi është 1200 ALL.", null, "sent", "c2")])).toEqual([["s1", "no_reply", null]]);
    // A suggestion in another conversation does not end this one's window.
    expect(one([suggestion("s1", 0), suggestion("s2", 10, "z", "c2")], [owner(20, "Çmimi është 1200 ALL.")])).toEqual([["s1", "exact", "agjenti"], ["s2", "no_reply", null]]);
  });

  it("summarizes by outcome and by where the reply was written, with the median delay", () => {
    const rows = suggestionOutcomes([suggestion("s1", 0), suggestion("s2", 0, "a", "c2"), suggestion("s3", 0, "", "c3")],
      [owner(4, "Çmimi është 1200 ALL.", "instagram_app"), owner(8, "b", null, "sent", "c2")]);
    const summary = summarizeOutcomes(rows);
    expect(summary.total).toBe(3);
    expect(summary.outcomes).toMatchObject({ exact: 1, different: 1, nothing_suggested: 1, no_reply: 0 });
    expect(summary.channels.instagram_app).toEqual({ exact: 1, different: 0 });
    expect(summary.channels.agjenti).toEqual({ exact: 0, different: 1 });
    expect(summary.medianAfterMs).toBe(6 * 60_000);
  });

  it("text equality ignores only whitespace runs and the Unicode form", () => {
    expect(sameText("Café ok", "Café  ok")).toBe(true);
    expect(sameText("Çmimi 1200", "çmimi 1200")).toBe(false);
  });
});
