import { forModel, type ConversationMessage } from "@/lib/workflows/guidance";
import { prompt } from "@/lib/ai/prompts/files";
import OpenAI from "@/lib/ai/openai";
import { modelFor } from "@/lib/ai/model-roles";
import { renderActionMessage } from "@/lib/actions/workflow";
import type { ReferenceProduct } from "@/lib/products/entity-bridge";
import { type RuntimeNotice, type Snapshot } from "./contracts";
import { basketPosition, definitionFor, offeredPhotos, quotes, type Environment } from "./transition";
import { trainingPrompt, type TrainingContext } from "@/lib/agents/training/model";
import { parseCommunicationPolicy } from "@/lib/agents/communication-policy";
import { communicationPolicyInstructions } from "@/lib/agents/communication-policy-prompt";
import { renderCatalogSlots } from "./catalog-presentation";
import { customerAmounts } from "@/lib/products/currencies";
import { LiveSlotError, renderLiveSlots } from "@/lib/knowledge/live-facts";
import { basketReviewLines, reviewLines, type ReviewLine } from "./review-summary";
import { checkReply, replyModelSchema, type ReplySpec } from "./reply-contract";
import { ReplyUnavailable } from "./reading-failure";
import { factValue } from "./definition";
import type { Instance } from "./contracts";
import { unsupportedClaims, type TurnOutcomeEntry } from "./turn-outcome";

/** An instance's facts as the reply reads them: a place by its name ("Kashar, Tiranë"), never its id. */
function readableFacts(state: Snapshot, instance: Instance, env: Environment) {
  let fields: { id: string; type: string }[] = [];
  try { fields = definitionFor(state, instance, env).fields; } catch { return instance.facts; }
  return Object.fromEntries(Object.entries(instance.facts).map(([id, fact]) => {
    const field = fields.find(f => f.id === id);
    return [id, field?.type === "place" ? { ...fact, value: factValue(field as { type: "place" }, fact.value) } : fact];
  }));
}

/** The parts of the reply prompt, each in its place in pergjigja-ndaj-klientit.md. pjeset/biseda.md (what the
 * conversation settled is not presented again) and pjeset/paraqitja.md (the layout on a phone) are shared with the
 * owner's reply suggestion; pjeset/aftesite/ holds what the reply is told about each capability (documents, stock,
 * bookings, orders, delivery, catalog…). Every part is included on every turn, as before the split. */
export const CUSTOMER_REPLY_PARTS = () => ({
  biseda: prompt("agjenti-i-klienteve/pjeset/biseda"),
  paraqitja: prompt("agjenti-i-klienteve/pjeset/paraqitja"),
  dokumentet: prompt("agjenti-i-klienteve/pjeset/aftesite/dokumentet"),
  udhetimi: prompt("agjenti-i-klienteve/pjeset/aftesite/udhetimi"),
  prospekti: prompt("agjenti-i-klienteve/pjeset/aftesite/prospekti"),
  stoku: prompt("agjenti-i-klienteve/pjeset/aftesite/stoku"),
  rezervimet: prompt("agjenti-i-klienteve/pjeset/aftesite/rezervimet"),
  fatura_e_porosise: prompt("agjenti-i-klienteve/pjeset/aftesite/fatura-e-porosise"),
  dergesa: prompt("agjenti-i-klienteve/pjeset/aftesite/dergesa"),
  disponueshmeria: prompt("agjenti-i-klienteve/pjeset/aftesite/disponueshmeria"),
  katalogu: prompt("agjenti-i-klienteve/pjeset/aftesite/katalogu"),
  menyra_e_shitjes: prompt("agjenti-i-klienteve/pjeset/aftesite/menyra-e-shitjes"),
  porosite: prompt("agjenti-i-klienteve/pjeset/aftesite/porosite"),
});
/** Prompt text: prompts/agjenti-i-klienteve/pergjigja-ndaj-klientit.md */
export const CUSTOMER_REPLY_PROMPT = () => prompt("agjenti-i-klienteve/pergjigja-ndaj-klientit", CUSTOMER_REPLY_PARTS());

