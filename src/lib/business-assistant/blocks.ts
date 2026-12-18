import { readChart, chartText, type ChartData } from "@/lib/charts/model";
/**
 * Structured presentation of an Assistant message: formatted prose, cards and tables.
 *
 * The server builds cards and tables from data it read itself (a briefing, a catalog search); the model
 * never writes a data block's numbers, names or prices. Rich text may format model-authored tables,
 * without promoting them to verified data or action references. Blocks are stored with the message, so they
 * survive a refresh, and are validated again before they are shown. A block that does not pass
 * is left out and the message text remains. Display only: a block never authorizes an action.
 */
import { readRichText, richTextPlain, type RichTextBlock } from "./rich-text";
import { formattedCaption } from "./parse-reply";
import { STORED_EVIDENCE, type Surface } from "@/lib/presentation/protocol";
import { surfaceLines, surfaceText, type SurfaceLine } from "@/lib/presentation/text";
import { readStoredSurface, readSurface } from "@/lib/presentation/validate";

export type MetricItem = { label: string; value: number | null; note?: string; href?: string };
export type MetricsBlock = { type: "metrics"; version: 1; title: string; items: MetricItem[]; note?: string };

export type TableColumn = { key: string; label: string; numeric?: boolean };
export type TableRow = { cells: Record<string, string>; ref?: { kind: "product"; id: string } };
export type TableBlock = {
  type: "table"; version: 1; title: string; columns: TableColumn[]; rows: TableRow[];
  /** Exact count of matches when the server knows it; rows may be fewer. */
  total: number | null;
  /** The rows are not the complete answer (scan limit, size budget or more pages). */
  partial: boolean;
  note?: string;
};
export type ChartBlock = { type: "chart"; version: 1; chart: ChartData };
/** A composed presentation (version 2): components bound to datasets the server read, with their provenance. */
export type SurfaceBlock = Surface;
export type DataBlock = MetricsBlock | TableBlock | ChartBlock | SurfaceBlock;
export type MessageBlock = DataBlock | RichTextBlock;
export type BlockType = MessageBlock["type"];

/**
 * The most blocks a reply stores (assistant_messages_blocks_check allows 1 to 5, 20261231220000). A reply is composed
 * to PREFERRED_BLOCKS; the 5th is used only so that Sources are not capped (service.ts finish). Requires that migration:
 * before it, the database refuses a 5-block write.
 */
export const MAX_BLOCKS = 5;
/** The blocks a reply is composed to: the fold, the merge and the supplementary section keep within it. */
export const PREFERRED_BLOCKS = 4;
export const MAX_METRICS = 8;
export const MAX_COLUMNS = 6;
export const MAX_TABLE_ROWS = 60;
/** Compact JSON budget; PostgreSQL also bounds its expanded JSONB text representation. */
export const MAX_BLOCKS_BYTES = 65536;
/** A stored reply's text (assistant_messages.content, char_length ≤ 12,000) and its blocks' text form, at most
 * 8,000 characters plus the "\n\n" before it and nothing else (textAppendix). */
export const REPLY_TEXT_MAX = 12000;
const APPENDIX_TEXT = 8000;
export const APPENDIX_MAX = APPENDIX_TEXT + 2;
/** The longest summary blockReply keeps whole beside the largest appendix: the bound on what the owner is shown as
 * the answer's text (model.ts PROPOSAL_LIMITS.message). Raising it past this would make blockReply cut the summary. */
export const REPLY_SUMMARY_MAX = REPLY_TEXT_MAX - APPENDIX_MAX;
const TEXT = 200, CELL = 300, NOTE = 400;

type Raw = Record<string, unknown>;
const record = (value: unknown): value is Raw => !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, max: number) => typeof value === "string" && value.trim().length > 0 && value.length <= max;
const optionalText = (value: unknown, max: number) => value === undefined || text(value, max);
const uuid = (value: unknown) => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
/** Links stay inside this business's dashboard; nothing external or scriptable. */
const dashboardHref = (value: unknown) => value === undefined || typeof value === "string" && /^\/b\/[a-z0-9-]+(\/[\w\-./?=&]*)?$/i.test(value) && !value.includes("..");
/**
 * A link a stored metrics item can keep: the link itself, the same page without its fragment (#…, which the stored
 * blocks do not hold), or none. One refused link would make the whole block invalid when stored (parseBlocks), so a
 * Sources block keeps every item and loses at most a link's anchor.
 */
