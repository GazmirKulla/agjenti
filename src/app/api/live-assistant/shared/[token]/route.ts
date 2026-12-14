import { permittedWrite } from "@/lib/auth/request";
import { commandSchema, reportSchema, rooms, type SharedEvent } from "@/lib/live-assistant/shared";
import { HOST_HEADER, reply } from "@/lib/live-assistant/shared-http";

type Context = { params: Promise<{ token: string }> };
const PING_MS = 8_000;

/** The session live, as a stream of events; the link's token is the permission. */
export async function GET(request: Request, { params }: Context) {
  const { token } = await params;
  const encoder = new TextEncoder();
  let leave: () => void = () => undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  const stop = () => { clearInterval(timer); leave(); };
  const queue: SharedEvent[] = [];
  let push = (event: SharedEvent) => { queue.push(event); };
  const result = rooms.listen(token, request.headers.get(HOST_HEADER), event => push(event));
  if (typeof result === "string") return reply(result);
  leave = result;
  request.signal.addEventListener("abort", stop);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (text: string) => { try { controller.enqueue(encoder.encode(text)); } catch { stop(); } };
      push = event => {
        write(`${JSON.stringify(event)}\n`);
        if (event.type === "ended") { stop(); try { controller.close(); } catch { /* Already closed. */ } }
      };
      for (const event of queue) push(event);
      // An empty line keeps the connection open and tells the device it still has one.
      timer = setInterval(() => { rooms.tick(); write("\n"); }, PING_MS);
    },
    cancel: stop,
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" } });
}

/** The main device reports what changed. */
export async function PUT(request: Request, { params }: Context) {
  if (!permittedWrite(request)) return reply("forbidden");
  const report = reportSchema.safeParse(await request.json().catch(() => null));
  if (!report.success) return reply("invalid");
  return reply(rooms.report((await params).token, request.headers.get(HOST_HEADER) ?? "", report.data));
}

/** The partner asks for pause or resume; the main device carries it out. */
export async function POST(request: Request, { params }: Context) {
  if (!permittedWrite(request)) return reply("forbidden");
  const command = commandSchema.safeParse(await request.json().catch(() => null));
  if (!command.success) return reply("invalid");
  return reply(rooms.command((await params).token, command.data));
}

/** The main device stopped: the room and everything in it is gone. */
export async function DELETE(request: Request, { params }: Context) {
  if (!permittedWrite(request)) return reply("forbidden");
  return reply(rooms.end((await params).token, request.headers.get(HOST_HEADER) ?? ""));
}
