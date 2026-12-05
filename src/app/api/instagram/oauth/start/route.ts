import { NextResponse } from "next/server";
import { instagramAuthorizeUrl, signOAuthState } from "@/lib/instagram/oauth";
import { createServerSupabase } from "@/lib/supabase/server";
import { isPlatformAdmin } from "@/lib/tenant/access";
import { createServiceSupabase } from "@/lib/supabase/service";
import { bearerToken, getRequestUser, permittedWrite } from "@/lib/auth/request";

function escapeHtml(value: string): string {
	return value
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

/** A platform admin, or a member of the business. */
async function mayConnect(userId: string, businessId: string): Promise<boolean> {
	if (await isPlatformAdmin(userId)) return true;
	const { data: member } = await createServiceSupabase()
		.from("business_users")
		.select("user_id")
		.eq("business_id", businessId)
		.eq("user_id", userId)
		.maybeSingle();
	return Boolean(member);
}

/** The native app's start: its bearer token instead of the browser cookie, and the
 *  Instagram link back as JSON. The app opens it in the system sign-in sheet; the
 *  callback then returns to `agjenti://instagram`, which closes that sheet. */
export async function POST(request: Request) {
	if (!bearerToken(request) || !permittedWrite(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
	const user = await getRequestUser(request);
	if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
	const body = (await request.json().catch(() => null)) as { businessId?: unknown } | null;
	const businessId = typeof body?.businessId === "string" ? body.businessId : "";
	if (!businessId) return NextResponse.json({ error: "Mungon businessId" }, { status: 400 });
	if (!(await mayConnect(user.id, businessId))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
	const state = signOAuthState({ businessId, userId: user.id, returnTo: "app" });
	return NextResponse.json({ url: instagramAuthorizeUrl(state) }, { headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: Request) {
	const supabase = await createServerSupabase();
	const {
		data: { user },
	} = await supabase.auth.getUser();
	if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

	const businessId = new URL(request.url).searchParams.get("businessId");
	if (!businessId) return NextResponse.json({ error: "Mungon businessId" }, { status: 400 });

	if (!(await mayConnect(user.id, businessId))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

	const returnTo = new URL(request.url).searchParams.get("return") === "onboarding" ? "onboarding" as const : undefined;
	const state = signOAuthState({ businessId, userId: user.id, ...(returnTo ? { returnTo } : {}) });
	const authorizeUrl = instagramAuthorizeUrl(state);
	// Client-side navigation keeps the #weblink fragment (HTTP Location often drops it).
	const html = `<!DOCTYPE html>
<html lang="sq">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>Lidh Instagram</title>
<meta http-equiv="refresh" content="0;url=${escapeHtml(authorizeUrl)}"/>
<script>location.replace(${JSON.stringify(authorizeUrl)});</script>
</head>
<body>
<p><a href="${escapeHtml(authorizeUrl)}">Vazhdo te Instagram (web)</a></p>
</body>
</html>`;

	return new NextResponse(html, {
		status: 200,
		headers: {
			"Content-Type": "text/html; charset=utf-8",
			"Cache-Control": "no-store",
		},
	});
}
