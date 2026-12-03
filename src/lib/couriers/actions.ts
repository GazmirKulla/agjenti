"use server";
import { revalidatePath } from "next/cache";
import { getSessionUser, requireBusinessAccess } from "@/lib/tenant/access";
import { disconnectCourierAccount, saveCourierAccount, type CourierAccountInput } from "./accounts";

/** Owner: connects or updates the business's Elite Post account (Cilësimet → Dorëzimi dhe pagesa). */
export async function saveCourier(slug: string, input: CourierAccountInput) {
  const user = await getSessionUser();
  const access = user ? await requireBusinessAccess(user.id, slug) : null;
  if (!user || !access) return { error: "Nuk ke qasje në këtë biznes." };
  const saved = await saveCourierAccount(access.business.id, user.id, input);
  if ("success" in saved) revalidatePath(`/b/${access.business.slug}/settings/fulfillment`);
  return saved;
}

/** Owner: removes the business's Elite Post account. */
export async function disconnectCourier(slug: string) {
  const user = await getSessionUser();
  const access = user ? await requireBusinessAccess(user.id, slug) : null;
  if (!user || !access) return { error: "Nuk ke qasje në këtë biznes." };
  const done = await disconnectCourierAccount(access.business.id, user.id);
  if ("success" in done) revalidatePath(`/b/${access.business.slug}/settings/fulfillment`);
  return done;
}
