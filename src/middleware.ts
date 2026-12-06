import { type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";
import { businessFromPath, LAST_BUSINESS_COOKIE } from "@/lib/auth/destination";

export async function middleware(request: NextRequest) {
	const response = await updateSession(request);
	// The business opened last: signing in again starts there (see homeForAccess).
	const slug = businessFromPath(request.nextUrl.pathname);
	if (slug && response.status < 300)
		response.cookies.set(LAST_BUSINESS_COOKIE, slug, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax", httpOnly: true, secure: true });
	return response;
}

export const config = {
	matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
