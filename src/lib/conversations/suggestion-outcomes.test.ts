import { describe, expect, it } from "vitest";
import { sameText, suggestionOutcomes, summarizeOutcomes, type StoredMessage, type StoredSuggestion } from "./suggestion-outcomes";

const at = (minutes: number) => new Date(Date.UTC(2026, 11, 17, 10, 0) + minutes * 60_000).toISOString();
/** Long after every window: all closed unless a test sets `now`. */
const LATER = Date.UTC(2026, 11, 18);
const suggestion = (id: string, minutes: number, reply = "Çmimi është 1200 ALL.", conversation = "c1", business = "b1"): StoredSuggestion =>
  ({ id, business_id: business, conversation_id: conversation, reply, created_at: at(minutes) });
const owner = (minutes: number, body: string, sentVia: string | null = null, status = "sent", conversation = "c1", business = "b1"): StoredMessage =>
  ({ business_id: business, conversation_id: conversation, direction: "outbound", source: "staff", sent_via: sentVia, delivery_status: status, body, created_at: at(minutes) });
const customer = (minutes: number, conversation = "c1"): StoredMessage =>
  ({ business_id: "b1", conversation_id: conversation, direction: "inbound", source: "customer", sent_via: null, delivery_status: null, body: "x", created_at: at(minutes) });
const agent = (minutes: number): StoredMessage =>
  ({ business_id: "b1", conversation_id: "c1", direction: "outbound", source: "agent", sent_via: null, delivery_status: "sent", body: "y", created_at: at(minutes) });
const one = (s: StoredSuggestion[], m: StoredMessage[], now = LATER) => suggestionOutcomes(s, m, now).map(r => [r.id, r.outcome, r.channel]);

