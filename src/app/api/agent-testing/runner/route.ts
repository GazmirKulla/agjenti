import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { claimTest, detailContract, finishTest, liveContract, reportLive, reportTest } from "@/lib/agent-testing/store";

/**
 * The test runner's only door to this server. It holds one token that can take an approved test and hand back its
 * results, and nothing else: no database key, no customer data. Without the setting the door is closed.
 */
function isRunner(request: Request) {
  const token = process.env.AGENT_TEST_RUNNER_TOKEN, given = request.headers.get("authorization") ?? "";
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return Boolean(token && token.length >= 32) && timingSafeEqual(digest(given), digest(`Bearer ${token}`));
}
const held = { run: z.string().uuid(), token: z.string().uuid() };
const message = z.discriminatedUnion("op", [
  z.object({ op: z.literal("claim"), commit: z.string().max(60) }),
  z.object({ op: z.literal("report"), ...held, result: z.object({ scenarioId: z.string().max(80), action: z.enum(["passed", "failed", "not_judged"]),
    conversation: z.enum(["passed", "failed", "needs_person", "not_judged"]), costUsd: z.number().nonnegative(), detail: detailContract }).optional() }),
  z.object({ op: z.literal("live"), ...held, conversations: liveContract }),
  z.object({ op: z.literal("finish"), ...held, costUsd: z.number().nonnegative(), error: z.string().regex(/^[a-z0-9_:.-]{1,60}$/i).optional() }),
]);

export async function POST(request: Request) {
  if (!isRunner(request)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = message.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid request" }, { status: 400 });
  const body = parsed.data;
  if (body.op === "claim") return Response.json({ run: await claimTest(body.commit) });
  if (body.op === "report") return Response.json(await reportTest(body.run, body.token, body.result));
  if (body.op === "live") return Response.json({ held: await reportLive(body.run, body.token, body.conversations) });
  return Response.json({ finished: await finishTest(body.run, body.token, body.costUsd, body.error) });
}