export function storableHref(href: string | undefined): string | undefined {
  if (href === undefined || dashboardHref(href)) return href;
  const page = href.split("#")[0];
  return page && dashboardHref(page) ? page : undefined;
}
const columnKey = (value: unknown) => typeof value === "string" && /^[a-z][a-z0-9_]{0,40}$/i.test(value);

function metrics(raw: Raw): MetricsBlock | null {
  if (raw.version !== 1 || !text(raw.title, TEXT) || !optionalText(raw.note, NOTE) || !Array.isArray(raw.items)) return null;
  if (!raw.items.length || raw.items.length > MAX_METRICS) return null;
  const items = raw.items.every(item => record(item) && text(item.label, TEXT) && (item.value === null || count(item.value))
    && optionalText(item.note, NOTE) && dashboardHref(item.href));
  if (!items) return null;
  return { type: "metrics", version: 1, title: raw.title as string, items: (raw.items as Raw[]).map(item => ({
    label: item.label as string, value: item.value as number | null,
    ...(item.note !== undefined ? { note: item.note as string } : {}), ...(item.href !== undefined ? { href: item.href as string } : {}),
  })), ...(raw.note !== undefined ? { note: raw.note as string } : {}) };
}

function table(raw: Raw): TableBlock | null {
  if (raw.version !== 1 || !text(raw.title, TEXT) || !optionalText(raw.note, NOTE) || typeof raw.partial !== "boolean"
    || !(raw.total === null || count(raw.total)) || !Array.isArray(raw.columns) || !Array.isArray(raw.rows)) return null;
  const columns = raw.columns;
  if (!columns.length || columns.length > MAX_COLUMNS || (!raw.rows.length && raw.total !== 0) || raw.rows.length > MAX_TABLE_ROWS
    || (typeof raw.total === "number" && raw.total < raw.rows.length)) return null;
  if (!columns.every(c => record(c) && columnKey(c.key) && text(c.label, TEXT) && (c.numeric === undefined || typeof c.numeric === "boolean"))) return null;
  const keys = columns.map(c => (c as Raw).key as string);
  if (new Set(keys).size !== keys.length) return null;
  const rows = raw.rows.every(row => record(row) && record(row.cells)
    && Object.keys(row.cells).length === keys.length
    && Object.keys(row.cells).every(key => keys.includes(key))
    && Object.values(row.cells).every(value => typeof value === "string" && value.length <= CELL)
    && (row.ref === undefined || record(row.ref) && row.ref.kind === "product" && uuid(row.ref.id)));
  if (!rows) return null;
  return { type: "table", version: 1, title: raw.title as string, total: raw.total as number | null, partial: raw.partial,
    columns: (columns as Raw[]).map(c => ({ key: c.key as string, label: c.label as string, ...(c.numeric ? { numeric: true } : {}) })),
    rows: (raw.rows as Raw[]).map(row => ({ cells: { ...(row.cells as Record<string, string>) },
      ...(row.ref ? { ref: { kind: "product" as const, id: (row.ref as Raw).id as string } } : {}) })),
    ...(raw.note !== undefined ? { note: raw.note as string } : {}) };
}

function chart(raw: Raw): ChartBlock | null {
  const value = raw.version === 1 ? readChart(raw.chart) : null;
  return value ? { type: "chart", version: 1, chart: value } : null;
}
/** Read back without the business at hand (the browser): whole, valid, and read for one business only. Which
 * business is checked when the message is stored (storableBlocks). */
function surface(raw: Raw): SurfaceBlock | null {
  const read = readStoredSurface(raw);
  return read.ok ? read.surface : null;
}
const readers: { [K in BlockType]: (raw: Raw) => Extract<MessageBlock, { type: K }> | null } = { metrics, table, chart, rich_text: readRichText, surface };

/** The valid blocks of a stored or received value, in order. Anything else is left out. */
export function parseBlocks(raw: unknown): MessageBlock[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_BLOCKS).flatMap(item => {
    if (!record(item) || typeof item.type !== "string" || !Object.hasOwn(readers, item.type)) return [];
    const block = readers[item.type as BlockType](item);
    return block ? [block] : [];
  });
}

