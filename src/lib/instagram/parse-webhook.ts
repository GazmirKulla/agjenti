import { sharedMediaId } from "@/lib/instagram/shared-media";
import { referralFields, type StandaloneReferral } from "@/lib/instagram/referral";
import type {
	NormalizedAttachment,
	NormalizedAttachmentKind,
	NormalizedBusinessEcho,
	NormalizedIncomingMessage,
} from "@/lib/instagram/types";

export type InstagramWebhookAttachment = {
	type?: string;
	/** Shared posts/reels also carry the caption (`title`) and the media id. */
	payload?: { url?: string; title?: string; reel_video_id?: string | number; ig_post_media_id?: string | number;
		/** A template's cards; Instagram's own contact card arrives with none. */
		generic?: { elements?: unknown[] } };
};

export type InstagramWebhookMessage = {
	mid?: string;
	text?: string;
	is_echo?: boolean;
	is_self?: boolean;
	is_deleted?: boolean;
	is_unsupported?: boolean;
	attachments?: InstagramWebhookAttachment[];
	quick_reply?: { payload?: string };
	referral?: Record<string, unknown>;
	reply_to?: {
		mid?: string;
		story?: { url?: string; id?: string; link_sticker_url?: string };
	};
};

export type InstagramWebhookMessagingEvent = {
	sender?: { id?: string };
	recipient?: { id?: string };
	timestamp?: number;
	message?: InstagramWebhookMessage;
	postback?: { mid?: string; title?: string; payload?: string };
	referral?: Record<string, unknown>;
	reaction?: { mid?: string; action?: string; reaction?: string; emoji?: string };
	read?: { mid?: string };
	message_edit?: unknown;
};

export type InstagramWebhookPayload = {
	object?: string;
	entry?: Array<{
		id?: string;
		time?: number;
		messaging?: InstagramWebhookMessagingEvent[];
		changes?: Array<{ field?: string; value?: unknown }>;
		standby?: unknown;
		messaging_handover?: unknown;
		messaging_optins?: unknown;
	}>;
};

export type IgnoredInstagramEvent = {
	reason: string;
	externalMessageId?: string;
};

export type ParsedInstagramWebhook = {
	messages: NormalizedIncomingMessage[];
	/** Messages the business sent itself (Instagram app or our own Send API). */
	echoes: NormalizedBusinessEcho[];
	/** Referrals (an ad, an ig.me link) that came without a customer message; kept by the webhook, never a turn. */
	referrals: StandaloneReferral[];
	ignored: IgnoredInstagramEvent[];
};

const SHARE_TYPES = new Set([
	"ig_post",
	"ig_reel",
	"reel",
	"share",
	"story_mention",
	"story",
	"ig_story",
]);

/** Meta dashboard "Test" payloads use placeholder IDs like entry id "0". */
const META_TEST_DUMMY_IDS = new Set(["0", "12334", "23245", "<IGID>", "<IGSID>", "MESSAGE_ID"]);

function mapAttachmentKind(type: string): NormalizedAttachmentKind | null {
	if (type === "image" || type === "media") return "image";
	if (type === "video") return "video";
	if (type === "audio") return "audio";
	if (type === "file") return "document";
	if (SHARE_TYPES.has(type)) return "share";
	if (type === "ephemeral") return null;
	return null;
}

function timestampFrom(ms: number | undefined): Date {
	if (typeof ms === "number" && Number.isFinite(ms) && ms > 0) {
		return new Date(ms);
	}
	return new Date();
}

function asStringId(value: unknown): string {
	if (typeof value === "string") return value;
	if (typeof value === "number" && Number.isFinite(value)) return String(value);
	return "";
}

function parseTimestamp(value: unknown): number | undefined {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string" && value.trim()) {
		const n = Number(value);
		if (Number.isFinite(n)) return n;
	}
	return undefined;
}

