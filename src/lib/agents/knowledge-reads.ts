import { createServiceSupabase } from "@/lib/supabase/service";

/**
 * Everything Çfarë di Agjenti lists, read from the modules themselves. The caller has checked access to the business.
 */
export async function readAgentKnowledge(businessId: string) {
  const db = createServiceSupabase();
  const [business, knowledge, products, services, agent, catalogs, lessons, calendar, google, liveReads] = await Promise.all([
    db.from("businesses").select("public_profile,agent_behavior").eq("id", businessId).maybeSingle(),
    db.from("knowledge_entries").select("id,title,body,format,intent_key,is_active,source,owner_edited_at,updated_at,live_source").eq("business_id", businessId).order("sort_order").limit(500),
    db.from("products").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("is_active", true).is("archived_at", null),
    db.from("booking_services").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("is_active", true),
    db.from("ai_agents").select("instructions").eq("business_id", businessId).eq("is_active", true).maybeSingle(),
    db.from("catalogs").select("*").eq("business_id", businessId).order("updated_at", { ascending: false }).limit(100),
    db.from("agent_training_memories").select("id,kind,instruction,customer_message,desired_response,is_active,revision").eq("business_id", businessId).order("updated_at", { ascending: false }).limit(300),
    db.from("business_calendar_settings").select("agent_booking_enabled").eq("business_id", businessId).maybeSingle(),
    db.from("google_calendar_connections").select("connected").eq("business_id", businessId).maybeSingle(),
    // The last read of each live source: shown with the entry, never as configuration.
    db.from("knowledge_live_reads").select("knowledge_entry_id,status,read_at,error_code,url").eq("business_id", businessId).limit(500),
  ]);
  return { business, knowledge, products, services, agent, catalogs, lessons, calendar, google, liveReads };
}

/** The business settings the agent's capability cards show. The caller has checked access to the business. */
export async function readCapabilitySettings(businessId: string) {
  const db = createServiceSupabase();
  const [own, policy, business, informationOnly, calendar, bookableServices, agent] = await Promise.all([
    db.from("visual_workflows").select("published_version_id,enabled").eq("business_id", businessId).maybeSingle(),
    db.from("business_automation_policies").select("local_orders").eq("business_id", businessId).maybeSingle(),
    db.from("businesses").select("product_fields").eq("id", businessId).maybeSingle(),
    db.from("products").select("id,name", { count: "exact" }).eq("business_id", businessId).eq("is_active", true).is("archived_at", null)
      .eq("agent_orders", false).order("name").limit(8),
    db.from("business_calendar_settings").select("agent_booking_enabled").eq("business_id", businessId).maybeSingle(),
    db.from("booking_services").select("id,name,booking_enabled,updated_at").eq("business_id", businessId).eq("is_active", true).order("name").limit(50),
    db.from("ai_agents").select("communication,updated_at").eq("business_id", businessId).eq("is_active", true).maybeSingle(),
  ]);
  return { own, policy, business, informationOnly, calendar, bookableServices, agent };
}
