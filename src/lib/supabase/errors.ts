/**
 * Reading a database error by its code, never by its text. Our SQL raises a bare snake_case code
 * (`raise exception 'stale_workflow'`), which arrives as the error's message; Postgres and PostgREST
 * errors carry their SQLSTATE or PGRST code in `code`. Compare either exactly: a substring match
 * also accepts a longer code that merely contains the one meant, or any text that mentions it.
 */
export type DatabaseError = { message?: string | null; code?: string | null } | null | undefined;

/** The code our own SQL raised, or null when the message is anything else (a Postgres text, a network failure). */
export function raisedCode(error: DatabaseError): string | null {
  const message = error?.message;
  return typeof message === "string" && /^[a-z][a-z0-9_]*$/.test(message) ? message : null;
}

/** A unique constraint refused the row (SQLSTATE 23505). */
export const isUniqueViolation = (error: DatabaseError) => error?.code === "23505";
