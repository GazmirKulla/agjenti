import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ row: null as Record<string, unknown> | null, error: null as unknown, filters: [] as [string, unknown][] }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: () => {
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: (column: string, value: unknown) => { m.filters.push([column, value]); return chain; },
    maybeSingle: async () => ({ data: m.row, error: m.error }),
  };
  return chain;
} }) }));
import { formHref, formReply, openConversationForm, readFormRequest } from "./conversation-form";

const id = "6bf17210-3114-41fb-81dd-dd734a73b84b";
const scope = { businessId: "biz", slug: "zana", modules: ["inbox", "orders"], origin: "https://www.agjenti.app/" };
beforeEach(() => { m.row = null; m.error = null; m.filters = []; });

it("takes only a conversation id and order or booking", () => {
  expect(readFormRequest({ conversationId: id, form: "order" })).toEqual({ conversationId: id, form: "order" });
  expect(readFormRequest({ conversationId: "@faqekuqe_", form: "order" })).toEqual({ refused: "conversation" });
  expect(readFormRequest({ conversationId: id, form: "customer" })).toEqual({ refused: "form" });
  expect(readFormRequest(null)).toEqual({ refused: "input" });
});

it("links the conversation's page with its form, as a paragraph of its own", () => {
  const href = formHref("https://www.agjenti.app/", "zana", id, "order");
  expect(href).toBe(`https://www.agjenti.app/b/zana/inbox/${id}?form=order`);
  const reply = formReply("Forma e porosisë për @faqekuqe_ është gati.", href, "order", "@faqekuqe_");
  expect(reply.message).toBe("Forma e porosisë për @faqekuqe_ është gati.\n\nKrijo porosi · @faqekuqe_");
  expect(reply.blocks[0].parts).toEqual([{ paragraph: ["Forma e porosisë për @faqekuqe_ është gati."] }, { paragraph: [{ href, label: ["Krijo porosi · @faqekuqe_"] }] }]);
});

it("opens the form of this business's conversation only, and only where its section is on", async () => {
  m.row = { id, participant_display_name: null, participant_username: "faqekuqe_" };
  const opened = await openConversationForm(scope, { conversationId: id, form: "order" }, "");
  expect(opened.refused).toBeUndefined();
  expect(opened.blocks?.[0].parts[1]).toEqual({ paragraph: [{ href: `https://www.agjenti.app/b/zana/inbox/${id}?form=order`, label: ["Krijo porosi · @faqekuqe_"] }] });
  expect(m.filters).toEqual([["business_id", "biz"], ["id", id]]);

  expect((await openConversationForm(scope, { conversationId: id, form: "booking" }, "")).refused).toBe("module_off");
  m.row = null;
  expect((await openConversationForm(scope, { conversationId: id, form: "order" }, "")).refused).toBe("not_found");
});
