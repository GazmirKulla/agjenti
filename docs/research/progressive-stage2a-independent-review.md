# Stage 2a, F2 and P0-4: independent review, R1 recommendation and GO/NO-GO (2026-12-17)

**Branch:** `research/progressive-tool-results`, `b7868833..6056bf28`. Local only: not merged, pushed or deployed.
Stage 2a is off. No code was changed in this round. A test merge with `main` `fbe2fd7b` has no conflicts.
`feat/p0-3-partial-recovery` exists but has no commits yet.

## 1. Independent review findings

The independent reviewer found no high-severity issue. These checks passed:
- tenant isolation and authorization;
- entitlements and gates;
- fail-closed reader setting (18 adversarial values all gave analytics only);
- exact Stage 1;
- atomic currency parts;
- eligibility;
- no new queries or model calls;
- stored content;
- JSON/SSE parity;
- recovery;
- no action controls;
- limits and section order;
- F2;
- privacy of the named fields.

Not run by the reviewer: build, full suite, streaming runtime, lab browser check, VoiceOver. I ran the first four
before the review, and they passed. VoiceOver has not been run by anyone.

| # | Severity | Class | Finding | Evidence |
|---|---|---|---|---|
| 1 | Medium | Verified defect in the contract text; **integration blocker** | §15.8 says only the timeline carries outside text. The items unit also carries website product names (`item-summary.ts:18` → `reader-datasets.ts:42`). Courier event labels can hold a recipient's name or street | Probe: `Produkt +355691234567` in `order7_items`; `Dorëzuar te Arben, rr. Durrësit` in `order7_timeline` |
| 2 | Low | New regression (P0-4); **integration blocker** | The P0-4 fold drops "Të dhëna të paplota" for an incomplete reading (`citations.ts:116-132` vs `:84-85`), and the item labels change | Probe; the note is built only in the block path (`citations.ts:85`) |
| 3 | Low | New (layout) | With a grid root or a horizontal stack root, the currency section becomes a cell or a column | Probe |
| 4 | Low | Test gap; **activation blocker** | Missing tests: an evidence-budget skip through the service; an order left incomplete by more than 10 changes; the fold declining at protocol limits | — |
| 5 | Nit | Doc | Website product names are not cut. A name over 300 characters drops the whole dataset. "Courier status label" should read "courier event label" | `reader-datasets.ts:42,57`, `protocol.ts:94` |
| 6 | Nit | New | `id="chat-provisional-label"` is fixed; use `useId()` | `waiting-bubble.tsx:27` |
| 7 | Nit | New, dev only | `?scenario=constructor` crashes the lab | `page.tsx:27` |
| 8 | Low | **Verified; integration blocker** | The synthetic script is copied into the production standalone image (the route itself is still 404) | `.next/standalone/.../e2e/progressive-data/h1-synthetic-stream.js` |

**Baseline defects (not new):** S2 dataset identity, S3 label repetition, S7 stale notices, and the P0-4 residual.

## 2. R1: recommended resolution

