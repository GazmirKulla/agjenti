/** A conversation could not be read or stored; status is the HTTP status the route answers with. */
const persistenceCodes: Record<number, string> = { 400: "invalid_input", 403: "unauthorized", 404: "not_found", 409: "stale", 429: "limit", 503: "unavailable" };
export class PersistenceError extends Error {
  constructor(message: string, public status = 503) { super(message); }
  /** The code Shëndeti i Agjentit records for this failure. */
  get failure() { return persistenceCodes[this.status] ?? "check_failed"; }
}
