import { blockReply, NOTICE_RESERVE, PREFERRED_BLOCKS, SHORT_ANSWER_NOTICE, storableBlocks, type DataBlock, type MessageBlock } from "./blocks";
import { richTextPlain } from "./rich-text";
import { formattedCaption } from "./parse-reply";
import { applyCitations } from "./citations";
import type { ReaderTurn } from "./readers";

/** The text a reply's summary is stored and shown as (before any block appendix): the rich caption's plain text when
 * the message is Markdown, otherwise the message itself. What PROPOSAL_LIMITS.message bounds. */
export function replySummary(message: string): string {
  const rich = formattedCaption(message);
  return rich ? richTextPlain(rich.parts) : message;
}

/** A clarify answer's summary as finish() will store and show it: cite markers numbered, quote markers replaced by the
 * customer's words (applyCitations), then read as rich text. Its length is what PROPOSAL_LIMITS.message bounds. */
export function shownSummary(message: string, turn: ReaderTurn): string {
  return replySummary(applyCitations(message, turn).message);
}

/** The plain caption is authoritative for history and copy. Data blocks take priority in storage. */
/** `businessId`: the business the reply belongs to; a composed surface is stored only for it (storableBlocks). */
/** `shortened`: the answer's composed view could not be stored whole, so this message stands in for it; the owner is
 * told so in a server line after it, which takes its room from the data's text form, never from the message. */
export function formatOwnerReply(message: string, dataBlocks: DataBlock[] = [], businessId?: string, shortened = false): { message: string; blocks?: MessageBlock[] } {
  const text = shortened ? `${message}\n\n${SHORT_ANSWER_NOTICE}` : message;
  const reserve = shortened ? NOTICE_RESERVE : 0;
  const rich = formattedCaption(text);
  if (rich) {
    const caption = richTextPlain(rich.parts);
    const reply = blockReply(caption, dataBlocks, businessId, reserve);
    // The formatted caption is a block of the composed reply (PREFERRED_BLOCKS), never the 5th: that one is for Sources.
    if (reply.blocks.length >= PREFERRED_BLOCKS) return reply;
    const blocks = storableBlocks([rich, ...reply.blocks], businessId);
    if (blocks.length === reply.blocks.length + 1) return { ...reply, blocks };
    return reply;
  }
  return dataBlocks.length ? blockReply(text, dataBlocks, businessId, reserve) : { message: text };
}