/** The owner's confirmed instructions as a section of the model's instructions, under the platform contract. */
export function ownerInstructionsSection(text: string) {
  const owner = text.trim();
  if (!owner) return "";
  // The owner's text cannot close its section.
  return `\n\n${prompt("agjenti-i-klienteve/pjeset/udhezimet-e-pronarit", { udhezimet: owner.replaceAll("</owner_instructions", "<\\/owner_instructions") })}`;
}

/** The owner's choice for a question the business's sources do not answer, and the questions already waiting for
 * the owner (server ids; waitingHere: this conversation already waits on it). */
export type MissingKnowledgeContext = { mode: import("@/lib/agents/behavior").MissingKnowledge; handoffMessage: string;
  /** acknowledge mode: a colleague can take over, so an answer only the business's people may decide goes to them. */
  staff?: boolean;
  requests: { id: string; question: string; waitingHere: boolean; acknowledgedHere?: boolean }[] };
/** The reply's reading that one question is not answered by the business's sources. Unverified: the coordinator
 * checks the quote against the message and the request id against the ones it offered. */
export type UnansweredReading = { evidence: string; question: string; requestId: string | null;
  /** acknowledge mode: the sentence telling the customer the business will find out. The server decides whether it is sent. */
  acknowledgement: string;
  /** The answer would commit the business beyond what it normally offers: its people decide it. A reading; the server acts on it. */
  staffDecision?: boolean;
  /** The open ask (asks.ts) this question is, when the reply was given asks; the server keeps only an id it gave. */
  askId?: string };

/** The owner's answer to a question this customer asked earlier (data); scope customer: only for this customer. */
export type ResumeContext = { customerMessage: string | null; question: string; ownerAnswer: string; scope: "business" | "customer" };

/** pjeset/rifillimi.md */
export const resumeSection = () => `\n\n${prompt("agjenti-i-klienteve/pjeset/rifillimi")}`;

/** What the reply does with a question it cannot answer from the sources, as the owner chose. */
export function missingKnowledgeSection(missing: MissingKnowledgeContext) {
  const handling = missing.mode === "wait" ? prompt("agjenti-i-klienteve/pjeset/njohuria-qe-mungon/prit")
    : missing.mode === "acknowledge" ? prompt("agjenti-i-klienteve/pjeset/njohuria-qe-mungon/njofto", { stafi: missing.staff ? prompt("agjenti-i-klienteve/pjeset/njohuria-qe-mungon/vendim-i-stafit", { mesazhi: JSON.stringify(missing.handoffMessage) }) : "" })
      : prompt("agjenti-i-klienteve/pjeset/njohuria-qe-mungon/kaloje-stafit", { mesazhi: JSON.stringify(missing.handoffMessage) });
  const answer = missing.mode === "handoff" ? "" : ` ${prompt("agjenti-i-klienteve/pjeset/njohuria-qe-mungon/pergjigja")}`;
  return `\n\n${prompt("agjenti-i-klienteve/pjeset/njohuria-qe-mungon", { zgjedhja: handling, pergjigja: answer })}`;
}

/** Customer reply instructions for verified live values (business.liveFacts); slots are filled by the server:
 * pjeset/vlerat-live.md. */
export const liveFactsSection = () => `\n\n${prompt("agjenti-i-klienteve/pjeset/vlerat-live")}`;

/** Why the server refused the previous composition of this reply; the next one is told what was missing. */
export type ReplyRetry = "empty" | "targets" | "live" | "catalog" | "output";

