/** The request id of one send from the Assistant panel.
 *
 * The same request sent again after an unknown outcome keeps its id, so the server returns what it stored instead of
 * running a change twice. A retry of a read the server recorded as failed with no effect is a new request: with the old
 * id the server would find the stored failure and refuse it (409), so it gets a new id. */
export type SendAttempt = { key: string; id: string };

export function sendAttemptFor(current: SendAttempt | null, key: string, fresh: boolean, newId: () => string = () => crypto.randomUUID()): SendAttempt {
  return !fresh && current?.key === key ? current : { key, id: newId() };
}
