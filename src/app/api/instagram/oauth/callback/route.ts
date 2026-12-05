import { after, NextResponse } from "next/server";
import { encryptSecret } from "@/lib/crypto/tokens";
import {
	exchangeInstagramCode,
	subscribeInstagramAccountWebhooks,
	verifyOAuthState,
} from "@/lib/instagram/oauth";
import { createServiceSupabase } from "@/lib/supabase/service";
import { enqueueDiscovery, runDiscoveryQueue } from "@/lib/discovery/queue";
import { getAppSettings } from "@/lib/platform/settings";
import { metaCode, recordSystem, stepFailure } from "@/lib/tracking/system-events";
import { refreshInstagramBusinessLogo } from "@/lib/businesses/logo";
import { requestOrigin } from "@/lib/http/request-origin";
export const maxDuration = 180;

/** Back to the native app: its sign-in sheet closes on this link. Only the outcome
 *  and the business's slug travel in it, never a token. */
function toApp(ig: "connected" | "denied" | "error", slug?: string | null, webhookFailed = false) {
	const back = new URL("agjenti://instagram");
	back.searchParams.set("ig", ig);
	if (slug) back.searchParams.set("slug", slug);
	if (webhookFailed) back.searchParams.set("webhook_sub", "error");
	return NextResponse.redirect(back);
}

export async function GET(request: Request) {
	const url = new URL(request.url);
	const err = url.searchParams.get("error");
	const state = verifyOAuthState(url.searchParams.get("state"));
	const app = state?.returnTo === "app";
	if (err) {
		if (app) return toApp("denied");
		return NextResponse.redirect(new URL(`/auth/continue?ig=denied`, requestOrigin(request)));
	}
	const code = url.searchParams.get("code");
	if (!state || !code) {
		return NextResponse.redirect(new URL(`/login?error=oauth`, requestOrigin(request)));
	}
	try {
		const exchanged = await exchangeInstagramCode(code);
		if (!exchanged.userId) {
			throw new Error("Mungon ig user id.");
		}

		const subscription = await subscribeInstagramAccountWebhooks(exchanged.accessToken);
		if (!subscription.ok) {
			console.error("[instagram oauth] webhook subscription failed", subscription.error);
		}

		const supabase = createServiceSupabase();
		await supabase
			.from("instagram_connections")
			.update({ status: "disconnected" })
			.eq("business_id", state.businessId)
			.neq("status", "disconnected");
		const saved = await supabase.from("instagram_connections").upsert(
			{
				business_id: state.businessId,
				ig_user_id: exchanged.userId,
				username: exchanged.username,
				access_token_ciphertext: encryptSecret(exchanged.accessToken),
				expires_at: exchanged.expiresAt?.toISOString() ?? null,
				refreshed_at: new Date().toISOString(),
				status: "connected",
				last_error: !subscription.ok ? `subscribed_apps: ${subscription.error}` : !exchanged.profileComplete ? "profile_incomplete: Meta nuk ktheu llogarinë profesionale të Instagram-it." : null,
				updated_at: new Date().toISOString(),
				discovery_generation: crypto.randomUUID(),
			},
			{ onConflict: "ig_user_id" },
		);
		if (saved.error) throw new Error("Instagram connection was not saved");
		await recordSystem("system.instagram_connect", !subscription.ok ? "webhook_failed" : !exchanged.profileComplete ? "profile_incomplete" : "connected", {
			businessId: state.businessId,
			reason: !subscription.ok ? metaCode(subscription.meta) : !exchanged.profileComplete ? metaCode(exchanged.profileError) : undefined,
		});
		// The account's profile photo becomes the business's logo, unless the owner uploaded one.
		after(async () => { await refreshInstagramBusinessLogo(supabase, state.businessId).catch(() => console.error("[business logo] copy failed")); });
		const { data: business } = await supabase
			.from("businesses")
			.select("slug")
			.eq("id", state.businessId)
			.maybeSingle();
		const connectedQuery = subscription.ok ? "connected=1" : "connected=1&webhook_sub=error";
		let discovery = false;
		try {
			// A business already read through its public profile is not scanned
			// again in full on connecting; a rescan stays one click away in Burimet.
			const { data: earlier } = await supabase.from("business_discovery_jobs").select("id")
				.eq("business_id", state.businessId).eq("source", "instagram").neq("status", "failed").limit(1).maybeSingle();
			if (!earlier && (await getAppSettings()).onboarding_enabled) {
				await enqueueDiscovery(state.businessId, state.userId, "instagram");
				discovery = true;
				after(async () => { await runDiscoveryQueue(state.businessId).catch(() => console.error("[discovery] worker unavailable")); });
			}
		} catch { console.error("[discovery] analysis could not be queued"); }
		if (app) return toApp("connected", business?.slug, !subscription.ok);
		// Without a slug the business destination is unknown; let the role-based router choose it.
		const destination = business?.slug && state.returnTo === "onboarding"
			? `/onboarding/channel?slug=${encodeURIComponent(business.slug)}&${connectedQuery}`
			: business?.slug
			? `/b/${encodeURIComponent(business.slug)}/${discovery ? "sources" : "instagram"}?${connectedQuery}`
			: `/auth/continue?ig=connected`;
		return NextResponse.redirect(new URL(destination, requestOrigin(request)));
	} catch (error) {
		console.error("[instagram oauth]", error);
		await recordSystem("system.instagram_connect", "failed", { businessId: state.businessId, reason: stepFailure("system.instagram_connect", "connect", error) });
		if (app) return toApp("error");
		return NextResponse.redirect(new URL(`/auth/continue?ig=error`, requestOrigin(request)));
	}
}
