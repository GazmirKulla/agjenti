import { cache } from "react";
import { createServiceSupabase } from "@/lib/supabase/service";
import { listMemberships } from "@/lib/tenant/access";
import { loadBusinessLogos } from "./logo";

/** The user's businesses with each one's logo, for the workspace picker and the mobile app; null shows the initials. */
export const listMembershipsWithLogos = cache(async function listMembershipsWithLogos(userId: string) {
  const access = await listMemberships(userId);
  const logos = await loadBusinessLogos(createServiceSupabase(), access.businesses.map(business => business.id));
  return { ...access, businesses: access.businesses.map(business => ({ ...business, logo_url: logos.get(business.id) ?? null })) };
});
