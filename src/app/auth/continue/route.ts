import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSessionUser, listMemberships } from "@/lib/tenant/access";
import { homeForAccess, LAST_BUSINESS_COOKIE } from "@/lib/auth/destination";
import { requestOrigin } from "@/lib/http/request-origin";
export async function GET(request: Request) {
  const user = await getSessionUser();
  const destination = user
    ? homeForAccess(await listMemberships(user.id), (await cookies()).get(LAST_BUSINESS_COOKIE)?.value)
    : "/login";
  return NextResponse.redirect(new URL(destination, requestOrigin(request)));
}