| Value | Control | Trusted mapping exists |
|---|---|---|
| Order number, total, dates, "Krijuar", change-by, follow-up labels | Platform | Yes |
| Currency | Platform | Checked by the protocol |
| Catalog product name | The business, in Agjenti (same class as Stage 1 top products) | — |
| Website product name | Arbitrary external text | No. Indistinguishable from a catalog name after the read |
| Website status label | Arbitrary external text (`STATUS_KEY` checks only the key's characters) | **No.** Keys are defined by each website |
| Courier event label and notes | Arbitrary external text | **No.** The only constant is `ELITE_POST_STATUS_PICK_UP = 14` |

**Why not option C or a sanitized timeline:**
- Option C cannot reuse existing infrastructure, because no canonical mappings exist.
- A sanitized timeline would differ from the final dataset, which breaks parity between the live unit and the stored
  reply.

**Minimal proposal:**
- Set `READ_DATA_SHAPES.order_detail = ["scalar"]`, so only `order<N>_total` is emitted.
- Items and timeline are never emitted early. The final authorized answer is unchanged.
- Follow-ups stay eligible (platform labels only).
- §15.8 is corrected to match.

**Later:**
- Catalog-only items could be emitted once `OrderItemSummary` records the name's source. That file is shared, so it
  needs coordination with Desktop.
- **Not checked:** whether Stage 1 analytics product rankings can include website product names.

**R2:**
- The order UUID is present only because records rows require `id: z.uuid()`, which entity links use.
- The table renderer does not use it.
- Removing it requires making `id` optional, which is a protocol change.
- It is accepted as a documented limitation.

## 3. Remaining P0-4 alternatives

**The current fold declines when:**
- a reading's values are not in the turn's datasets;
- the folded surface would be invalid;
- (after the fix for finding 2) a reading is incomplete.

In those cases the Sources are still lost.

| Option | Existing primitives | Everything kept | Stored text and copy | Historical replies and native clients | Protocol or limit change |
|---|---|---|---|---|---|
| A. One metrics block holding the currency values and the Sources | Yes | Yes | Changes (history and citation text owned by Desktop) | OK | No |
| B. Second search table moved into the surface | Partly | Yes | Changes | OK | No (the table must be rebuilt as a dataset) |
| C. `MAX_BLOCKS` = 5 | — | Yes | Unchanged | **Old clients drop the fifth block** | **Yes** |
| D. Drop the second table | — | **No** | — | — | No. Unacceptable |

**Recommendation:** A, implemented together with Desktop. The residual stays open until then.

## 4. Integration blockers and activation blockers

**Integration blockers:**
1. R1 guard (`order_detail` scalar only) and the §15.8 corrections (findings 1 and 5).
2. Finding 2: the fold declines when a reading is incomplete.
3. Finding 8: keep the synthetic script out of the production build.
4. Recommended in the same pass: findings 3, 6 and 7.
5. Rebase onto `fbe2fd7b` and run full revalidation.

**Activation blockers:**
- owner approval of the R1 contract;
- the finding 4 tests;
- VoiceOver on macOS and iOS;
- the real authenticated panel: reload, copy button, 375 px;
- real paid admin turns (not authorized);
- P0-3: a recovered answer is marked as such in presentation and telemetry, and the original planner failure is kept;
- separate activation approval.

## 5. Gates

| Gate | Status |
|---|---|
| Stage 1 G2 | Open |
| S2-G0 | Passed before the fixes; rerun required after them |
| S2-G1 | Synthetic only: **6 ms median and 15 ms p95 are synthetic in-browser render times, not transport timing**. VoiceOver open |
| S2-G2 | Not started |
| Stored production replies | Two rows read and checked against the branch code. **This was not a real browser reload or copy-button test** |
| R3 | Desktop owns the fix. E-FRESH does not fix dataset identity. The characterization tests stay |

## 6. GO / NO-GO

1. **Local integration:** NO-GO until the integration blockers are fixed. After that, GO with separate merge approval.
2. **Deployment with Stage 2a off:** NO-GO today (findings 8 and 2). GO after the fixes.
3. **Admin activation:** NO-GO.

## 7. Resolution (closing session, 2026-12-17)

| Finding | Resolution | Commit |
|---|---|---|
| R1 and review #1, #5 | `order_detail` sends only the total. Items and timeline are never sent before the answer. §15.8 rewritten | `492f2c99` |
| #2, #3 | The fold declines on an incomplete reading, and a grid or horizontal-stack root is wrapped | `5256a542` |
| #6, #7, #8 | `useId`; lab lookup by own key; `e2e/` excluded from the lab trace (verified: 0 files in `.next/standalone`) | `6c09426b` |
| #4 (test gaps) | **Open**, activation blocker | — |
| P0-4 residual | **Open**; alternatives in `assistant-five-block-reply-omission.md` | — |

The final handoff for Desktop is `progressive-stage2a-desktop-handoff.md`.
