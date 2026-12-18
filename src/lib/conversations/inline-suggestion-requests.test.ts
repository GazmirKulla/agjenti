import { afterEach, expect, it, vi } from "vitest";
import { currentSuggestion, readStoredSuggestion, recordSuggestionEvent } from "./inline-suggestion-requests";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);
afterEach(() => fetchMock.mockReset());

const found = { id: "s1", businessId: "b", conversationId: "c", basedOn: "m1", reply: "Po." };
const respond = (body: unknown, ok = true) => Promise.resolve({ ok, json: async () => body });

it("reads the stored suggestion once for the same conversation state, even when asked at the same time", async () => {
  fetchMock.mockImplementation(() => respond({ suggestion: found }));
  const [a, b] = await Promise.all([readStoredSuggestion("b", "c", "m1"), readStoredSuggestion("b", "c", "m1")]);
  expect(a).toEqual(found);
  expect(b).toEqual(found);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  // GET: a read of what is stored, never a generation
  expect(fetchMock.mock.calls[0][1]).toEqual({ cache: "no-store" });
});

it("reads again for a new message or another conversation", async () => {
  fetchMock.mockImplementation(() => respond({ suggestion: null }));
  await readStoredSuggestion("b", "c", "m1");
  await readStoredSuggestion("b", "c", "m2");
  await readStoredSuggestion("b", "c2", "m2");
  expect(fetchMock.mock.calls.map(call => call[0])).toEqual([
    "/api/businesses/b/conversations/c/suggestion", "/api/businesses/b/conversations/c/suggestion", "/api/businesses/b/conversations/c2/suggestion"]);
});

it("treats a failed read as no suggestion", async () => {
  fetchMock.mockImplementationOnce(() => respond({ error: "x" }, false)).mockImplementationOnce(() => Promise.reject(new Error("offline")));
  expect(await readStoredSuggestion("b", "c", "m3")).toBeNull();
  expect(await readStoredSuggestion("b", "c", "m3")).toBeNull();
});

it("records an interaction by id and code, never the text, and nothing for an unstored suggestion", () => {
  fetchMock.mockImplementation(() => respond({ ok: true }));
  recordSuggestionEvent(found, "accepted");
  recordSuggestionEvent({ ...found, id: null }, "displayed");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0][0]).toBe("/api/businesses/b/conversations/c/suggestion/events");
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ suggestionId: "s1", event: "accepted" });
});

it("the check before sending always asks the server afresh and tells an unknown answer from none", async () => {
  fetchMock.mockImplementation(() => respond({ suggestion: found }));
  await Promise.all([currentSuggestion("b", "c"), currentSuggestion("b", "c")]);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  fetchMock.mockImplementationOnce(() => respond({ suggestion: null })).mockImplementationOnce(() => respond({}, false))
    .mockImplementationOnce(() => Promise.reject(new Error("offline")));
  expect(await currentSuggestion("b", "c")).toBeNull();
  expect(await currentSuggestion("b", "c")).toBeUndefined();
  expect(await currentSuggestion("b", "c")).toBeUndefined();
});