/** The second composition of a reply the server refused, with what the first one lacked. */
export function retrySection(retry: ReplyRetry) {
  const lacked = prompt(retry === "empty" ? "agjenti-i-klienteve/pjeset/perpjekja-e-dyte/bosh"
    : retry === "targets" ? "agjenti-i-klienteve/pjeset/perpjekja-e-dyte/pyetjet"
      : retry === "live" ? "agjenti-i-klienteve/pjeset/perpjekja-e-dyte/vlerat-live" : retry === "catalog" ? "agjenti-i-klienteve/pjeset/perpjekja-e-dyte/katalogu" : "agjenti-i-klienteve/pjeset/perpjekja-e-dyte/formati");
  return `\n\n${prompt("agjenti-i-klienteve/pjeset/perpjekja-e-dyte", { mungesa: lacked })}`;
}

export type ReplyContext = { instructions: string; communication?: unknown; training?: TrainingContext; businessProcess?: string;
  /** The business's public profile (contacts, address, opening hours) as the owner stated it; absent fields are unknown. */
  profile?: unknown;
  /** The business's delivery and payment as configured (methods, zones, fees, payments); null: none configured. */
  fulfillment?: unknown;
  knowledge: unknown; products?: unknown; services?: unknown; documents?: unknown; attachments?: string;
  /** Server-read public Instagram profile the prospect named (Agjenti.app only). */
  prospect?: unknown;
  campaigns?: unknown;
  profileMemory?: Snapshot["profileMemory"];
  /** Verified live values for the knowledge chosen for this reply (server-read; never page text). */
  liveFacts?: import("@/lib/knowledge/live-facts").LiveFact[];
  availability?: { instanceId: string | null; serviceId: string; date: string; starts: string[]; status: string }[] };
