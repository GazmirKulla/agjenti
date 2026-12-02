import { NextResponse } from "next/server";
import { ensureCustomerForConversation } from "@/lib/conversations/ensure-customer";
import { requestUserId } from "@/lib/conversations/transport-access";
import { createServiceSupabase } from "@/lib/supabase/service";
import { isPlatformAdmin } from "@/lib/tenant/access";
import { readProcessProfile } from "@/lib/conversations/profile";
import type { ConversationStatePayload } from "@/lib/workflows/engine";
import { validValue } from "@/lib/workflows/context";

async function canAccess(userId: string, businessId: string) {
	if (await isPlatformAdmin(userId)) return true;
	const service = createServiceSupabase();
	const { data } = await service
		.from("business_users")
		.select("user_id")
		.eq("user_id", userId)
		.eq("business_id", businessId)
		.maybeSingle();
	return Boolean(data);
}

export async function POST(
	request: Request,
	context: { params: Promise<{ id: string; conversationId: string }> },
) {
	const { id: businessId, conversationId } = await context.params;
	const userId = await requestUserId(request);
	if (!userId || !(await canAccess(userId, businessId))) {
		return NextResponse.json({ error: "Forbidden" }, { status: 403 });
	}

	const service = createServiceSupabase();
	const { data: conversation } = await service
		.from("conversations")
		.select("id,channel,customer_id,instagram_participant_id,whatsapp_participant_id,participant_username,participant_display_name")
		.eq("id", conversationId)
		.eq("business_id", businessId)
		.maybeSingle();
	if (!conversation) {
		return NextResponse.json({ error: "Biseda nuk u gjet." }, { status: 404 });
	}
	if (conversation.customer_id) {
		return NextResponse.json(
			{ error: "Kjo bisedë ka tashmë një klient të lidhur." },
			{ status: 409 },
		);
	}

	// A missing or unreadable body links the customer from what the agent already collected.
	const raw = (await request.json().catch(() => null)) as { name?: unknown; phone?: unknown } | null;
	const input = raw && typeof raw === "object" ? raw : {};
	if ((input.name !== undefined && typeof input.name !== "string") || (input.phone !== undefined && typeof input.phone !== "string")) {
		return NextResponse.json({ error: "Kërkesa nuk është e vlefshme." }, { status: 400 });
	}
	const body = { name: input.name?.trim().slice(0, 200), phone: input.phone?.trim() };
	if (body.phone && !validValue(body.phone, "phone")) {
		return NextResponse.json({ error: "Numri i telefonit nuk është i vlefshëm." }, { status: 400 });
	}

	const { data: stateRow } = await service
		.from("conversation_states")
		.select("collected")
		.eq("conversation_id", conversationId)
		.maybeSingle();
	const state = (stateRow?.collected ?? {}) as ConversationStatePayload;
	const workflowCustomer = state.customer ?? {
		name: null,
		phone: null,
		city: null,
		address: null,
	};

	// What the agent collected and validated for this person (current runtime).
	const participant = conversation.channel === "whatsapp" ? conversation.whatsapp_participant_id : conversation.instagram_participant_id;
	const memory = participant
		? await readProcessProfile(businessId, participant, conversation.channel === "whatsapp" ? "whatsapp" : "instagram").catch(() => undefined)
		: undefined;

	const ensured = await ensureCustomerForConversation({
		businessId,
		conversationId,
		displayName:
			body.name?.trim() ||
			memory?.name?.value ||
			workflowCustomer.name ||
			conversation.participant_display_name,
		phone: body.phone?.trim() || memory?.phone?.value || workflowCustomer.phone,
		username: conversation.participant_username,
		instagramUserId: conversation.instagram_participant_id,
	});

	if (!ensured.ok) {
		return NextResponse.json({ error: ensured.error }, { status: ensured.status });
	}

	return NextResponse.json({
		ok: true,
		customerId: ensured.customerId,
		created: ensured.created,
	});
}
