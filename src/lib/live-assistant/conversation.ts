/** What was said and answered in one live session. It lives only in the page's memory. */
export type Turn = { id: string; role: "user" | "assistant"; text: string; done: boolean; speaker?: Speaker;
  /** A photo the partner added: its id, with no text. */
  photo?: string };
/** A asks, B answers. Judged from the meaning of the conversation, so it may be unclear and may change. */
export type Speaker = "A" | "B" | "unclear";

/** The fields read from Realtime server events; every other event and field is ignored. */
export type ServerEvent = {
  type: string;
  item_id?: string;
  item?: { id?: string };
  delta?: string;
  text?: string;
  transcript?: string;
  response?: { id?: string; status?: string };
  response_id?: string;
  error?: { code?: string | null; event_id?: string | null };
};

const put = (turns: Turn[], id: string, role: Turn["role"], change: (turn: Turn) => Turn): Turn[] =>
  turns.some(turn => turn.id === id)
    ? turns.map(turn => (turn.id === id ? change(turn) : turn))
    : [...turns, change({ id, role, text: "", done: false })];

/** The turns after a server event. A spoken turn takes its place when it ends; its text arrives later. */
export function applyEvent(turns: Turn[], event: ServerEvent): Turn[] {
  const id = event.item_id;
  if (!id) return turns;
  switch (event.type) {
    case "input_audio_buffer.committed":
      return put(turns, id, "user", turn => turn);
    case "conversation.item.input_audio_transcription.delta":
      return put(turns, id, "user", turn => ({ ...turn, text: turn.text + (event.delta ?? "") }));
    case "conversation.item.input_audio_transcription.completed":
      return put(turns, id, "user", turn => ({ ...turn, text: event.transcript ?? turn.text, done: true }));
    case "conversation.item.input_audio_transcription.failed":
      return put(turns, id, "user", turn => ({ ...turn, done: true }));
    case "response.output_text.delta":
      return put(turns, id, "assistant", turn => ({ ...turn, text: turn.text + (event.delta ?? "") }));
    case "response.output_text.done":
      return put(turns, id, "assistant", turn => ({ ...turn, text: event.text ?? turn.text, done: true }));
    default:
      return turns;
  }
}

/** The spoken turns whose speakers are to be judged: the newest ones that fit one request. */
export function spokenTurns(turns: Turn[]): Turn[] {
  return turns.filter(turn => turn.role === "user" && turn.done && turn.text.trim()).slice(-60);
}

/** Puts each judged speaker on its turn; turns removed meanwhile are skipped. */
export function withSpeakers(turns: Turn[], judged: Turn[], speakers: Speaker[]): Turn[] {
  if (judged.length !== speakers.length) return turns;
  const byId = new Map(judged.map((turn, index) => [turn.id, speakers[index]]));
  return turns.map(turn => (byId.has(turn.id) ? { ...turn, speaker: byId.get(turn.id) } : turn));
}

/** What survives a lost connection: finished answers and every spoken turn whose text is known, and the photos. */
export function keepAfterDrop(turns: Turn[]): Turn[] {
  return turns.filter(turn => turn.photo || (turn.text.trim() && (turn.role === "user" || turn.done))).map(turn => ({ ...turn, done: true }));
}

/** The photo's item in a call: at most 32 characters, and the same each time, so a call cannot hold it twice. */
export const photoItemId = (photo: string) => `ph_${photo.replace(/-/g, "").slice(0, 29)}`;

export function photoEvent(photo: string, image: string) {
  const id = photoItemId(photo);
  return {
    type: "conversation.item.create", event_id: id,
    item: { id, type: "message", role: "user", content: [
      { type: "input_text", text: "[Photo added by the partner, who follows this conversation on another device]" },
      { type: "input_image", image_url: image, detail: "high" },
    ] },
  };
}

/** The client events that give a new call the conversation so far. */
export function seedEvents(turns: Turn[], images: ReadonlyMap<string, string> = new Map()) {
  return turns.map(turn => turn.photo && images.has(turn.photo) ? photoEvent(turn.photo, images.get(turn.photo)!) : ({
    type: "conversation.item.create",
    item: { type: "message", role: turn.role, content: [{ type: turn.role === "user" ? "input_text" : "output_text", text: turn.text }] },
  }));
}

/**
 * One response at a time. A turn that ends while an answer is being written waits; when that answer ends, one new
 * response covers everything said meanwhile.
 */
export class ResponseQueue {
  private active = false;
  private waiting = false;
  private requestId = "";
  private count = 0;
  constructor(private readonly send: (event: { type: "response.create"; event_id: string }) => void) {}

  request() {
    if (this.active) { this.waiting = true; return; }
    this.active = true;
    this.requestId = `live_${++this.count}`;
    this.send({ type: "response.create", event_id: this.requestId });
  }

  handle(event: ServerEvent) {
    if (event.type === "input_audio_buffer.committed") this.request();
    else if (event.type === "response.created") this.active = true;
    else if (event.type === "response.done") this.finish();
    else if (event.type === "error" && event.error?.event_id && event.error.event_id === this.requestId) {
      // Another response is still running: ask again when it ends. Any other refusal ends this request.
      if (event.error.code === "conversation_already_has_active_response") this.waiting = true;
      else this.finish();
    }
  }

  /** Something was said or added while an answer was being written, and has no answer of its own yet. */
  get owes() { return this.waiting; }

  /** Forgets what was waiting; true when a response is running and should be cancelled. */
  clear(): boolean {
    this.waiting = false;
    return this.active;
  }

  private finish() {
    this.active = false;
    if (!this.waiting) return;
    this.waiting = false;
    this.request();
  }
}