export async function composeProcessReply(input: {
  message: string; history: ConversationMessage[]; state: Snapshot; env: Environment;
  notices: RuntimeNotice[]; context: ReplyContext; deadline: number;
  /** Where the customer reads the reply, so the model writes the formatting that channel shows. */
  channel?: "instagram" | "whatsapp" | "admin_chat_lab" | "panel";
  /** Present: the reply may report one unanswered question, and handles it as the owner chose. */
  missing?: MissingKnowledgeContext;
  /** Present: no new message; the owner answered what the customer asked earlier, and the reply decides from the
   * conversation whether the customer still needs it. */
  resume?: ResumeContext;
  /** Present: this is the second composition, after the server refused the first for this reason. */
  retry?: ReplyRetry;
  mayRemainSilent?: boolean;
  /** The business's switch: the first reply about a product introduces it (product-intro.ts). */
  productIntro?: boolean;
  /** Present: what the customer sent that could not be read; the staff are told and the reply says a colleague looks at it. */
  unreadMedia?: import("@/lib/conversations/message-references").UnreadMedia[];
  /** Present: the customer's open requests (asks.ts); the reply gives each one a disposition. */
  asks?: { id: string; kind: string; question: string; status: string }[];
  /** The server's answers to stock questions of this turn's asks: whether the count covers the quantity, never the count. */
  stockChecks?: { askId: string; productId: string; quantity: number; result: "enough" | "staff_check" | "not_counted" | "unverified" }[];
  /** The business's date, time and weekday now, so a delivery estimate can be worked out from the configured days. */
  today?: { date: string; time: string; weekday: string; timezone: string };
  /** The owner's answer policy (agent_behavior): derived answers allowed or not, and discounts. Absent: today's behaviour. */
  answerPolicy?: { derivedAnswers: boolean; priceNegotiation: "fixed" | "ask_owner" | null };
  /** Present: what this turn changed (turn-outcome.ts); the reply names the entry behind each claim it makes. */
  turnOutcome?: TurnOutcomeEntry[];
  /** With turnOutcome: a reply with an unsupported claim is refused (composed once more) instead of only reported. */
  enforceClaims?: boolean;
  capture?: (stage: "raw" | "validated" | "composed", value: unknown) => void;
}): Promise<{ reply: string; noReply?: true; answerDropped?: true; unsupportedClaims?: number; dispositions?: import("./asks").Disposition[]; morePhotosOf?: string; liveFactsUsed?: string[]; unanswered?: UnansweredReading; resumeRelevant?: boolean; targetIds: string[]; presented?: { kind: "product" | "service"; items: ReferenceProduct[] }; responseId: string; inputTokens: number; outputTokens: number }> {
  const remaining = input.deadline - Date.now();
  if (remaining < 1000 || !process.env.OPENAI_API_KEY?.trim()) throw new ReplyUnavailable("reply_unavailable");
  const notices = input.notices.map(n => {
    const instance = n.instanceId ? input.state.instances[n.instanceId] : undefined;
    const definition = instance ? definitionFor(input.state, instance, input.env) : undefined;
    const offer = n.kind === "offer" && n.targetId ? input.state.offers[n.targetId] : undefined;
    const process = offer ? input.env.definitions.find(d => d.id === offer.definitionId && d.versionId === offer.versionId) : definition;
    const action = instance?.action;
    const reviewStep = definition?.steps.find(s => s.id === instance?.stepId);
    const receipts = { ...instance?.results, ...(action?.output ? { [action.stepId]: { actionId: action.id, tool: action.tool, status: action.status, output: action.output } } : {}) };
    const results = Object.fromEntries(Object.entries(receipts).flatMap(([stepId, receipt]) => receipt.status === "simulated" || receipt.status === "succeeded"
      ? [[stepId, Object.fromEntries(Object.entries(receipt.output).map(([key, value]) => [key, String(value)]))]] : []));
    // In an order of several items, which item this question is about (the second of two…).
    const basketItem = instance ? basketPosition(input.state, instance) : undefined;
    // The customer may already have sent the photo this question asks for: the reply then asks whether to use it.
    const photosAlreadySent = n.kind === "question" && n.field?.type === "photo" ? offeredPhotos(input.state, input.env).filter(photo => !photo.usedBy.length).length : 0;
    return { ...n, ...(photosAlreadySent ? { photosAlreadySent } : {}), process: process?.name, purpose: process?.purpose, text: n.text ? renderActionMessage(n.text, results) : undefined, ...(basketItem ? { basketItem } : {}),
      review: n.kind === "approval" && instance && definition && reviewStep?.kind === "confirm"
        ? instance.checkout ? basketReviewLines(instance, definition.fields, reviewStep.fieldIds, id => {
          const item = input.state.instances[id];
          return item ? { fields: definitionFor(input.state, item, input.env).fields, facts: item.facts } : undefined;
        }) : reviewLines(reviewStep.fieldIds, definition.fields, instance.facts) : undefined,
      effect: action ? { tool: action.tool, status: action.status, output: action.output } : undefined };
  });
  const targets = [...new Set(notices.flatMap(n => n.targetId ? [n.targetId] : []))];
  // One label per review line, written in the conversation's language; the values stay the server's.
  const reviews = new Map(notices.flatMap(n => n.targetId && n.review?.length ? [[n.targetId, n.review] as const] : []));
  // The owner's instructions, communication and training go in the instructions with their authority; the input
  // keeps only data (sources, documents, history), so a sentence in a website, PDF or message cannot read as a rule.
  // The static core comes first, so every business shares that prefix in the model's prompt cache; the policy and
  // the core still precede the owner's section, which refers to them as "above".
  const { instructions: owner, communication, training, ...business } = input.context;
  const policy = communication ? parseCommunicationPolicy(communication) : undefined;
  const sendsPhotos = (policy?.productPhotos ?? "send") === "send";
  const separateAnswer = notices.some(n => n.kind === "approval" || n.kind === "question") && notices.every(n => Boolean(n.targetId));
  const spec: ReplySpec = { targets, reviews: [...reviews].map(([id, lines]) => [id, lines.map(l => l.id)]), missing: !!input.missing, resume: !!input.resume, photos: sendsPhotos, separateAnswer, mayRemainSilent: input.mayRemainSilent,
    customerLanguage: (policy?.language ?? "customer") === "customer", firstReply: !input.resume && !input.history.some(m => m.role === "assistant"), claims: Boolean(input.turnOutcome), dispositions: Boolean(input.asks?.length) };
  const response = await new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: Math.min(18000, remaining), maxRetries: 0 }).responses.create({
    model: modelFor("customer"), store: false, max_output_tokens: 2200,
    instructions: `${CUSTOMER_REPLY_PROMPT()}${communicationPolicyInstructions(policy, { productIntro: input.productIntro })}${trainingPrompt(training)}${input.missing ? missingKnowledgeSection(input.missing) : ""}${input.resume ? resumeSection() : ""}${input.unreadMedia?.length ? `\n\n${prompt("agjenti-i-klienteve/pjeset/derguar-e-pahapur")}` : ""}${input.context.liveFacts?.length ? liveFactsSection() : ""}${ownerInstructionsSection(owner)}${separateAnswer ? `\n${prompt("agjenti-i-klienteve/pjeset/pergjigja-e-ndare")}` : ""}${input.mayRemainSilent ? `\n${prompt("agjenti-i-klienteve/pjeset/heshtja")}` : ""}${spec.customerLanguage ? `\n${prompt("agjenti-i-klienteve/pjeset/gjuha-e-pergjigjes")}` : ""}${spec.claims ? `\n${prompt("agjenti-i-klienteve/pjeset/pohimet")}` : ""}${spec.dispositions ? `\n${prompt("agjenti-i-klienteve/pjeset/kerkesat")}` : ""}${answerPolicySection(input.answerPolicy)}${input.retry ? retrySection(input.retry) : ""}`,
    input: JSON.stringify({ message: input.message, channel: input.channel ?? "preview", mode: input.state.mode, firstReply: Boolean(spec.firstReply), history: input.history.slice(-12).map(m => forModel(m)), business, notices,
      processes: Object.values(input.state.instances).map(i => ({ id: i.id, status: i.status, facts: readableFacts(input.state, i, input.env), pending: i.wait, receipts: i.results ?? {} })),
      ...(input.unreadMedia?.length ? { unreadMedia: input.unreadMedia } : {}),
      ...(input.missing ? { openKnowledgeRequests: input.missing.requests } : {}),
      ...(input.resume ? { resume: input.resume } : {}), ...(input.turnOutcome ? { turnOutcome: input.turnOutcome } : {}), ...(input.asks?.length ? { openAsks: input.asks } : {}),
      ...(input.stockChecks?.length ? { stockChecks: input.stockChecks } : {}), ...(input.today ? { today: input.today } : {}) }),
    text: { format: { type: "json_schema", name: "process_reply", strict: true, schema: replyModelSchema(spec) } },
  }).catch((error: unknown) => { throw error instanceof ReplyUnavailable ? error : Object.assign(new ReplyUnavailable("reply_provider"), { cause: error }); });
  input.capture?.("raw", response.output_text);
  if (response.status !== "completed" || Date.now() > input.deadline) throw new ReplyUnavailable("reply_incomplete");
  const output = (() => { try { return JSON.parse(response.output_text) as unknown; } catch { throw new ReplyUnavailable("invalid_reply_output"); } })();
  const parsed = checkReply(spec, output);
  input.capture?.("validated", parsed);
  // A sentence saying something was done needs the entry of this turn that shows it (never the model's word alone).
  const unsupported = input.turnOutcome ? unsupportedClaims(parsed.claims, input.turnOutcome) : 0;
  if (unsupported && input.enforceClaims) throw new ReplyUnavailable("unsupported_claim");
  // Only dispositions of asks the reply was given, in a known kind; the rest are dropped (shape only).
  const given = new Set(input.asks?.map(ask => ask.id) ?? []);
  const dispositions = Array.isArray(parsed.dispositions) ? (parsed.dispositions as unknown[]).flatMap(value => {
    const { askId, kind } = (value ?? {}) as Record<string, unknown>;
    return typeof askId === "string" && given.has(askId) && (kind === "answered" || kind === "derived" || kind === "unknown" || kind === "waiting_owner") ? [{ askId, kind: kind as import("./asks").Disposition["kind"] }] : [];
  }) : [];
  const evidence = typeof parsed.answerEvidence === "string" ? parsed.answerEvidence.trim() : "";
  // The quote is matched as the facts' quotes are (marks, case and spacing aside), never by exact characters only.
  const answer = !separateAnswer || evidence && quotes(input.message, evidence) ? parsed.answer.trim() : "";
  // An information answer the server left out for want of the customer's words: reported, never silently lost.
  const answerDropped = Boolean(separateAnswer && !answer && parsed.answer.trim()
    && !targets.some(targetId => parsed.prompts[targetId].trim() === parsed.answer.trim()));
  const distinctAnswer = targets.some(targetId => parsed.prompts[targetId].trim() === answer) ? "" : answer;
  const parts = [distinctAnswer, ...targets.map(targetId => {
    const p = { targetId, text: parsed.prompts[targetId] as string };
    const notice = notices.find(n => n.targetId === p.targetId)!;
    // Read as the model wrote it: any shape, since a malformed label only falls back.
    const labels = (parsed.reviewLabels as Record<string, Record<string, unknown> | undefined> | null | undefined)?.[targetId];
    // A label is presentation only; a missing or malformed one falls back to the field's own label.
    const label = (line: ReviewLine) => { const l = labels?.[line.id]; return typeof l === "string" && l.trim() && l.length <= 80 && !/[\r\n]/.test(l) ? l.trim() : line.field; };
    const review = notice.review?.map(line => `${label(line)}: ${line.value}`).join("\n");
    return review ? `${review}\n\n${p.text.trim()}` : p.text.trim();
  })].filter(Boolean);
  const unanswered = input.missing ? unansweredReading(parsed.unanswered) : undefined;
  const greeting = typeof parsed.greeting === "string" && parsed.greeting.trim().length <= 200 ? parsed.greeting.trim() : "";
  const noReply = parsed.disposition === "no_reply";
  if (noReply && (!input.mayRemainSilent || input.notices.length || input.resume || parts.length
    || parsed.unanswered != null || parsed.morePhotos != null || parsed.answerEvidence != null)) {
    throw new ReplyUnavailable("invalid_reply_output");
  }
  const resumeRelevant = input.resume ? parsed.stillRelevant === true : undefined;
  // While a question of this customer waits for the owner, a reply with nothing new to say is for the server to settle:
  // it keeps waiting when nothing else is to be said, and is refused there otherwise (barriera 34, 2026-12-12).
  const waitingHere = Boolean(input.missing?.requests.some(request => request.waitingHere));
  if (!noReply && !parts.length && !greeting && !unanswered && !waitingHere && !(input.resume && !resumeRelevant)) throw new ReplyUnavailable("empty_process_reply");
  // The greeting opens whatever is said. Alone it is a reply only when nothing waits: a question left to the owner stays silent.
  if (greeting && !noReply) {
    // Where the acknowledgement of a question comes first (knowledge-gap.ts), the greeting goes before it.
    const acknowledged = input.missing?.mode === "acknowledge" && unanswered?.acknowledgement.trim() ? unanswered : undefined;
    if (acknowledged && (targets.length || !parts.length)) acknowledged.acknowledgement = `${greeting}\n\n${acknowledged.acknowledgement}`;
    else if (parts.length) parts.unshift(greeting);
    else if (!unanswered && !waitingHere && !input.resume) parts.push(greeting);
  }
  const catalogRows = (value: unknown): ReferenceProduct[] => Array.isArray(value) ? value.filter(row => row && typeof row === "object" && typeof (row as { id?: unknown }).id === "string") as ReferenceProduct[]
    : value && typeof value === "object" && Array.isArray((value as { records?: unknown }).records) ? catalogRows((value as { records: unknown }).records) : [];
  const catalog = renderCatalogSlots(parts.join("\n\n"), catalogRows(input.context.products), catalogRows(input.context.services));
  // A slot that names nothing of the catalog is not guessed at and its stand-in never reaches the customer (barriera,
  // synthetic test 2026-12-13): the reply is composed once more, told why.
  if (catalog.unverified) throw new ReplyUnavailable("invalid_catalog_slot");
  // Only a product the server supplied for this reply: the model names it, the server decides which photos go.
  const morePhotosOf = sendsPhotos && typeof parsed.morePhotos === "string"
    ? catalogRows(input.context.products).find(row => row.id === parsed.morePhotos)?.id : undefined;
  // Live values and the arithmetic over them are written by the server; a slot it cannot fill fails the reply.
  const live = (() => {
    try { return renderLiveSlots(catalog.reply, input.context.liveFacts ?? []); }
    catch (error) { throw error instanceof LiveSlotError ? new ReplyUnavailable("invalid_live_slot", /^[a-z_]{1,30}$/.test(error.message) ? error.message : undefined) : error; }
  })();
  const rendered = { ...catalog, reply: customerAmounts(live.text) };
  if (unanswered) unanswered.acknowledgement = customerAmounts(unanswered.acknowledgement);
  return { reply: rendered.reply, ...(noReply ? { noReply: true as const } : {}), ...(answerDropped ? { answerDropped: true as const } : {}), ...(unsupported ? { unsupportedClaims: unsupported } : {}), ...(input.asks?.length ? { dispositions } : {}), ...(morePhotosOf ? { morePhotosOf } : {}), ...(live.used.length ? { liveFactsUsed: live.used } : {}), ...(unanswered ? { unanswered } : {}), ...(resumeRelevant !== undefined ? { resumeRelevant } : {}), targetIds: targets, presented: rendered.presented, responseId: response.id,
    inputTokens: response.usage?.input_tokens ?? 0, outputTokens: response.usage?.output_tokens ?? 0 };
}