function buildAttachments(raw: InstagramWebhookAttachment[] | undefined): {
	attachments: NormalizedAttachment[];
	onlyEphemeral: boolean;
	unknownTypes: string[];
} {
	const attachments: NormalizedAttachment[] = [];
	const unknownTypes: string[] = [];
	let ephemeralCount = 0;
	for (const item of raw ?? []) {
		const type = item.type?.trim() ?? "";
		if (!type) continue;
		if (type === "ephemeral") {
			ephemeralCount += 1;
			continue;
		}
		const kind = mapAttachmentKind(type);
		const url = item.payload?.url?.trim() || null;
		if (!kind) {
			unknownTypes.push(type);
			continue;
		}
		const share = kind === "share";
		const title = share && typeof item.payload?.title === "string" ? item.payload.title.trim().slice(0, 2200) : "";
		attachments.push({
			kind,
			externalMediaId: share ? sharedMediaId(item.payload?.ig_post_media_id) ?? sharedMediaId(item.payload?.reel_video_id) : null,
			sourceUrl: url,
			mimeType: null,
			caption: title || null,
			filename: null,
			metadata: { instagramAttachmentType: type },
		});
	}
	const onlyEphemeral =
		ephemeralCount > 0 &&
		attachments.length === 0 &&
		unknownTypes.length === 0 &&
		(raw?.length ?? 0) > 0;
	return { attachments, onlyEphemeral, unknownTypes };
}

