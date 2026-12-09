import { continueTransport } from "@/lib/conversations/continue";
import { parseWhatsAppEchoes, parseWhatsAppWebhook } from "@/lib/whatsapp/parse-webhook";
import { persistBusinessEchoes } from "@/lib/conversations/business-echo";
import type { NormalizedBusinessEcho } from "@/lib/instagram/types";
import { parseProviderReceipts, persistProviderReceipts } from "@/lib/conversations/provider-receipts";
import { parseProviderReactions, persistProviderReactions } from "@/lib/conversations/provider-reactions";
import { parseProviderMessageChanges, persistProviderMessageChanges } from "@/lib/conversations/provider-message-changes";
import { queueMessageCorrections } from "@/lib/conversations/message-corrections";
import { persistStandaloneReferrals } from "@/lib/conversations/referrals";
import { verifyMetaSignature } from "@/lib/instagram/meta-webhook";
import { enqueueWorkflowMessage } from "@/lib/conversations/workflow-queue";
import { after, NextResponse } from "next/server";
import { handleInboundMessage } from "@/lib/conversations/handle-inbound";
import {
	getMetaVerifyToken,
	handleMetaVerification,
	verifyMetaSignatureAny,
} from "@/lib/instagram/meta-webhook";
import {
	type InstagramWebhookPayload,
	parseInstagramWebhookPayload,
	isMetaDashboardTestMessage,
} from "@/lib/instagram/parse-webhook";

export const maxDuration = 180;

/** Echoes are stored after the 200 so Agjenti's own in-flight sends can settle first. */
function storeEchoesLater(echoes: NormalizedBusinessEcho[]) {
	if (!echoes.length) return;
	after(async () => {
		const outcomes = await persistBusinessEchoes(echoes);
		console.log("[meta webhook][POST] echoes", outcomes);
	});
}

export async function GET(request: Request) {
	const url = new URL(request.url);
	const result = handleMetaVerification(url, getMetaVerifyToken());
	if (result.ok) {
		return new NextResponse(result.challenge, {
			status: 200,
			headers: { "Content-Type": "text/plain" },
		});
	}
	console.warn("[meta webhook][GET] verify failed");
	return NextResponse.json({ error: "Forbidden" }, { status: 403 });
}

export async function POST(request: Request) {
	try {
		const rawBody = await request.text();
		const signature = request.headers.get("x-hub-signature-256");
		const verified = verifyMetaSignatureAny(rawBody, signature);
		if (!verified.ok) {
			console.warn("[meta webhook][POST] invalid signature");
			return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
		}

		let payload: InstagramWebhookPayload;
		try {
			payload = JSON.parse(rawBody) as InstagramWebhookPayload;
		} catch {
			console.warn("[meta webhook][POST] invalid JSON");
			return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
		}

		if ((payload.object as string) === "whatsapp_business_account") {
            if (!verifyMetaSignature(rawBody, signature)) return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
            await persistProviderReceipts(parseProviderReceipts(payload));
            await persistProviderReactions(parseProviderReactions(payload));
            const messages = parseWhatsAppWebhook(payload);
            for (const message of messages) await enqueueWorkflowMessage(message);
            // Business-app echoes are never enqueued: no agent turn can follow them.
            storeEchoesLater(parseWhatsAppEchoes(payload));
            if (messages.length) after(async () => { await continueTransport(); });
            return NextResponse.json({ received: true });
        }

        if (payload.object !== "instagram") {
			return NextResponse.json({ received: true, ignored: true });
		}

		const { messages, echoes, referrals, ignored } = parseInstagramWebhookPayload(payload);
		storeEchoesLater(echoes);
        // Kept before answering: a failure answers with an error, so Meta delivers the referral again.
        await persistStandaloneReferrals(referrals);
        await persistProviderReceipts(parseProviderReceipts(payload));
        await persistProviderReactions(parseProviderReactions(payload));
        // Before the change is applied (the earlier text is read): a correction turn, only with the business's switch on.
        const changes = parseProviderMessageChanges(payload);
        const corrections = await queueMessageCorrections(changes);
        await persistProviderMessageChanges(changes);
		console.log("[meta webhook][POST]", {
			accepted: messages.length,
			echoes: echoes.length,
			referrals: referrals.length,
			ignored: ignored.length,
			matchedSecret: verified.matched,
		});

		for (const message of messages) {
			// Only Meta's synthetic dashboard event bypasses the durable queue.
			if (isMetaDashboardTestMessage(message)) await handleInboundMessage(message);
			else await enqueueWorkflowMessage(message);
		}
		if (messages.length || corrections) after(async () => {
			try {
				await continueTransport();
			} catch (err) {
				console.error("[meta webhook][POST] processing error:", err);
			}
		});
		return NextResponse.json({ received: true });
	} catch (err) {
		console.error("[meta webhook][POST] top-level error", err);
		return NextResponse.json({ received: false, error: true }, {status:503});
	}
}
