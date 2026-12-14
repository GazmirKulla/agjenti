import { describe, expect, it } from "vitest";
import { applyEvent, keepAfterDrop, photoItemId, ResponseQueue, seedEvents, spokenTurns, withSpeakers, type ServerEvent, type Turn } from "./conversation";

const play = (events: ServerEvent[]) => events.reduce(applyEvent, [] as Turn[]);

describe("turns from server events", () => {
  it("keeps the spoken order when the transcript arrives after the answer has begun", () => {
    const turns = play([
      { type: "input_audio_buffer.committed", item_id: "u1" },
      { type: "response.output_text.delta", item_id: "a1", delta: "Yes, " },
      { type: "conversation.item.input_audio_transcription.completed", item_id: "u1", transcript: "A jeni hapur nesër?" },
      { type: "response.output_text.delta", item_id: "a1", delta: "until six." },
      { type: "response.output_text.done", item_id: "a1", text: "Yes, until six." },
    ]);
    expect(turns).toEqual([
      { id: "u1", role: "user", text: "A jeni hapur nesër?", done: true },
      { id: "a1", role: "assistant", text: "Yes, until six.", done: true },
    ]);
  });

  it("ignores events it does not read", () => {
    const turns: Turn[] = [];
    expect(applyEvent(turns, { type: "rate_limits.updated" })).toBe(turns);
    expect(applyEvent(turns, { type: "response.content_part.added", item_id: "a1" })).toBe(turns);
  });

  it("carries finished turns to a new call and leaves out a half-written answer and speech without text", () => {
    const kept = keepAfterDrop([
      { id: "u1", role: "user", text: "Ciao", done: true },
      { id: "a1", role: "assistant", text: "Hello.", done: true },
      { id: "u2", role: "user", text: "", done: false },
      { id: "u3", role: "user", text: "Quanto costa?", done: true },
      { id: "a2", role: "assistant", text: "It co", done: false },
    ]);
    expect(kept.map(turn => turn.id)).toEqual(["u1", "a1", "u3"]);
    expect(seedEvents(kept).map(event => [event.item.role, event.item.content[0].type])).toEqual([["user", "input_text"], ["assistant", "output_text"], ["user", "input_text"]]);
  });
});

it("puts speakers on the turns they were judged for, also when the conversation has moved on", () => {
  const turn = (id: string, role: Turn["role"], done = true): Turn => ({ id, role, text: id, done });
  const turns = [turn("u1", "user"), turn("a1", "assistant"), turn("u2", "user"), turn("u3", "user", false)];
  const judged = spokenTurns(turns);
  expect(judged.map(item => item.id)).toEqual(["u1", "u2"]);
  const later = [...turns.slice(1), turn("u4", "user")];
  expect(withSpeakers(later, judged, ["A", "B"]).map(item => item.speaker)).toEqual([undefined, "B", undefined, undefined]);
  expect(withSpeakers(later, judged, ["A"])).toBe(later);
});

describe("one response at a time", () => {
  const setup = () => {
    const sent: { event_id: string }[] = [];
    return { sent, queue: new ResponseQueue(event => sent.push(event)) };
  };
  const committed = { type: "input_audio_buffer.committed", item_id: "u" };

  it("answers speech that came during an answer once, after it ends", () => {
    const { sent, queue } = setup();
    queue.handle(committed);
    queue.handle({ type: "response.created" });
    queue.handle(committed);
    queue.handle(committed);
    expect(sent).toHaveLength(1);
    queue.handle({ type: "response.done" });
    expect(sent).toHaveLength(2);
    queue.handle({ type: "response.done" });
    expect(sent).toHaveLength(2);
  });

  it("goes on after its request is refused, and waits when another response was running", () => {
    const { sent, queue } = setup();
    queue.handle(committed);
    queue.handle({ type: "error", error: { code: "other", event_id: sent[0].event_id } });
    queue.handle(committed);
    expect(sent).toHaveLength(2);
    queue.handle({ type: "error", error: { code: "conversation_already_has_active_response", event_id: sent[1].event_id } });
    expect(sent).toHaveLength(2);
    queue.handle({ type: "response.done" });
    expect(sent).toHaveLength(3);
  });

  it("forgets waiting speech on clear", () => {
    const { sent, queue } = setup();
    expect(queue.clear()).toBe(false);
    queue.handle(committed);
    queue.handle(committed);
    expect(queue.clear()).toBe(true);
    queue.handle({ type: "response.done" });
    expect(sent).toHaveLength(1);
  });
});

it("gives a new call the photos again, in their place and under the same id", () => {
  const photo = "11111111-1111-4111-8111-111111111111";
  const id = photoItemId(photo);
  const kept = keepAfterDrop([{ id: "u1", role: "user", text: "Look at this", done: true }, { id, role: "user", text: "", done: true, photo }]);
  const [, event] = seedEvents(kept, new Map([[photo, "data:image/jpeg;base64,AA"]]));
  expect(event.item).toMatchObject({ id, role: "user", content: [{ type: "input_text" }, { type: "input_image", image_url: "data:image/jpeg;base64,AA" }] });
  expect(id.length).toBeLessThanOrEqual(32);
});