/** Whether every evidence value in a surface is one stored surfaces may carry yet (protocol STORED_EVIDENCE). */
function storedEvidenceOnly(surface: SurfaceBlock) {
  const allowed = new Set<string>(STORED_EVIDENCE);
  return Object.values(surface.data).every(d => (!d.provenance.evidence || allowed.has(d.provenance.evidence))
    && (d.shape !== "records" || d.fields.every(f => !f.evidence || allowed.has(f.evidence))));
}

/** Blocks to store with a message: only valid ones, and none at all past the size bound. A surface is kept only
 * when every dataset in it was read for `businessId` (the business the message belongs to); without one, none is. */
export function storableBlocks(raw: unknown, businessId?: string): MessageBlock[] {
  const blocks = parseBlocks(raw).filter(block => block.type !== "surface" || !!businessId && readSurface(block, businessId).ok && storedEvidenceOnly(block));
  return blocks.length && new TextEncoder().encode(JSON.stringify(blocks)).length <= MAX_BLOCKS_BYTES ? blocks : [];
}

/** The block as plain lines: what a client without the component shows, and what the model reads in history. */
export function blockText(block: MessageBlock): string {
  if (block.type === "chart") return chartText(block.chart);
  if (block.type === "surface") return surfaceText(block);
  if (block.type === "rich_text") return richTextPlain(block.parts);
  if (block.type === "metrics")
    return [block.title, ...block.items.map(item => `${item.label}: ${item.value ?? item.note ?? "—"}`), block.note].filter(Boolean).join("\n");
  const shown = block.total === null ? "" : block.total === block.rows.length ? ` (${block.total})` : ` (${block.rows.length} nga ${block.total})`;
  return [`${block.title}${shown}`, ...(block.rows.length ? [block.columns.map(c => c.label).join(" · ")] : []),
    ...block.rows.map(row => block.columns.map(c => row.cells[c.key] || "—").join(" · ")),
    block.note].filter(Boolean).join("\n");
}

/** Keep a bounded text rendering for history, copying, and clients without block support. */
function textAppendix(blocks: DataBlock[], max = APPENDIX_TEXT) {
  const text = blocks.map(blockText).join("\n\n");
  if (!text) return "";
  return "\n\n" + (text.length <= max ? text : text.slice(0, max - 1) + "…");
}

/** Server text after a reply whose composed view could not be stored whole (service.ts finish, narrative_too_long). */
export const SHORT_ANSWER_NOTICE = "Pamja e plotë e kësaj përgjigjeje ishte shumë e gjatë për t’u shfaqur; kjo është përgjigjja e shkurtër.";
/** The room a notice takes from the data's text form, so the summary it follows is still kept whole. */
export const NOTICE_RESERVE = SHORT_ANSWER_NOTICE.length + 2;

/**
 * A composed narrative is the whole answer: the panel shows it in place of the message text (message-blocks.tsx).
 * Its stored text is therefore its own text form in reading order, each prose component once and whole (read as
 * plain text, like a summary), never the joined prose followed by a text form that repeats it.
 */
function narrativeOf(blocks: DataBlock[]) {
  return blocks.find((block): block is SurfaceBlock => block.type === "surface" && !!block.narrative);
}
/** Room beside a narrative's own words for the blank lines between its parts and one "…" per part (MAX_BLOCKS parts). */
const NARRATIVE_RESERVE = 4 * MAX_BLOCKS;
const plainProse = (line: SurfaceLine): SurfaceLine => {
  if (!line.prose) return line;
  const rich = formattedCaption(line.text);
  return rich ? { ...line, text: richTextPlain(rich.parts) } : line;
};
const narrativeWords = (surface: SurfaceBlock) => surfaceLines(surface).map(plainProse).filter(line => line.narrative);

/**
 * The length of a narrative's own prose as the owner reads it: its prose components as plain text (citations resolved
 * by the caller), joined in reading order. Headings, data lines (tables, plots, metrics) and the partial-data notice
 * are not counted: data shown beside the prose is not text that replaces the message (service.ts finish). A measure
 * of how much the narrative says, never of what it means.
 */
export function narrativeProseLength(surface: SurfaceBlock) {
  return surfaceLines(surface).filter(line => line.prose).map(plainProse).map(line => line.text).join("\n\n").length;
}

/** Whether a narrative's own words (prose, headings, the partial-data notice) fit the stored reply text whole. A
 * narrative that does not is not stored or shown (service.ts finish): its words are never cut. Counted with a blank
 * line between them, so they also fit whole as a plain summary when the blocks are not stored (storableBlocks). */