function ignore(reason: string, externalMessageId?: string): IgnoredInstagramEvent {
	return externalMessageId ? { reason, externalMessageId } : { reason };
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Meta dashboard field test uses entry.changes[{ field: "messages", value: {...} }]
 * instead of entry.messaging[].
 */
export function changeValueToMessagingEvent(
	value: unknown,
): InstagramWebhookMessagingEvent | null {
	if (!isRecord(value)) return null;
	const sender = isRecord(value.sender) ? value.sender : undefined;
	const recipient = isRecord(value.recipient) ? value.recipient : undefined;
	const message = isRecord(value.message)
		? (value.message as InstagramWebhookMessage)
		: undefined;
	const postback = isRecord(value.postback)
		? (value.postback as InstagramWebhookMessagingEvent["postback"])
		: undefined;
	if (!message && !postback) return null;
	return {
		sender: sender ? { id: asStringId(sender.id) || undefined } : undefined,
		recipient: recipient ? { id: asStringId(recipient.id) || undefined } : undefined,
		timestamp: parseTimestamp(value.timestamp),
		message,
		reaction: isRecord(value.reaction) ? value.reaction : undefined,
		postback,
		referral: isRecord(value.referral) ? value.referral : undefined,
	};
}

export function isMetaDashboardTestEvent(
	accountId: string,
	event: InstagramWebhookMessagingEvent,
): boolean {
	const senderId = asStringId(event.sender?.id);
	const recipientId = asStringId(event.recipient?.id);
	const mid = (event.message?.mid ?? event.postback?.mid ?? "").trim();
	if (accountId === "0") return true;
	if (META_TEST_DUMMY_IDS.has(senderId) || META_TEST_DUMMY_IDS.has(recipientId)) return true;
	if (META_TEST_DUMMY_IDS.has(mid)) return true;
	if (mid.toUpperCase() === "TEST" || mid.startsWith("TEST_")) return true;
	return false;
}

export function isMetaDashboardTestMessage(message: NormalizedIncomingMessage): boolean {
	return message.contextMetadata?.metaDashboardTest === true;
}

function collectMessagingEvents(
	entry: NonNullable<InstagramWebhookPayload["entry"]>[number],
	ignored: IgnoredInstagramEvent[],
): InstagramWebhookMessagingEvent[] {
	const events: InstagramWebhookMessagingEvent[] = [...(entry.messaging ?? [])];
	const otherChangeFields: string[] = [];

	for (const change of entry.changes ?? []) {
		const field = change.field?.trim() || "";
		if (field === "messages") {
			const converted = changeValueToMessagingEvent(change.value);
			if (converted) {
				events.push(converted);
			} else {
				ignored.push(ignore("changes_messages_invalid"));
			}
			continue;
		}
		if (field) otherChangeFields.push(field);
	}

	if (
		otherChangeFields.length > 0 &&
		(entry.messaging == null || entry.messaging.length === 0) &&
		events.length === 0
	) {
		ignored.push(ignore(`changes_only:${otherChangeFields.join(",")}`));
	}

	return events;
}

/**
 * The business wrote to the customer: sender is the business account and the
 * recipient is the customer. Never routed to the agent; dedupe against our own
 * Send API messages happens at persistence time.
 */
function normalizeEcho(
	accountId: string,
	senderId: string,
	recipientId: string,
	event: InstagramWebhookMessagingEvent,
	mid: string,
): { echo?: NormalizedBusinessEcho; ignored?: IgnoredInstagramEvent } {
	const msg = event.message;
	if (!msg || msg.is_deleted === true || msg.is_unsupported === true) {
		return { ignored: ignore("echo_unsupported", mid || undefined) };
	}
	const business = accountId || senderId;
	if (!mid || !business || !recipientId || recipientId === business) {
		return { ignored: ignore("echo_missing_id", mid || undefined) };
	}
	const { attachments } = buildAttachments(msg.attachments);
	const text = msg.text?.trim() || null;
	if (!text && attachments.length === 0) {
		return { ignored: ignore("echo_empty", mid) };
	}
	return {
		echo: {
			channel: "instagram",
			accountId: business,
			externalParticipantId: recipientId,
			externalMessageId: mid,
			text,
			attachments,
			timestamp: timestampFrom(event.timestamp),
		},
	};
}

/**
 * The card Instagram itself adds under a message with a phone number ("Phone number · WhatsApp message · Call"): a
 * second event from the customer, only a template with no cards and nothing else. The customer did not write it and the
 * number is in their own message, so it is not a turn (barriera, 2026-12-12: it failed three times and paused the
 * Agent in the middle of an order). A template with text, a quote, a button or any card stays a message.
 */
function isGeneratedCard(msg: InstagramWebhookMessage | undefined): boolean {
	if (!msg?.attachments?.length || msg.text?.trim() || msg.quick_reply || msg.reply_to || msg.referral) return false;
	return msg.attachments.every((attachment) => {
		const elements = attachment.type === "template" ? attachment.payload?.generic?.elements : undefined;
		return Array.isArray(elements) && elements.length === 0;
	});
}

function normalizeMessagingEvent(
	accountId: string,
	event: InstagramWebhookMessagingEvent,
): {
	message?: NormalizedIncomingMessage;
	echo?: NormalizedBusinessEcho;
	referral?: StandaloneReferral;
	ignored?: IgnoredInstagramEvent;
} {
	const hasInbound = Boolean(event.message || event.postback);
	if (event.reaction) {
		return { ignored: ignore("reaction", event.reaction.mid) };
	}
	if (event.read && !hasInbound) {
		return { ignored: ignore("read", event.read.mid) };
	}
	if (event.message_edit != null && !hasInbound) {
		return { ignored: ignore("message_edit") };
	}

	const senderId = asStringId(event.sender?.id);
	const recipientId = asStringId(event.recipient?.id);
	const msg = event.message;
	const postback = event.postback;
	const mid = (msg?.mid ?? postback?.mid)?.trim() ?? "";
	const metaDashboardTest = isMetaDashboardTestEvent(accountId, event);

	// For Meta test payloads entry.id is often "0"; prefer recipient as business account.
	const resolvedAccountId =
		accountId && accountId !== "0" ? accountId : recipientId || accountId;

	const fromBusiness = Boolean(
		resolvedAccountId && senderId && senderId === resolvedAccountId,
	);
	const testerInbound = msg?.is_self === true;
	if (!metaDashboardTest && !testerInbound && (fromBusiness || msg?.is_echo === true)) {
		return normalizeEcho(resolvedAccountId, senderId, recipientId, event, mid);
	}
	if (msg?.is_deleted === true) {
		return { ignored: ignore("deleted", mid || undefined) };
	}
	if (msg?.is_unsupported === true) {
		return { ignored: ignore("unsupported", mid || undefined) };
	}

	if (!event.postback && !event.referral && isGeneratedCard(msg)) {
		return { ignored: ignore("generated_card", mid || undefined) };
	}

	const { attachments, onlyEphemeral, unknownTypes } = buildAttachments(msg?.attachments);
	if (onlyEphemeral) {
		return { ignored: ignore("ephemeral", mid || undefined) };
	}

	const isPostback = Boolean(postback);
	if (!msg && !isPostback && event.referral) {
		// A customer's referral without a message: kept (not a turn). The business's own or Meta's test events are not.
		const fields = referralFields(event.referral);
		const participantId = asStringId(event.sender?.id);
		if (!fields || metaDashboardTest || fromBusiness || !resolvedAccountId || !participantId || participantId === resolvedAccountId)
			return { ignored: ignore("referral_only") };
		return { referral: { accountId: resolvedAccountId, participantId, receivedAt: timestampFrom(event.timestamp).toISOString(), fields } };
	}
	if (!msg && !isPostback) {
		return { ignored: ignore("empty_event") };
	}

	const participantId = senderId;
	if (!mid || !participantId) {
		return { ignored: ignore("missing_id_or_sender", mid || undefined) };
	}

	const quickReplyPayload = msg?.quick_reply?.payload?.trim() || null;
	const postbackPayload = postback?.payload?.trim() || null;
	const postbackTitle = postback?.title?.trim() || null;
	const interactiveId = quickReplyPayload || postbackPayload;
	const interactiveTitle = postbackTitle || msg?.text?.trim() || interactiveId;

	let text: string | null = msg?.text?.trim() || null;
	if (isPostback) {
		text = postbackTitle || postbackPayload;
	} else if (quickReplyPayload && !text) {
		text = quickReplyPayload;
	}

	const contextMetadata: Record<string, unknown> = {
		instagramAccountId: resolvedAccountId || null,
		metaDashboardTest,
	};
	if (interactiveId) {
		contextMetadata.interactiveReply = {
			id: interactiveId,
			title: interactiveTitle || interactiveId,
		};
	}
	if (quickReplyPayload) contextMetadata.quickReply = { payload: quickReplyPayload };
	if (postback) contextMetadata.postback = postback;
	const referral = event.referral ?? msg?.referral ?? null;
	if (referral) contextMetadata.referral = referral;
	if (msg?.reply_to) contextMetadata.replyTo = msg.reply_to;
	if (unknownTypes.length > 0) {
		contextMetadata.unsupportedType = unknownTypes[0];
	}

	return {
		message: {
			channel: "instagram",
			externalMessageId: mid,
			externalParticipantId: participantId,
			phone: null,
			senderUsername: null,
			senderDisplayName: null,
			text,
			attachments,
			timestamp: timestampFrom(event.timestamp),
			contextMetadata,
			rawPayload: event,
		},
	};
}

export function parseInstagramWebhookPayload(
	payload: InstagramWebhookPayload,
): ParsedInstagramWebhook {
	const messages: NormalizedIncomingMessage[] = [];
	const echoes: NormalizedBusinessEcho[] = [];
	const referrals: StandaloneReferral[] = [];
	const ignored: IgnoredInstagramEvent[] = [];

	if (payload.object !== "instagram") {
		return { messages, echoes, referrals, ignored: [ignore("object_not_instagram")] };
	}

	for (const entry of payload.entry ?? []) {
		const accountId = asStringId(entry.id);
		if (entry.standby != null) ignored.push(ignore("standby"));
		if (entry.messaging_handover != null) ignored.push(ignore("messaging_handover"));
		if (entry.messaging_optins != null) ignored.push(ignore("messaging_optins"));

		const events = collectMessagingEvents(entry, ignored);
		for (const event of events) {
			const result = normalizeMessagingEvent(accountId, event);
			if (result.ignored) ignored.push(result.ignored);
			if (result.message) messages.push(result.message);
			if (result.echo) echoes.push(result.echo);
			if (result.referral) referrals.push(result.referral);
		}
	}

	return { messages, echoes, referrals, ignored };
}
