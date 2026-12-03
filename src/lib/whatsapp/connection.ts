import { createServiceSupabase } from "@/lib/supabase/service";

/** The business's WhatsApp connection as the account page shows it. The caller has checked access to the business. */
export async function readWhatsAppConnection(businessId: string) {
  return createServiceSupabase().from("whatsapp_connections")
    .select("display_phone_number,verified_name,status,last_error").eq("business_id", businessId).maybeSingle();
}
