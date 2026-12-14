import { listMemberships } from "@/lib/tenant/access";

/** Sign-up is open and every call costs money, so an account alone is not enough: a business member or platform admin. */
export async function mayUseLiveAssistant(userId: string): Promise<boolean> {
  const { admin, businesses } = await listMemberships(userId);
  return admin || businesses.length > 0;
}
