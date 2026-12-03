import { availableSlots, nextFreeSlots } from "@/lib/calendar/service";
import { zonedParts } from "@/lib/calendar/model";
import { isIsolatedExecution } from "@/lib/runtime/execution-context";
import { createServiceSupabase } from "@/lib/supabase/service";
import { bookingAdapter } from "./booking";
import { bookingContext } from "./booking-context";
import { bookingToolPolicy, bookingFields } from "./booking-definition";
import { bookingManageFields } from "./booking-manage-definition";
import { allows, type AfterTurn, type AvailabilityRow, type DomainSetup, type TurnDomain } from "./turn-domains";

/**
 * New bookings and the business calendar they share with changes to a booking: the calendar's settings, which
 * services the agent may look up, and the free times the server verified after the turn.
 */
export function bookingDomain({ businessId, mode, modules, versions, currentVersions, definitions }: DomainSetup): TurnDomain {
  const booking = bookingContext(versions);
  const hasBookings = versions.some(v => v.graph.nodes.some(n => n.kind === "booking"));
  const hasManage = versions.some(v => v.graph.nodes.some(n => n.kind === "booking_manage"));
  const hasBookingCalendar = hasBookings || hasManage;
  let timezone: string | null = null;
  let bookingLookups: { definitionId: string; versionId: string; serviceIds: string[] }[] = [];
  return {
    pins: instance => versions.flatMap(version => version.graph.nodes.filter(n => n.kind === "booking").flatMap(node => {
      const serviceId = instance.facts[bookingFields(node.id).key("serviceId")]?.value;
      return typeof serviceId === "string" ? [{ kind: "service" as const, id: serviceId }] : [];
    })),
    context: async () => {
      const calendarRead = hasBookingCalendar
        ? await createServiceSupabase().from("business_calendar_settings").select("timezone,agent_booking_enabled").eq("business_id", businessId).maybeSingle()
        : { data: null, error: null };
      bookingLookups = !calendarRead.error && calendarRead.data?.agent_booking_enabled ? currentVersions.flatMap(version => {
        if (version.graph.version !== 2) return [];
        return version.graph.flows.flatMap(flow => {
          const definition = definitions.find(d => d.versionId === version.id && d.id === flow.id);
          const canBook = version.graph.nodes.some(n => n.kind === "booking" && flow.nodeIds.includes(n.id) &&
            definition?.steps.some(s => s.id === bookingFields(n.id).key("create") && s.kind === "effect" && s.tool === "booking.create"));
          return canBook ? [{ definitionId: flow.id, versionId: version.id, serviceIds: flow.serviceIds ?? [] }] : [];
        });
      }) : [];
      timezone = !calendarRead.error ? calendarRead.data?.timezone ?? null : null;
      return { bookingLookups, businessTimezone: timezone };
    },
    tools: () => hasBookings ? [bookingToolPolicy(allows(modules, "bookings", "services"))] : [],
    adapters: scope => [bookingAdapter(scope && { businessId: scope.businessId, conversationId: scope.conversationId, lease: scope.lease,
      definitionForInstance: scope.instance })],
    prepare: async (state, defs, observation) => { if (hasBookings) await booking.prepare(state, defs, observation); },
    serverFacts: (definition, instance) => booking.serverFacts(definition, instance),
    afterTurn: turn => readAvailability(businessId, timezone, bookingLookups, versions, definitions, turn,
      hasBookingCalendar && (mode === "live" || isIsolatedExecution())),
  };
}

/**
 * Free times the server verified, in the business's local time: for the day the customer chose, or the first free
 * times of the coming days while no date is known yet. Chat Lab reads them from the hours only. A review whose time
 * is no longer free becomes a question for another time.
 */