describe("suggestion outcomes", () => {
  it("the same text sent by the owner is exact, wherever it was written", () => {
    expect(one([suggestion("s1", 0)], [owner(3, "  Çmimi  është\n1200 ALL. ")])).toEqual([["s1", "exact", "agjenti"]]);
    expect(one([suggestion("s1", 0)], [owner(3, "Çmimi është 1200 ALL.", "instagram_app")])).toEqual([["s1", "exact", "instagram_app"]]);
    expect(one([suggestion("s1", 0)], [owner(3, "Çmimi është 1200 ALL.", "whatsapp_app")])).toEqual([["s1", "exact", "whatsapp_app"]]);
    expect(one([suggestion("s1", 0)], [owner(3, "Çmimi është 1200 ALL.", "messenger_app")])).toEqual([["s1", "exact", "other"]]);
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

  it("a window still open is window_open, never no_reply; a reply already seen in it still counts", () => {
    expect(one([suggestion("s1", 0)], [], Date.parse(at(30)))).toEqual([["s1", "window_open", null]]);
    expect(one([suggestion("s1", 0)], [owner(10, "Po.")], Date.parse(at(30)))).toEqual([["s1", "different", "agjenti"]]);
    // Observed only until `now` (a capped read): a message after it is not counted, the window stays open.
    expect(one([suggestion("s1", 0)], [owner(40, "Po.")], Date.parse(at(30)))).toEqual([["s1", "window_open", null]]);
    // A later suggestion not yet observed does not supersede.
    expect(one([suggestion("s1", 0), suggestion("s2", 50)], [], Date.parse(at(30))).map(r => r[1])).toEqual(["window_open", "window_open"]);
  });

  it("one owner message is never attributed to two suggestions", () => {
    const rows = one([suggestion("s1", 0), suggestion("s2", 10)], [owner(20, "Çmimi është 1200 ALL.")]);
    expect(rows).toEqual([["s1", "superseded", null], ["s2", "exact", "agjenti"]]);
    expect(rows.filter(r => r[1] === "exact" || r[1] === "different")).toHaveLength(1);
  });

  it("equal timestamps are ordered deterministically and conservatively", () => {
    // Two suggestions at the same instant: id order, the first superseded, input order irrelevant.
    const a = one([suggestion("s2", 0), suggestion("s1", 0)], [owner(5, "Po.")]);
    const b = one([suggestion("s1", 0), suggestion("s2", 0)], [owner(5, "Po.")]);
    expect(a).toEqual([["s1", "superseded", null], ["s2", "different", "agjenti"]]);
    expect(b).toEqual(a);
    // A customer and the owner at the same instant: interrupted, whatever the input order.
    expect(one([suggestion("s1", 0)], [owner(5, "Çmimi është 1200 ALL."), customer(5)])).toEqual([["s1", "interrupted", null]]);
    // A message at the instant of the next suggestion belongs to neither.
    expect(one([suggestion("s1", 0), suggestion("s2", 10)], [owner(10, "Çmimi është 1200 ALL.")])).toEqual([["s1", "superseded", null], ["s2", "no_reply", null]]);
  });

  it("a customer or Agent message before the owner's reply interrupts the suggestion", () => {
    expect(one([suggestion("s1", 0)], [customer(2), owner(5, "Çmimi është 1200 ALL.")])).toEqual([["s1", "interrupted", null]]);
    expect(one([suggestion("s1", 0)], [agent(2), owner(5, "Çmimi është 1200 ALL.")])).toEqual([["s1", "interrupted", null]]);
  });

  it("campaigns, offer-preference notices and undelivered messages are not replies", () => {
    expect(one([suggestion("s1", 0)], [owner(3, "Çmimi është 1200 ALL.", "campaign"), owner(4, "x", "marketing_preference"), owner(5, "Çmimi është 1200 ALL.", null, "failed")]))
      .toEqual([["s1", "no_reply", null]]);
  });

  it("an empty suggestion is nothing_suggested; other conversations and other businesses never count", () => {
    expect(one([suggestion("s1", 0, "")], [owner(3, "")])).toEqual([["s1", "nothing_suggested", null]]);
    expect(one([suggestion("s1", 0, "  ")], [owner(3, "x")])).toEqual([["s1", "nothing_suggested", null]]);
    expect(one([suggestion("s1", 0)], [owner(3, "Çmimi është 1200 ALL.", null, "sent", "c2")])).toEqual([["s1", "no_reply", null]]);
    expect(one([suggestion("s1", 0)], [owner(3, "Çmimi është 1200 ALL.", null, "sent", "c1", "b2")])).toEqual([["s1", "no_reply", null]]);
    // A suggestion in another conversation does not end this one's window.
    expect(one([suggestion("s1", 0), suggestion("s2", 10, "z", "c2")], [owner(20, "Çmimi është 1200 ALL.")])).toEqual([["s1", "exact", "agjenti"], ["s2", "no_reply", null]]);
  });

  it("an empty suggestion still ends the window of the one before it", () => {
    expect(one([suggestion("s1", 0), suggestion("s2", 10, "")], [owner(20, "Çmimi është 1200 ALL.")])).toEqual([["s1", "superseded", null], ["s2", "nothing_suggested", null]]);
  });

  it("summarizes by outcome and by where the reply was written, with the median delay", () => {
    const rows = suggestionOutcomes([suggestion("s1", 0), suggestion("s2", 0, "a", "c2"), suggestion("s3", 0, "", "c3")],
      [owner(4, "Çmimi është 1200 ALL.", "instagram_app"), owner(8, "b", null, "sent", "c2")], LATER);
    const summary = summarizeOutcomes(rows);
    expect(summary.total).toBe(3);
    expect(summary.outcomes).toMatchObject({ exact: 1, different: 1, nothing_suggested: 1, no_reply: 0, window_open: 0 });
    expect(summary.channels.instagram_app).toEqual({ exact: 1, different: 0 });
    expect(summary.channels.agjenti).toEqual({ exact: 0, different: 1 });
    expect(summary.medianAfterMs).toBe(6 * 60_000);
  });

  it("text equality ignores only whitespace runs and the Unicode form", () => {
    expect(sameText("Café ok", "Café  ok")).toBe(true);
    expect(sameText("Çmimi 1200", "çmimi 1200")).toBe(false);
  });
});
