/**
 * Operation conversation.form: the owner asks the Assistant to create an order or a booking for a customer. The
 * Assistant does not create it: it opens the conversation's own form («Krijo porosi», «Cakto takim»), which reads the
 * conversation and fills itself as it does in the Inbox, and the owner checks it and creates it with that form's
 * button. So nothing is prepared, signed or saved here: the reply carries a link to the conversation with its form, as
 * its own paragraph (the app shows it as a button; the web panel as a link).
 *
 * The conversation must be this business's, and the form's section (Porositë, Rezervimet) and the Inbox must be on.
 */
import { createServiceSupabase } from "@/lib/supabase/service";
import { readRichText, type RichTextBlock } from "./rich-text";
import { conversationName } from "./conversation-reader";

export const CONVERSATION_FORMS = { order: { module: "orders", label: "Krijo porosi" }, booking: { module: "bookings", label: "Cakto takim" } } as const;
export type ConversationForm = keyof typeof CONVERSATION_FORMS;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type FormRequest = { conversationId: string; form: ConversationForm };
/** The checked request, or why it is refused (a code for tracking and the planner's repair). */
export function readFormRequest(raw: unknown): FormRequest | { refused: "input" | "conversation" | "form" } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { refused: "input" };
  const { conversationId, form } = raw as { conversationId?: unknown; form?: unknown };
  if (typeof conversationId !== "string" || !UUID.test(conversationId)) return { refused: "conversation" };
  if (form !== "order" && form !== "booking") return { refused: "form" };
  return { conversationId, form };
}

/** The conversation's page with its form: what the app opens natively, and the web panel as a link. */
export function formHref(origin: string, slug: string, conversationId: string, form: ConversationForm) {
  return `${origin.replace(/\/$/, "")}/b/${encodeURIComponent(slug)}/inbox/${conversationId}?form=${form}`;
}

/** The reply: the owner's message, then the link alone in its paragraph ("Krijo porosi · @faqekuqe_"). */
export function formReply(message: string, href: string, form: ConversationForm, name: string): { message: string; blocks: RichTextBlock[] } {
  const label = `${CONVERSATION_FORMS[form].label} · ${name}`.slice(0, 80);
  const text = message.trim() || "Forma hapet e plotësuar nga biseda. Kontrolloje dhe krijoje prej saj.";
  const block = readRichText({ type: "rich_text", version: 1, parts: [{ paragraph: [text] }, { paragraph: [{ href, label: [label] }] }] });
  return { message: `${text}\n\n${label}`, blocks: block ? [block] : [] };
}

type Scope = { businessId: string; slug: string; modules: readonly string[]; origin: string };
/** Opens the form, or says why not in the owner's words; reads one conversation row, writes nothing. */
export async function openConversationForm(scope: Scope, raw: unknown, message: string): Promise<{ message: string; blocks?: RichTextBlock[]; refused?: string }> {
  const request = readFormRequest(raw);
  if ("refused" in request) return { refused: request.refused, message: "Nuk e gjeta bisedën e klientit. Më thuaj emrin ose @username-in e tij." };
  const { module } = CONVERSATION_FORMS[request.form];
  if (!scope.modules.includes("inbox") || !scope.modules.includes(module))
    return { refused: "module_off", message: request.form === "order" ? "Porositë nuk janë të aktivizuara për këtë biznes." : "Rezervimet nuk janë të aktivizuara për këtë biznes." };
  const found = await createServiceSupabase().from("conversations").select("id,participant_display_name,participant_username")
    .eq("business_id", scope.businessId).eq("id", request.conversationId).maybeSingle();
  if (found.error) return { refused: "unavailable", message: "Biseda nuk u lexua. Provo përsëri." };
  if (!found.data) return { refused: "not_found", message: "Nuk e gjeta këtë bisedë te biznesi yt." };
  const row = found.data as { id: string; participant_display_name: string | null; participant_username: string | null };
  return formReply(message, formHref(scope.origin, scope.slug, row.id, request.form), request.form, conversationName(row));
}
