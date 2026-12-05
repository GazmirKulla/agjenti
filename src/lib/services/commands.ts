import { requireActionAccess } from "@/lib/actions/access";
import type { CommandActor } from "@/lib/actions/command-actor";
import { loadDashboardProfile } from "@/lib/dashboard/profile/service";
import { createServiceSupabase } from "@/lib/supabase/service";
import { uuid } from "@/lib/calendar/model";
import { parseService } from "./model";
import { isOwner } from "@/lib/team/service";
import { loadVisualBindings } from "@/lib/workflows/visual/bindings";
export async function saveBusinessService(actor: CommandActor, form: FormData) {
  try {
    const user = { id: actor.userId }, access = { business: actor.business };
    const profile = await loadDashboardProfile(access.business.id);
    if (!profile.enabledModules.includes("services"))
      throw new Error("Nuk u verifikua qasja te shërbimet. Rifresko faqen dhe provo përsëri.");
    const id = String(form.get("id") ?? ""),
      updatedAt = String(form.get("updatedAt") ?? "");
    if (!id) await requireActionAccess(access.business.id,user!.id,"service.create");
    if (id && (!uuid(id) || !updatedAt))
      throw new Error("Rifresko shërbimin para ruajtjes.");
    const values = parseService(form),
      db = createServiceSupabase();
    if (id) {
      const result = await db
        .from("booking_services")
        .update(values)
        .eq("business_id", access.business.id)
        .eq("id", id)
        .eq("updated_at", updatedAt)
        .select("id")
        .maybeSingle();
      if (result.error) throw new Error("Shërbimi nuk u ruajt. Provo përsëri.");
      if (!result.data)
        throw new Error("Shërbimi ndryshoi. Rifresko faqen para ruajtjes.");
    } else
      await db
        .from("booking_services")
        .insert({ business_id: access.business.id, ...values })
        .throwOnError();
    return { success: "Shërbimi u ruajt." };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Shërbimi nuk u ruajt.",
    };
  }
}

/**
 * The owner deletes a service for good, as they saw it (its updated_at). A service with bookings stays:
 * the bookings keep their history, so it is deactivated instead (the database refuses the same). So does one
 * with a flow of its own in the published process.
 */
export async function deleteBusinessService(actor: CommandActor, input: { id: string; updatedAt: string }) {
  const businessId = actor.business.id;
  if (!uuid(input.id) || !input.updatedAt) return { error: "Rifresko shërbimin para fshirjes." };
  if (!await isOwner(businessId, actor.userId)) return { error: "Vetëm pronari e fshin një shërbim." };
  const db = createServiceSupabase();
  const booked = await db.from("bookings").select("id").eq("business_id", businessId).eq("service_id", input.id).limit(1);
  if (booked.error) return { error: "Shërbimi nuk u lexua. Provo përsëri." };
  if (booked.data?.length) return { error: "Ky shërbim ka rezervime, ndaj nuk fshihet: çaktivizoje që të mos ofrohet më." };
  // The published process would point at a service that no longer exists.
  const bindings = await loadVisualBindings(businessId).catch(() => null);
  if (!bindings) return { error: "Procesi i publikuar nuk u lexua. Provo përsëri." };
  const flow = bindings.services.find(service => service.id === input.id);
  if (flow) return { error: `Ky shërbim ka procesin e vet («${flow.flowLabel}»): hiqe nga procesi ose çaktivizoje.` };
  const { data, error } = await db.from("booking_services").delete()
    .eq("business_id", businessId).eq("id", input.id).eq("updated_at", input.updatedAt).select("id");
  if (error) return { error: error.code === "23503" ? "Ky shërbim mori ndërkohë një rezervim: çaktivizoje në vend që ta fshish." : "Shërbimi nuk u fshi. Provo përsëri." };
  if (!data?.length) return { error: "Shërbimi ndryshoi ose është fshirë. Rifresko faqen." };
  return { success: "Shërbimi u fshi." };
}
