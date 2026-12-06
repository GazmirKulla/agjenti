"use server";
import { revalidatePath } from "next/cache";
import { getSessionUser, requireBusinessAccess } from "@/lib/tenant/access";
import { disconnectCourierAccount, isCourierProvider, saveCourierAccount, type CourierAccountInput, type CourierProvider } from "./accounts";

/** Owner: connects or updates one of the business's courier accounts (Porositë → Cilësimet). */
export async function saveCourier(slug: string, input: CourierAccountInput) {
  const user = await getSessionUser();
  const access = user ? await requireBusinessAccess(user.id, slug) : null;
  if (!user || !access) return { error: "Nuk ke qasje në këtë biznes." };
  const saved = await saveCourierAccount(access.business.id, user.id, input);
  if ("success" in saved) revalidatePath(`/b/${access.business.slug}/orders/settings`);
  return saved;
}

/** Owner: removes one of the business's courier accounts. */
export async function disconnectCourier(slug: string, provider: CourierProvider = "elite_post") {
  const user = await getSessionUser();
  const access = user ? await requireBusinessAccess(user.id, slug) : null;
  if (!user || !access) return { error: "Nuk ke qasje në këtë biznes." };
  if (!isCourierProvider(provider)) return { error: "Zgjidh korrierin." };
  const done = await disconnectCourierAccount(access.business.id, user.id, provider);
  if ("success" in done) revalidatePath(`/b/${access.business.slug}/orders/settings`);
  return done;
}