export function narrativeFits(surface: SurfaceBlock) {
  return narrativeWords(surface).reduce((n, line) => n + line.text.length + 2, 0) <= REPLY_TEXT_MAX - NARRATIVE_RESERVE;
}

/**
 * The stored text of a reply with a narrative: the narrative's lines, then every other block's text form, in order.
 * The words are kept whole. Data lines share at most the appendix budget (APPENDIX_TEXT), so a reply's text is never
 * longer than the summary-plus-appendix form; short lists (sources, currencies) are given room first. A part whose
 * data does not fit stops at its first line that does not, marked "…"; the blocks still hold the full data.
 */
function narrativeReply(surface: SurfaceBlock, blocks: DataBlock[]) {
  const parts = blocks.map(block => block === surface ? surfaceLines(surface).map(plainProse)
    : blockText(block).split("\n").map(text => ({ text, narrative: false })));
  const words = parts.flat().filter(line => line.narrative).reduce((n, line) => n + line.text.length + 1, 0);
  let room = Math.min(APPENDIX_TEXT, REPLY_TEXT_MAX - NARRATIVE_RESERVE - words);
  const kept = parts.map(lines => lines.map(line => line.narrative));
  const cut = parts.map(() => -1);
  const first = (i: number) => blocks[i].type === "metrics" ? 0 : 1;
  for (const i of parts.map((_, i) => i).sort((a, b) => first(a) - first(b)))
    parts[i].forEach((line, j) => {
      if (line.narrative || cut[i] >= 0) return;
      if (line.text.length + 1 <= room) { kept[i][j] = true; room -= line.text.length + 1; } else cut[i] = j;
    });
  const text = parts.map((lines, i) => lines.flatMap((line, j) => kept[i][j] ? [line.text] : j === cut[i] ? ["…"] : [])
    .join("\n")).filter(Boolean).join("\n\n");
  // Unreachable when the narrative was checked (narrativeFits); a reply that skipped the check is still marked, not cut silently.
  return text.length <= REPLY_TEXT_MAX ? text : text.slice(0, REPLY_TEXT_MAX - 1) + "…";
}

/** `reserve`: characters of the appendix budget given to the summary (a notice appended to it, NOTICE_RESERVE). */
export function blockReply(summary: string, raw: unknown, businessId?: string, reserve = 0) {
  const blocks = storableBlocks(raw, businessId).filter(block => block.type !== "rich_text");
  const narrative = narrativeOf(blocks);
  if (narrative) return { message: narrativeReply(narrative, blocks), blocks };
  const appendix = textAppendix(blocks, APPENDIX_TEXT - reserve);
  return { message: summary.slice(0, REPLY_TEXT_MAX - appendix.length) + appendix, blocks };
}

/** Hide only the exact text already displayed by the validated cards or table. A stored narrative reply is wholly
 * the narrative's text form, so nothing of it is a caption; a reply stored before that keeps its content. */
export function blockCaption(content: string, blocks: MessageBlock[]) {
  const all = blocks.filter(block => block.type !== "rich_text");
  const last = all.at(-1);
  // A reply stored with a supplementary section (read-data.ts sectionPlace) has the text of its other blocks only: the
  // section is either last (after an answer with a visual of its own) or, after an answer without one, its only visual,
  // followed only by the values and Sources. Those forms are tried after today's, so a reply whose text matches today's
  // form is shown exactly as before; the position test only decides which text is the caption, never how any block is labelled.
  const visuals = all.flatMap((block, i) => block.type === "metrics" ? [] : [i]);
  const placed = visuals.length === 1 && visuals[0] < all.length - 1 ? all[visuals[0]] : null;
  const forms = [all, ...(last?.type === "surface" && !last.narrative ? [all.slice(0, -1)] : []),
    ...(placed?.type === "surface" && !placed.narrative ? [all.filter(block => block !== placed)] : [])];
  for (const data of forms) {
    const narrative = narrativeOf(data);
    if (narrative) { if (content === narrativeReply(narrative, data)) return ""; continue; }
    // A reply with the short-answer notice stored a shorter appendix (blockReply reserve).
    for (const appendix of [textAppendix(data), textAppendix(data, APPENDIX_TEXT - NOTICE_RESERVE)])
      if (appendix && content.endsWith(appendix)) return content.slice(0, -appendix.length);
  }
  return content;
}
