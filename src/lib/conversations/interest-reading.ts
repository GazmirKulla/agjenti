import { prompt } from "@/lib/ai/prompts/files";
import { structured } from "@/lib/ai/model";
import { z } from "zod";

/** Prompt text: prompts/agjenti-i-klienteve/interesi-i-klientit.md */
export const INTEREST_READING_PROMPT = () => prompt("agjenti-i-klienteve/interesi-i-klientit", { interesi: prompt("agjenti-i-klienteve/pjeset/interesi") });

export type InterestReading = { kind: "price" | "availability" | "contact" | "purchase"; summary: string };
type History = { role: "user" | "assistant"; content: string }[];

export const INTEREST_KINDS = ["price", "availability", "contact", "purchase", "none"] as const;
/** The model's reading of buying interest, written once with Zod. Extra keys are ignored, as before. */
const interestContract = z.object({ shown: z.boolean(), kind: z.enum(INTEREST_KINDS), summary: z.string(), evidence: z.string() });

/** Only a reading with a kind, a summary and a quote that is really in the customer's message counts. */
export function acceptInterest(value: unknown, message: string): InterestReading | null {
  const read = interestContract.safeParse(value);
  if (!read.success || !read.data.shown || read.data.kind === "none") return null;
  const summary = read.data.summary.trim().slice(0, 300);
  const evidence = read.data.evidence.trim();
  const normal = (text: string) => text.toLocaleLowerCase().replace(/\s+/g, " ");
  if (!summary || !evidence || !normal(message).includes(normal(evidence))) return null;
  return { kind: read.data.kind, summary };
}

/**
 * A light reading of buying interest for conversations the customer agent does not answer (automatic
 * replies off, or the conversation with staff), so the conversation still becomes a lead. The answering
 * agent reads interest in its own interpretation instead. No phrase lists; null when unsure or unavailable.
 */
export async function readCustomerInterest(message: string, history: History, options: { timeoutMs?: number } = {}): Promise<InterestReading | null> {
  const text = message.trim();
  if (!text || text.length > 4000 || !process.env.OPENAI_API_KEY?.trim()) return null;
  const read = await structured({ role: "utility", name: "customer_interest", schema: interestContract, timeoutMs: options.timeoutMs ?? 5000, maxOutputTokens: 250,
    instructions: INTEREST_READING_PROMPT(),
    input: JSON.stringify({ history: history.slice(-6).map(m => ({ role: m.role, content: m.content.slice(0, 1200) })), currentMessage: text }) });
  return read.ok ? acceptInterest(read.value, text) : null;
}
