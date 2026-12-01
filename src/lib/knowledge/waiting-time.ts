/** How long the Agent may still write to a customer who waits (its 24-hour window from their last message). Null: lapsed. */
export function timeLeft(deadline: string | null, now = Date.now()): string | null {
  if (!deadline) return null;
  const minutes = Math.floor((Date.parse(deadline) - now) / 60_000);
  if (!Number.isFinite(minutes) || minutes <= 0) return null;
  return minutes >= 60 ? `edhe ${Math.floor(minutes / 60)} orë` : `edhe ${minutes} min`;
}

/** "para 4 min", "para 3 orësh", "para 2 ditësh". */
export function timeAgo(at: string | null, now = Date.now()): string {
  const minutes = at ? Math.max(0, Math.floor((now - Date.parse(at)) / 60_000)) : NaN;
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 1) return "tani";
  if (minutes < 60) return `para ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `para ${hours} ${hours === 1 ? "ore" : "orësh"}` : `para ${Math.floor(hours / 24)} ${Math.floor(hours / 24) === 1 ? "dite" : "ditësh"}`;
}
