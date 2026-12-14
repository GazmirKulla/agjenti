import { describe, expect, it } from "vitest";
import { createRooms, isJpeg, type Report, type SharedEvent, type SharedTurn } from "./shared";
import { applyShared, OPENING, type PartnerState } from "./shared-client";

const TOKEN = "t".repeat(43), KEY = "k".repeat(43), PHOTO = "11111111-1111-4111-8111-111111111111";
const turn = (id: string, text: string, done = true): SharedTurn => ({ id, role: "user", text, done });
const report = (change: Partial<Report> = {}): Report => ({ status: "listening", speaking: false, order: [], turns: [], applied: 0, acted: false, photos: [], ...change });
const jpeg = () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 0xff, 0xd9]);

function setup() {
  let time = 0;
  const rooms = createRooms(() => time);
  expect(rooms.open(TOKEN, KEY, "owner")).toBe("ok");
  const seen: SharedEvent[] = [];
  const last = () => seen.at(-1) as Extract<SharedEvent, { type: "state" }>;
  return { rooms, seen, last, pass: (ms: number) => { time += ms; rooms.tick(); }, join: () => rooms.listen(TOKEN, null, event => seen.push(event)) as () => void };
}

describe("who may do what", () => {
  it("gives nothing for a link that does not exist", () => {
    const { rooms } = setup();
    const other = "x".repeat(43);
    expect(rooms.listen(other, null, () => undefined)).toBe("not_found");
    expect(rooms.command(other, { want: "pause", base: 0 })).toBe("not_found");
    expect(rooms.addPhoto(other, PHOTO, jpeg())).toBe("not_found");
    expect(rooms.photo(other, PHOTO)).toBeNull();
  });

  it("lets only the main device report, follow as main device, or end", () => {
    const { rooms } = setup();
    expect(rooms.report(TOKEN, "", report())).toBe("forbidden");
    expect(rooms.end(TOKEN, "wrong")).toBe("forbidden");
    expect(rooms.listen(TOKEN, "wrong", () => undefined)).toBe("forbidden");
    expect(rooms.open(TOKEN, KEY, "someone-else")).toBe("forbidden");
    expect(rooms.open(TOKEN, "wrong", "owner")).toBe("forbidden");
  });

  it("ends the link with the session, with a new session of the same person, and when left behind", () => {
    const ended = setup();
    ended.join();
    expect(ended.rooms.end(TOKEN, KEY)).toBe("ok");
    expect(ended.seen.at(-1)).toEqual({ type: "ended" });
    expect(ended.rooms.listen(TOKEN, null, () => undefined)).toBe("not_found");

    const replaced = setup();
    replaced.rooms.open("n".repeat(43), KEY, "owner");
    expect(replaced.rooms.listen(TOKEN, null, () => undefined)).toBe("not_found");

    const left = setup();
    left.rooms.addPhoto(TOKEN, PHOTO, jpeg());
    left.pass(31 * 60_000);
    expect(left.rooms.photo(TOKEN, PHOTO)).toBeNull();
  });
});

describe("the conversation on the partner's device", () => {
  it("has the history and then every change once, also after connecting again", () => {
    const { rooms, join } = setup();
    let view: PartnerState = OPENING;
    const follow = () => rooms.listen(TOKEN, null, event => { view = applyShared(view, event); }) as () => void;
    rooms.report(TOKEN, KEY, report({ order: ["a"], turns: [turn("a", "First")] }));
    const leave = follow();
    expect(view.turns.map(item => item.text)).toEqual(["First"]);
    rooms.report(TOKEN, KEY, report({ order: ["a", "b"], turns: [turn("b", "Sec", false)] }));
    rooms.report(TOKEN, KEY, report({ order: ["a", "b"], turns: [turn("b", "Second")] }));
    expect(view.turns.map(item => item.text)).toEqual(["First", "Second"]);
    leave();
    rooms.report(TOKEN, KEY, report({ order: ["a", "b", "c"], turns: [turn("c", "Third")] }));
    follow();
    expect(view.turns.map(item => item.text)).toEqual(["First", "Second", "Third"]);
    rooms.report(TOKEN, KEY, report());
    expect(view.turns).toEqual([]);
    join();
  });

  it("says when the main device is gone and back", () => {
    const { rooms, join, last, pass } = setup();
    join();
    expect(last().online).toBe(true);
    pass(26_000);
    expect(last().online).toBe(false);
    rooms.report(TOKEN, KEY, report());
    expect(last().online).toBe(true);
  });
});