async function readAvailability(businessId: string, timezone: string | null, bookingLookups: { definitionId: string; versionId: string; serviceIds: string[] }[],
  versionList: DomainSetup["versions"], definitions: DomainSetup["definitions"], { state, notices, eventId, services }: AfterTurn, readOpenRequests: boolean) {
  const availability: AvailabilityRow[] = [];
  const versions = new Map(versionList.map(version => [version.id, version]));
  const localTimes = (slots: { start: string }[], zone: string) => slots.map(slot => { const p = zonedParts(slot.start, zone); return `${p.date} ${p.time}`; });
  const addAvailability = async (instanceId: string | null, serviceId: string, date: unknown, excludeBookingId?: string) => {
    try {
      if (!timezone) throw new Error("calendar_timezone_unverified");
      if (typeof date === "string") {
        const slots = await availableSlots(businessId, serviceId, date, excludeBookingId);
        availability.push({ instanceId, serviceId, date, starts: localTimes(slots, timezone), status: "complete" });
      } else availability.push({ instanceId, serviceId, date: "next_days", starts: localTimes(await nextFreeSlots(businessId, serviceId, timezone, 7, 8, excludeBookingId), timezone), status: "partial" });
    } catch { availability.push({ instanceId, serviceId, date: typeof date === "string" ? date : "next_days", starts: [], status: "unverified" }); }
  };
  if (readOpenRequests) {
    for (const instance of Object.values(state.instances).filter(i => i.id === state.focusId && (i.status === "waiting_input" || i.status === "waiting_approval"))) {
      const version = versions.get(instance.versionId);
      if (definitions.find(d => d.id === instance.definitionId && d.versionId === instance.versionId)?.collection) continue;
      for (const node of version?.graph.nodes.filter(n => n.kind === "booking") ?? []) {
        const { key } = bookingFields(node.id), serviceId = instance.facts[key("serviceId")]?.value;
        if (typeof serviceId !== "string" || !definitions.find(d => d.id === instance.definitionId && d.versionId === instance.versionId)?.steps
          .some(s => s.id === key("create") && s.kind === "effect" && s.tool === "booking.create")) continue;
        const date = instance.facts[key("date")]?.value;
        await addAvailability(instance.id, serviceId, date);
        if (instance.stepId === key("review") && instance.wait?.kind === "approval") {
          const availabilityRead = availability.at(-1)!;
          const requested = `${date} ${instance.facts[key("time")]?.value}`;
          const review = notices.findIndex(n => n.kind === "approval" && n.targetId === instance.wait!.id);
          if (!availabilityRead.starts.includes(requested)) {
            delete instance.wait.presentedAt;
            if (review >= 0) notices[review] = { kind: "clarify", instanceId: instance.id, reason: availabilityRead.status === "unverified" ? "availability_unverified" : "slot_unavailable",
              text: availabilityRead.status === "unverified" ? "Could not verify this appointment time. Keep the details for a retry." :
                "This time is unavailable. Ask for another time using the verified alternatives; keep the other booking details." };
          } else if (review < 0 && instance.wait.presentedAt === undefined && instance.wait.expiresAt > Date.now() && !notices.length) {
            // A previous read may have failed before the customer could see the review.
            const step = definitions.find(d => d.id === instance.definitionId && d.versionId === instance.versionId)?.steps.find(s => s.id === instance.stepId);
            if (step?.kind === "confirm") notices.push({ kind: "approval", instanceId: instance.id, targetId: instance.wait.id, text: step.label });
          }
        }
      }
      for (const node of version?.graph.nodes.filter(n => n.kind === "booking_manage") ?? []) {
        const { key } = bookingManageFields(node.id), serviceId = instance.facts[key("serviceId")]?.value, bookingId = instance.facts[key("bookingId")]?.value;
        // Moving a booking: its own time does not count as taken. Chat Lab never reads a live booking.
        // Without a new date yet, the whole day of the current booking is read (a move often changes only the
        // time); the next free days follow as a partial list.
        if (instance.facts[key("action")]?.value === "reschedule" && typeof serviceId === "string" && typeof bookingId === "string" && !isIsolatedExecution()) {
          const date = instance.facts[key("date")]?.value, current = instance.facts[key("startsAt")]?.value;
          const currentDate = typeof current === "string" ? current.slice(0, 10) : undefined;
          if (typeof date === "string") await addAvailability(instance.id, serviceId, date, bookingId);
          else {
            if (currentDate) await addAvailability(instance.id, serviceId, currentDate, bookingId);
            await addAvailability(instance.id, serviceId, undefined, bookingId);
          }
        }
      }
    }
  }
  const lookup = state.pendingTurn?.availabilityQuery;
  if (lookup && bookingLookups.some(flow => flow.versionId === lookup.versionId && flow.definitionId === lookup.definitionId &&
    (!flow.serviceIds.length || flow.serviceIds.includes(lookup.serviceId))) &&
    services.some(row => row.id === lookup.serviceId && row.booking_enabled)) {
    const alreadyRead = availability.some(a => a.serviceId === lookup.serviceId && a.date === (lookup.date ?? "next_days") &&
      a.instanceId && state.instances[a.instanceId]?.definitionId === lookup.definitionId && state.instances[a.instanceId]?.versionId === lookup.versionId);
    if (!alreadyRead) await addAvailability(null, lookup.serviceId, lookup.date);
  }
  const events = availability.flatMap(row => {
    const base = { capability: "customer.availability", conversationId: state.conversationId, ref: `${eventId}:${row.serviceId}:${row.date}` };
    return [{ ...base, point: "started" }, { ...base, point: row.status === "unverified" ? "unverified" : row.starts.length ? "available" : "no_slots" }];
  });
  return { availability, events };
}
