export type Limit = { max: number; windowMs: number };

/**
 * Sliding-window limits per key, in this server's memory. The app runs as one container; with several, each would
 * count on its own. Returns how many seconds to wait, or null when the request may go ahead (and is counted).
 */
export function createRateLimiter(limits: readonly Limit[]) {
  const longest = Math.max(...limits.map(limit => limit.windowMs));
  const hits = new Map<string, number[]>();
  return (key: string, now = Date.now()): number | null => {
    // Keys with nothing left in the longest window are dropped, so the map cannot grow forever.
    for (const [other, times] of hits) if (times[times.length - 1] <= now - longest) hits.delete(other);
    const times = (hits.get(key) ?? []).filter(time => time > now - longest);
    let wait = 0;
    for (const { max, windowMs } of limits) {
      const inside = times.filter(time => time > now - windowMs);
      if (inside.length >= max) wait = Math.max(wait, inside[inside.length - max] + windowMs - now);
    }
    if (wait > 0) return Math.ceil(wait / 1000);
    hits.set(key, [...times, now]);
    return null;
  };
}

/** Readings of who speaks, about one for each thing said. */
export const limitSpeakerRequests = createRateLimiter([{ max: 40, windowMs: 60_000 }, { max: 3_000, windowMs: 24 * 3_600_000 }]);

/** Opened calls per person, reconnections included. */
export const limitLiveCalls = createRateLimiter([{ max: 20, windowMs: 5 * 60_000 }, { max: 120, windowMs: 24 * 3_600_000 }]);
