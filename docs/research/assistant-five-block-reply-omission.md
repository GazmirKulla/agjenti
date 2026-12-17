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
