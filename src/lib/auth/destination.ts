/** The cookie the business opened last in this browser is kept in. */
export const LAST_BUSINESS_COOKIE = "agjenti_business";

/** "/b/zana/orders" → "zana": the business a page belongs to. */
export function businessFromPath(path: string): string | null {
  const match = /^\/b\/([^/?#]+)/.exec(path);
  if (!match) return null;
  try { return decodeURIComponent(match[1]); } catch { return null; }
}

/** Where a signed-in person starts: the business opened last in this browser
 * (if it is still theirs), else their first one. */
export function homeForAccess(access: {
  admin: boolean;
  businesses: { slug: string }[];
}, last?: string | null) {
  if (access.admin) return "/admin";
  const business = access.businesses.find((b) => b.slug === last) ?? access.businesses[0];
  return business ? `/b/${encodeURIComponent(business.slug)}` : "/onboarding";
}
