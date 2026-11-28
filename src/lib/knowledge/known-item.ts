/** One item of Mëso Agjentin → Çfarë di Agjenti to remove, with the version the owner saw. */
export type KnownItem =
  | { kind: "knowledge"; id: string; stamp: string }
  | { kind: "lesson"; id: string; stamp: number };
