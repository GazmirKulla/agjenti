import type { Refusal } from "./shared";

const STATUS: Record<Refusal | "invalid" | "unauthorized", number> = { not_found: 404, forbidden: 403, full: 409, stale: 409, invalid: 400, unauthorized: 401 };
export const reply = (result: keyof typeof STATUS | "ok") => Response.json({ code: result }, { status: result === "ok" ? 200 : STATUS[result], headers: { "Cache-Control": "no-store" } });
/** Who reports and ends a room: the key only the main device holds. */
export const HOST_HEADER = "x-live-host";