describe("pause and resume", () => {
  it("stays pending until the main device confirms it, and a repeated click adds nothing", () => {
    const { rooms, join, last } = setup();
    rooms.report(TOKEN, KEY, report());
    join();
    rooms.command(TOKEN, { want: "pause", base: 0 });
    rooms.command(TOKEN, { want: "pause", base: 0 });
    expect(last()).toMatchObject({ status: "listening", command: { seq: 1, want: "pause", pending: true } });
    rooms.report(TOKEN, KEY, report({ status: "paused", applied: 1 }));
    expect(last()).toMatchObject({ status: "paused", command: { seq: 1, pending: false } });
  });

  it("refuses a resume decided before a newer command, and accepts a pause at any time", () => {
    const { rooms } = setup();
    rooms.report(TOKEN, KEY, report({ status: "paused", applied: 4 }));
    expect(rooms.command(TOKEN, { want: "resume", base: 3 })).toBe("stale");
    expect(rooms.command(TOKEN, { want: "resume", base: 4 })).toBe("ok");
    expect(rooms.command(TOKEN, { want: "pause", base: 0 })).toBe("ok");
  });

  it("never opens the microphone late: an old resume expires, or gives way to the main person", () => {
    const { rooms, join, last, pass } = setup();
    rooms.report(TOKEN, KEY, report({ status: "paused" }));
    join();
    rooms.command(TOKEN, { want: "resume", base: 0 });
    pass(16_000);
    expect(last().command.pending).toBe(false);
    rooms.command(TOKEN, { want: "resume", base: 1 });
    rooms.report(TOKEN, KEY, report({ status: "paused", acted: true }));
    expect(last().command).toMatchObject({ seq: 2, pending: false });
  });

  it("keeps a pause waiting for a main device that is away", () => {
    const { rooms, join, last, pass } = setup();
    rooms.report(TOKEN, KEY, report());
    join();
    rooms.command(TOKEN, { want: "pause", base: 0 });
    pass(60_000);
    expect(last().command).toMatchObject({ want: "pause", pending: true });
  });
});

describe("photos", () => {
  it("keeps a photo sent twice once, and follows its state to the model", () => {
    const { rooms, join, last } = setup();
    join();
    expect(rooms.addPhoto(TOKEN, PHOTO, jpeg())).toBe("ok");
    expect(rooms.addPhoto(TOKEN, PHOTO, jpeg())).toBe("ok");
    expect(last().photos).toEqual([{ id: PHOTO, state: "waiting" }]);
    rooms.report(TOKEN, KEY, report({ photos: [{ id: PHOTO, state: "sent" }] }));
    expect(last().photos).toEqual([{ id: PHOTO, state: "sent" }]);
    rooms.report(TOKEN, KEY, report({ photos: [{ id: PHOTO, state: "gone" }] }));
    expect(rooms.photo(TOKEN, PHOTO)).toBeNull();
  });

  it("limits how many a session holds, and takes only JPEG", () => {
    const { rooms } = setup();
    for (let index = 0; index < 30; index++) expect(rooms.addPhoto(TOKEN, `p${index}`, jpeg())).toBe("ok");
    expect(rooms.addPhoto(TOKEN, PHOTO, jpeg())).toBe("full");
    expect(isJpeg(jpeg())).toBe(true);
    expect(isJpeg(new TextEncoder().encode("<svg onload=alert(1)>"))).toBe(false);
  });
});
