import { expect, it } from "vitest";
import { applyOwnerFeedback, parseOwnerFeedback, workflowNeedsAttention, type AttentionItem, type FeedbackRow } from "./attention-model";
it("tracks a saved draft until it matches the published graph", () => {
  const graph = { name: "Porosia", nodes: [] };
  expect(workflowNeedsAttention(graph, null)).toBe(true);
  expect(workflowNeedsAttention(graph, { ...graph, name: "Old" })).toBe(true);
  expect(workflowNeedsAttention(graph, graph)).toBe(false);
});

const item = (id: string, title = id): AttentionItem => ({ id, kind: "handoff", title, detail: "", href: "/", action: "Hap" });
const print = (entry: Pick<AttentionItem, "title">) => entry.title;
const row = (source_id: string, state: string, fingerprint: string, at: string, snoozed_until: string | null = null): FeedbackRow => ({ source_id, state, fingerprint, snoozed_until, created_at: at });
const now = Date.parse("2026-12-04T12:00:00Z");

it("keeps a snoozed item away until its time, then shows it again", () => {
  const rows = [row("a", "snoozed", "a", "2026-12-04T11:00:00Z", "2026-12-05T11:00:00Z")];
  expect(applyOwnerFeedback([item("a")], rows, print, now)).toEqual([]);
  expect(applyOwnerFeedback([item("a")], rows, print, Date.parse("2026-12-05T12:00:00Z"))).toHaveLength(1);
});

it("follows the latest choice, and a resolution by the evidence ends an earlier dismissal", () => {
  const dismissed = row("a", "dismissed", "a", "2026-12-02T10:00:00Z");
  expect(applyOwnerFeedback([item("a")], [dismissed, row("a", "useful", "a", "2026-12-01T10:00:00Z")], print, now)).toEqual([]);
  expect(applyOwnerFeedback([item("a")], [dismissed, row("a", "resolved", "a", "2026-12-03T10:00:00Z")], print, now)).toEqual([item("a")]);
});

it("marks the owner's useful or opened item only while it is unchanged, and never another item", () => {
  expect(applyOwnerFeedback([item("a"), item("b")], [row("a", "useful", "a", "2026-12-04T10:00:00Z")], print, now))
    .toEqual([{ ...item("a"), feedback: "useful" }, item("b")]);
  expect(applyOwnerFeedback([item("a", "changed")], [row("a", "acknowledged", "a", "2026-12-04T10:00:00Z")], print, now)).toEqual([item("a", "changed")]);
});

it("accepts only an owner's choice: resolution, a dismissal without why, or a reason on another choice are refused", () => {
  expect(parseOwnerFeedback({ sourceId: "a", state: "dismissed", reason: "not_important" })).toEqual({ sourceId: "a", feedback: { state: "dismissed", reason: "not_important" } });
  expect(parseOwnerFeedback({ sourceId: "a", state: "snoozed" })).toEqual({ sourceId: "a", feedback: { state: "snoozed" } });
  for (const body of [{ sourceId: "a", state: "resolved" }, { sourceId: "a", state: "dismissed" }, { sourceId: "a", state: "useful", reason: "incorrect" }, { state: "useful" }, null])
    expect(parseOwnerFeedback(body)).toBeNull();
});

// The same lifecycle the daily SQL check was run through on 4 Dec, seen from Kreu.
it("follows an item through dismissal, change, snooze, expiry and resolution on Kreu", () => {
  const at = (hours: number) => new Date(now + hours * 3600_000).toISOString();
  const two = item("x", "2 gabime"), three = item("x", "3 gabime");
  const rows: FeedbackRow[] = [row("x", "dismissed", "2 gabime", at(0))];
  expect(applyOwnerFeedback([two], rows, print, now + 3600_000)).toEqual([]);
  expect(applyOwnerFeedback([three], rows, print, now + 3600_000)).toEqual([three]);
  rows.push(row("x", "snoozed", "3 gabime", at(2), at(26)));
  expect(applyOwnerFeedback([three], rows, print, now + 3 * 3600_000)).toEqual([]);
  expect(applyOwnerFeedback([item("x", "4 gabime")], rows, print, now + 3 * 3600_000)).toEqual([]);
  expect(applyOwnerFeedback([three], rows, print, now + 27 * 3600_000)).toEqual([three]);
  rows.push(row("x", "resolved", "3 gabime", at(30)));
  expect(applyOwnerFeedback([two], rows, print, now + 31 * 3600_000)).toEqual([two]);
});
