import { NextResponse } from "next/server";
import { refreshOpenShipments } from "@/lib/couriers/shipments";
import { trackScheduledJob } from "@/lib/tracking/system-events";

export const maxDuration = 180;

function isAuthorizedCron(request: Request): boolean {
	const secret = process.env.CRON_SECRET?.trim();
	if (!secret) return false;
	return request.headers.get("authorization") === `Bearer ${secret}`;
}

/**
 * Hourly (pg_cron, supabase/operations/courier-tracking-schedule.sql; daily from vercel.json as a fallback): reads the
 * courier's tracking of the open parcels, so an order shows its parcel's status without staff refreshing it.
 */
async function runJob(request: Request) {
	if (!isAuthorizedCron(request)) {
		return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
	}
	try {
		const summary = await refreshOpenShipments({ budgetMs: 150_000 });
		console.log("[cron courier-tracking]", summary);
		return NextResponse.json({ ok: true, ...summary });
	} catch (error) {
		console.error("[cron courier-tracking]", error instanceof Error ? error.message : error);
		return NextResponse.json({ ok: false }, { status: 503 });
	}
}

/** Each run is recorded in Shëndeti i Agjentit: how it ended and, when it failed, why. */
export const GET = (request: Request) => trackScheduledJob("courier-tracking", () => runJob(request));