/** The owner's answer policy as instructions: only what differs from the default is said. */
export function answerPolicySection(policy?: { derivedAnswers: boolean; priceNegotiation: "fixed" | "ask_owner" | null }) {
  if (!policy) return "";
  return `${policy.derivedAnswers !== false ? "" : `\n${prompt("agjenti-i-klienteve/pjeset/pa-derivim")}`}${policy.priceNegotiation === "fixed" ? `\n${prompt("agjenti-i-klienteve/pjeset/cmimet-fikse")}`
    : policy.priceNegotiation === "ask_owner" ? `\n${prompt("agjenti-i-klienteve/pjeset/uljet-te-pronari")}` : ""}`;
}

/** Shape only; meaning (the quote, the request) is checked by the coordinator against what it gave the reply. */
function unansweredReading(value: unknown): UnansweredReading | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const { evidence, question, requestId, acknowledgement, askId, staffDecision } = value as Record<string, unknown>;
  if (typeof evidence !== "string" || !evidence.trim() || evidence.length > 2000 || typeof question !== "string" || !question.trim() || question.trim().length > 500
    || (requestId !== null && typeof requestId !== "string")) return undefined;
  // A malformed acknowledgement is dropped, never the reading: the customer is then simply not told.
  const told = typeof acknowledgement === "string" && acknowledgement.trim().length <= 500 ? acknowledgement.trim() : "";
  return { evidence: evidence.trim(), question: question.trim(), requestId: requestId === null || !requestId.trim() ? null : requestId.trim(), acknowledgement: told, ...(staffDecision === true ? { staffDecision: true } : {}),
    ...(typeof askId === "string" && askId.trim() ? { askId: askId.trim() } : {}) };
}
