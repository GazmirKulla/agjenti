import { z } from "zod";
import { permittedWrite } from "@/lib/auth/request";
import { isJpeg, MAX_PHOTO_BYTES, rooms } from "@/lib/live-assistant/shared";
import { reply } from "@/lib/live-assistant/shared-http";
import { recordSystem } from "@/lib/tracking/system-events";

type Context = { params: Promise<{ token: string; photo: string }> };

export async function GET(_request: Request, { params }: Context) {
  const { token, photo } = await params;
  const bytes = rooms.photo(token, photo);
  if (!bytes) return reply("not_found");
  return new Response(bytes, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}

/** The partner's photo, under an id the page chose: sending it again after a lost answer adds nothing. */
export async function PUT(request: Request, { params }: Context) {
  if (!permittedWrite(request)) return reply("forbidden");
  const { token, photo } = await params;
  if (!z.uuid().safeParse(photo).success || Number(request.headers.get("content-length") ?? 0) > MAX_PHOTO_BYTES) return reply("invalid");
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > MAX_PHOTO_BYTES || !isJpeg(bytes)) return reply("invalid");
  const result = rooms.addPhoto(token, photo, bytes);
  if (result !== "not_found") await recordSystem("system.live_assistant", result === "ok" ? "photo_added" : "photo_failed", { reason: result === "ok" ? undefined : `photo:${result}` });
  return reply(result);
}
