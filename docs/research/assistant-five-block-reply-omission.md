# Correctness item: a reply with more than four blocks silently loses its Sources or caption

**Recorded:** 2026-12-17, by the Progressive Verified Data research (Stage 1 spec §10.1).
**Status:** open, not scheduled. It is **not** part of Stage 1, and Stage 1 must not fix it (owner decision). It was
found by reading the code; there is no production evidence of how often it happens.

## What
- `MAX_BLOCKS = 4` (`src/lib/business-assistant/blocks.ts:37`).
- `parseBlocks` cuts the list to 4 **before** it filters (`blocks.ts:110–116`). `storableBlocks` uses it.
- `finish` (`service.ts`, the `formatOwnerReply` call) assembles a `clarify` reply's blocks as:
  `resultBlocks (0–2 product tables) + surface? + currencyParts? + sources?`.
- `formatOwnerReply` (`format-reply.ts:24–35`) may prepend a rich caption, and keeps it only when every block is still
  stored (`blocks.length === reply.blocks.length + 1`).

## Failure scenario (INFERRED)
A turn that ran an operational product search (group table + product table), and that then answered with a composed
surface and cited sources:
- **2 tables + surface + Sources** = 4: kept.
- **With a currency-parts block** = 5: the fifth block (Sources) is cut by `parseBlocks`. `blockReply` builds the text
  appendix from the blocks after that cut, so the sources are missing from the stored text, history and copy as well as
  from the screen. The numbered references `[n]` in the prose then point to nothing.
- **With a Markdown caption** = 5 with the rich block: `formatOwnerReply` drops the rich caption instead, so the
  formatted message is shown as plain text.

## Suggested direction (for its own review, not decided)
- Count before assembling, and decide by priority which block yields (the Sources block should never be the one cut).
- Or merge currency parts into the surface when one exists.
- Add a test over every block combination `finish` can assemble.

## P0-4 (2026-12-17, local, branch `research/progressive-tool-results`; owner-approved for local implementation)

**What was reachable.**
- Only one assembled reply exceeds four blocks: two product result tables, a composed surface, the currency parts and
  the Sources.
- Without a surface the most is four blocks (2 tables + currency parts + Sources), so **a five-block reply always has a
  surface**.
- A rich caption on four blocks already falls back to plain text and loses nothing.

**Fix (existing primitives, current limits).** Only when the reply would exceed `MAX_BLOCKS`, the currency parts go
**inside the surface** (`citations.ts currencyPartsInSurface`):
- each part becomes its own dataset (value, currency, label, partial footer), drawn by `defaultComponent`;
- they sit under one section headed with the block's own title and note;
- the model's components are unchanged, and the section is added after them.

So the reply keeps all four other blocks, the Sources included, and the stored text (history, copy) holds both the
Sources and every currency value. Every other reply is exactly as before. With the Stage 1 switch on, the section still
yields first (F1).

**Not covered (blocker, for approval).** The helper returns null, and today's cut remains, when:
- a part's dataset is not in the turn's offer (the offer is full at 8 datasets: `collectDatasets` keeps a result's
  parts together or not at all); or
- the surface would no longer validate (48 components, 8 datasets, 64 KiB) or its narrative would no longer fit.

Closing that needs one of these:

| Option | Effect | Cost |
|---|---|---|
| (a) Raise `MAX_BLOCKS` to 5 | Nothing is cut | A limit change: an open tab with the old client shows four blocks until reloaded (its `parseBlocks` cuts at 4); stored history keeps five |
| (b) Merge currency parts and Sources into one metrics block | Within limits | Changes what the owner reads: two titles and notes become one |
| (c) Drop the second product table first | Within limits | **Loses requested data**; not acceptable under the owner's rule |

**Tests.** `five-block.integration.test.ts`:
- R4 characterization;
- the real finish path, data-only and narrative;
- four blocks unchanged;
- with Stage 1 on;
- stored text = stored blocks.

`currency-parts-surface.test.ts`: the decline cases. Without the fold, the two real-path cases fail (R4 reproduces).

### Review corrections and status (2026-12-17, owner: accepted as incremental, **residual open**)

**Corrections from the independent review:**
- **#2:** the fold declines when any reading it would move is not complete. The block keeps its "Të dhëna të paplota"
  note, which a section heading (no digits) could not carry.
- **#3:** the section goes inside the root only when the root is a vertical stack or a section. A grid or a horizontal
  stack is wrapped in a new vertical stack, so it never gains a new cell or column.
- **Labels:** the folded metrics show each dataset's own label ("Vlera e porosive · EUR"), not the block's
  `${reading.label} · ${currency}`. Both carry the same value and currency.

**When the Sources are still lost (residual, open):**
- a part is not in the turn's datasets;
- the folded surface would not validate;
- a reading is incomplete.

**Remaining alternatives (none implemented; none needs a protocol or limit change except C):**

| Option | Existing primitives | Everything kept | Stored text and copy | Historical replies and native clients | Protocol or limit change |
|---|---|---|---|---|---|
| A. One metrics block holding the currency values and the Sources | Yes | Yes, citations and values in one block | Changes (history and citation text are Desktop's) | OK | No |
| B. The second search table moved into the surface | Partly (rebuilt as a records dataset) | Yes | Changes | OK | No |
| C. `MAX_BLOCKS` = 5 | — | Yes | Unchanged | Old clients drop the fifth block (`parseBlocks` keeps 4) | **Yes** |
| D. Drop the second table | — | **No** | — | — | No. Unacceptable |

**Recommendation:** A, implemented together with Desktop. `MAX_BLOCKS` and the protocol stay unchanged without approval.
