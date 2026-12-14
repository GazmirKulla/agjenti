import { saveConfiguration } from "@/lib/agent-configuration/service";
import { prepareCalendarConfiguration, saveCalendarConfiguration } from "./configuration";

/** Whether the agent books by itself; the hours and the rest stay as stored. Access and the module are checked by the
 * caller (the website's action, the app's route). `seen` is the state the person was looking at. */
export async function storeAgentBooking(businessId: string, userId: string, enabled: boolean, seen: boolean) {
  const proposal = await prepareCalendarConfiguration(businessId, { agent_booking_enabled: enabled });
  if ((proposal.before?.agent_booking_enabled === true) !== seen) throw Error("Cilësimi ndryshoi. Rifresko faqen përpara ruajtjes.");
  // An agent permission: through the shared configuration change (versioned, restorable). A business without a
  // saved calendar yet gets one with the default hours through the calendar's own writer.
  if (proposal.before) await saveConfiguration(businessId, userId, [{ type: "calendar.agent_booking", enabled }], "owner");
  else await saveCalendarConfiguration(businessId, userId, proposal);
}
