import { expect, describe, it } from "vitest";
import { initialSnapshot, type HistoryEntry, type ProcessDefinition } from "./contracts";
import { interpretCustomer } from "./interpret";
import { composeProcessReply } from "./respond";
import { transitionCustomer, recordPresentation, type Environment } from "./transition";

/** The real reading of a photo sent before the process asked for it, with an invented process: meant for the question,
 * meant for something else, or unclear. Calls OpenAI, so it runs only on request:
 *   AGJENTI_LIVE_EVAL=1 OPENAI_API_KEY=… yarn vitest run src/lib/orchestration/early-photo.live.test.ts */
const live = process.env.AGJENTI_LIVE_EVAL === "1" && Boolean(process.env.OPENAI_API_KEY?.trim());
const definition: ProcessDefinition = { id: "cup", versionId: "v", businessId: "b", name: "Filxhan me foto", purpose: "Order a cup printed with the customer's own photo", offerPolicy: "on_request", entry: "photo",
  fields: [{ id: "image", label: "Fotoja për printim", subject: "request", type: "photo", required: true }, { id: "note", label: "Teksti në filxhan", subject: "request", type: "text", required: true }],
  steps: [{ id: "photo", kind: "collect", fieldId: "image", next: "note" }, { id: "note", kind: "collect", fieldId: "note", next: "done" }, { id: "done", kind: "end", label: "Collected" }] };
const photo = "11111111-1111-4111-8111-111111111111:0", second = "22222222-2222-4222-8222-222222222222:0";
const ask = "Na dërgoni foton për filxhanin, ju lutem.";

async function run(sentWith: string | undefined, start: string, message: string, options: { asked?: string; two?: boolean } = {}) {
  const now = Date.now(), asked = options.asked ?? ask;
  const env: Environment = { mode: "test", now, promptTtlMs: 600000, definitions: [definition], startableVersionIds: new Set(["v"]), tools: [],
    customerPhotos: [{ id: photo, at: now - 90000, ...(sentWith ? { text: sentWith } : {}) }, ...(options.two ? [{ id: second, at: now - 80000 }] : [])] };
  const started = transitionCustomer(initialSnapshot("b", "c", "test"), { id: "start", businessId: "b", conversationId: "c", message: start, actor: "customer" },
    { revision: 0, needsClarification: false, commands: [{ kind: "start", definitionId: "cup", versionId: "v", initialFacts: [], evidence: start }] }, env);
  const id = started.state.focusId!, state = recordPresentation(started.state, [started.state.instances[id].wait!.id], now);
  const history: HistoryEntry[] = [...(sentWith ? [{ role: "user" as const, content: sentWith, at: now - 90000 }] : []), { role: "user", content: start, at: now - 60000 }, { role: "assistant", content: asked, at: now - 30000 }];
  state.history = history;
  const { observation } = await interpretCustomer({ message, state, env, history, deadline: now + 40000 });
  const next = transitionCustomer(state, { id: "turn", businessId: "b", conversationId: "c", message, actor: "customer" }, observation, env);
  const reply = await composeProcessReply({ message, env, history, state: next.state, notices: next.notices, channel: "instagram", context: { instructions: "", knowledge: { status: "complete", records: [] } },
    deadline: Date.now() + 30000, missing: { mode: "wait", handoffMessage: "", requests: [] } });
  console.info(`${message}\n→ ${JSON.stringify(observation.commands)}\n→ ${reply.reply}\n`);
  return next.state.instances[id].facts.image?.media;
}

describe.skipIf(!live)("an early photo with the real model", () => {
  it.each([
    ["sq: says it was sent", "Kjo është fotoja", "Dua një filxhan me foto", "po e dërgova foton më lart", {}],
    ["en: says it was sent", "here's the picture for the print", "I want to order a photo cup", "I already sent it", {}],
    ["it: agrees to use it", undefined, "Vorrei una tazza con foto", "sì, quella", { asked: "Uso la foto che ha già inviato?" }],
  ] as const)("uses it (%s)", async (_case, sentWith, start, message, options) => {
    expect(await run(sentWith, start, message, options)).toEqual([photo]);
  }, 60000);
  it.each([
    ["sent to ask about a product", "e keni këtë çantë?", "Dua edhe një filxhan me foto", "sa kushton dërgesa?", {}],
    ["the customer refuses it", undefined, "Dua një filxhan me foto", "jo, do ju dërgoj një tjetër", { asked: "Ta përdor foton që dërguat?" }],
    ["two photos, unclear which", undefined, "Dua një filxhan me foto", "njërën nga ato", { asked: "Cilën nga dy fotot ta përdor?", two: true }],
  ] as const)("does not use it (%s)", async (_case, sentWith, start, message, options) => {
    expect(await run(sentWith, start, message, options)).toBeUndefined();
  }, 60000);
  it("asks whether to use the photo already sent when its purpose is not said", async () => {
    const now = Date.now(), message = "Dua një filxhan me foto";
    const env: Environment = { mode: "test", now, promptTtlMs: 600000, definitions: [definition], startableVersionIds: new Set(["v"]), tools: [], customerPhotos: [{ id: photo, at: now - 60000 }] };
    const next = transitionCustomer(initialSnapshot("b", "c", "test"), { id: "start", businessId: "b", conversationId: "c", message, actor: "customer" },
      { revision: 0, needsClarification: false, commands: [{ kind: "start", definitionId: "cup", versionId: "v", initialFacts: [], evidence: message }] }, env);
    const reply = await composeProcessReply({ message, env, history: [], state: next.state, notices: next.notices, channel: "instagram", context: { instructions: "", knowledge: { status: "complete", records: [] } }, deadline: now + 30000 });
    console.info(`${message}\n→ ${reply.reply}\n`);
    expect(reply.targetIds).toEqual([next.state.instances[next.state.focusId!].wait!.id]);
    expect(reply.reply).toContain("?");
  }, 60000);
});
