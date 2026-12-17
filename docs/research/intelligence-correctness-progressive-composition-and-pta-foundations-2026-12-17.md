# Intelligence correctness, progressive composition and PTA foundations (evening sprint, 17 December 2026)

**Author:** Claude CLI. **Branch:** `fix/evening-correctness-cli` (worktree `.claude/worktrees/evening-correctness`), base
`main` `42c716df`. **Not pushed, not merged, not deployed.** No flag, environment, migration or production data was
changed. No paid model call was made. Production was only read: one `SELECT` on `assistant_messages`, block structure
only, with no message text.

This report references, and does not repeat: `assistant-evening-checkpoint-2026-12-17.md` (the checkpoint),
`progressive-correctness-handoff.md` (S1–S7), `progressive-stage2a-desktop-handoff.md`,
`business-assistant-intelligence-correctness-and-context-2026-12-17.md` (the intelligence report, §18–§22), and
`assistant-five-block-reply-omission.md`.

**Labels used below:**
- **VERIFIED:** a test or query in this branch shows it.
- **INFERRED:** it follows from code that was read but not executed against that case.
- **PROPOSAL:** awaiting approval.

## 1. Starting state (verified)

- `main` = `origin/main` = `42c716df`. That is the checkpoint's `53642de9`, plus two mobile commits and two docs commits.
  Nothing from the evening research branches is unmerged except docs.
- **Stage 2a is on for admins** (`ASSISTANT_STREAM_DATA_READERS=analytics,follow_up,order_detail`, checkpoint §3, after
  `31af6377`). Its activation gates are open.
- **Coordination.** Desktop ("progressive trust foundations") is research-only this evening. It edits no source file and
  writes one doc of its own. S1, S2, S7, the S3 text form and §20 had no owner. This branch took S1, S3 renderer, S7,
  the P0-4 residual and A5. It left S2 and the §20 contracts as proposals, because they change planner input or
  contracts. Desktop was told the hunks: no change to `readDataCollected` or to the evidence-budget record.
- **Baseline gates on `42c716df`** match the checkpoint (§11), including the known baseline failures (`aib:smoke`,
  `deps:check`), which this branch does not touch.

## 2. Issues: reproduced, fixed, already resolved, open

| # | Issue | Status on `42c716df` | This branch |
|---|---|---|---|
| A1 / S1 | Datasets and offer labels built from evidence the fitting budget left out | Reproduced (unit **and real service path**) | **Fixed** `b0f82aea` |
| A2 / S3 | `Metric`/`Chart` show no evidence class; a discovery count reads as verified | Reproduced | **Renderer fixed** `d4a39fab`; text form and label repetition open |
| A2 | No `owner_declared` evidence class; knowledge reaches the planner raw | Confirmed (`EVIDENCE_CLASSES`, no class on `readRecords`) | Proposal stands (report §20.2); not implemented |
| A2 / S7 | Discovery note cut mid-word at 160; stale notice last | Reproduced | **Fixed** `acf36053` (only notes over 160 change) |
| A3 / S2 | Positional dataset keys; first holder wins | Reproduced (characterization stays) | **Proposal only** (§5) |
| A4 | P0-3 partial reply shows no single-currency scalar | Confirmed | **Proposal only** (§6) |
| A5 | Five-block reply loses Sources when the P0-4 fold declines | Reproduced | **Fixed** `bdad8a98` |
| A5 | P0-3 partial reply with 2 tables + values + Sources loses a block (checkpoint §4) | **Not reproduced.** It is exactly 4 blocks; a guard test was added | — |
| A5 (new) | **Follow-up link with `#fragment` drops the whole Sources block** | **Reproduced. Consistent with 4 stored production replies today** | **Fixed** `5c0e0b93` |
| A6 | Raw metric ids shown to the owner; plans not reading what actions rest on | **Already resolved on main** (P1.2 `d0964109`) | — |
| A6 | Multi-part completeness, automation actor (V5) | Open. The contracts are written (report §20.1, §20.3) and await approval | Not implemented (contract changes) |
| Stage 2a gaps | Budget skip through the service; order with >10 changes; fold decline at limits | Missing (handoff §4) | **Tests added** (§8) |

## 3. Root causes and corrections

### 3.1 S1: datasets only from fitted evidence (`b0f82aea`)

- **Root cause.** `runReader` passed the reader's whole `output` to `collectDatasets` once at least one fact fitted
  (`readers.ts`). The planner's offer could then name a dataset, with a label holding the omitted statement, for
  evidence the model never read.
- **Correction.** `fit` also returns the reader's own facts it kept (`kept`; never sent to the model). When it dropped
  any:
  - Builders read only `kept`, and the output is marked incomplete, so `provenance.partial = true`.
  - A reader that hands in its own datasets (analytics, calculation) offers none of them: it cannot say which fact
    each dataset rests on. Its fitted evidence still reaches the planner.
  - The analytics `readings` entry and the calculation descriptor follow the same rule, so currency parts and P0-3
    never draw on a cut reading.
- **Unchanged:**
  - The reason code `evidence_budget:<n>_facts_left_out`, so Stage 2a E-FIT still applies.
  - `cutReads`: P0-3 still excludes cut reads, now as defence in depth.
  - Budgets, and every turn without a cut.
- **Before/after (VERIFIED, real service path).** Order read, then a follow-up read cut by the budget:
  - Before: `follow_ups` was offered as complete, counting every follow-up, including those the model did not read.
  - After: it is offered `partial: true`, counting only the fitted follow-ups.
  - Planner inputs are identical with the switch off and on, no unit is sent (`skipped: { fit: 1 }`), and without the
    fix the test fails.

### 3.2 S3 renderer: evidence class on Metric and Chart (`d4a39fab`)

- `Metric` and `Chart` render `EVIDENCE_LABEL[provenance.evidence]` as `Status` does. A `verified` or unset class
  renders nothing.
- **Display only.** Model input, stored text and history are unchanged.
- **Open owner decision (handoff §8.1).** Analytics AI metrics still carry " (interpretim i AI)" in the label, so the
  badge repeats it. This ships option (a). Removing the suffix changes the offer and history, so it is a separate,
  path-diffed change.

### 3.3 S7: whole sentences, stale first, only when the note overflows (`acf36053`)

- A note that fits 160 characters is byte-identical to before. Three existing tests pin that order, and they still
  pass.
- An overflowing note is fitted in this order: stale, lower bound, contradicting quotes, then the window's customers.
  Only whole sentences are kept.
- `note` is not in `describeOffer`, so planner input is unchanged. The stored text changes only for overflowing notes.

### 3.4 P0-4 residual: one block for currency values and Sources (`bdad8a98`)

- **When it applies:** the fold steps back (an incomplete reading, a part outside the offer, an invalid surface) and
  the reply would exceed `MAX_BLOCKS`.
- **What it does:** the currency parts and the Sources become one metrics block:
  - title "Vlerat sipas monedhës · Burimet";
  - values first, then the numbered Sources, so `[n]` in the text still matches;
  - both notes are kept, including "Të dhëna të paplota".
- **When it does not apply:** when the two together exceed 8 items or the 400-character note. The blocks then stay as
  before, which leaves a smaller residual (§12).
- **No change to:** the protocol, `MAX_BLOCKS` or the client. Old clients parse the stored blocks unchanged (tested).
- The merged block travels as the parts block, so the supplementary section still counts those readings as shown.
  This is tested with Stage 1 on.

### 3.5 A5 (new): fragment links drop the Sources block (`5c0e0b93`)

- **Root cause.**
  - Follow-up items link to `/agents/learn?tab=shqyrtim#pyetjet` and `…#riorganizo` (`attention.ts:170,202`).
  - `dashboardHref` (`blocks.ts`) refuses `#`.
  - `parseBlocks` refuses the whole metrics block when one item's link is invalid, so the reply was stored without
    Sources and gave no signal.
- **Production (INFERRED cause, VERIFIED shape).** Of today's stored replies, 4 hold follow-up data and no Sources
  block: 09:56:36, 09:57:41, 09:59:33 and 12:06:35. 09:59:33 has the shape of the reported "three actions" turn: text
  plus a collapsed `read_data` section with `follow_ups`.
  - Every follow-up fact carries a citation, so these replies should have had at least "Burimet e lexuara".
  - The attention items are not stored, so the exact links cannot be confirmed per reply.
- **Correction.** `storableHref` in `blocks.ts` uses the same check:
  - the link itself when valid;
  - otherwise the same page without the fragment;
  - otherwise no link.

  Every item is kept. No protocol or client change.
- **Before/after (VERIFIED, real service path, switch off and Stage 2a):** before, no Sources block; after, both items,
  with the page link kept.

## 4. Context and payload impact

| Change | Planner input | Stored text / history | Blocks / bytes |
|---|---|---|---|
| S1 | Only on budget-cut turns: fewer or `partial` datasets (0 of 247 reads in 45 days had a cut) | Only what binds those datasets | Smaller or equal |
| S3 renderer | None | None | None (rendering only) |
| S7 | None | Only notes over 160 | Equal or smaller |
| P0-4 residual | None | Merged title. The Sources text is now kept instead of cut | 4 blocks instead of 5 that were cut to 4 |
| A5 | None | Sources text now stored on affected follow-up replies (later model history gains it) | +1 metrics block (≤ 8 items) |

No model call, database read, attempt, search or budget was added. Billing is unchanged: every path goes through the
same `finish` and the same `counted` path.

## 5. S2: dataset identity (PROPOSAL, not implemented)

The smallest safe correction stands as in the intelligence report §18:
- `finding_<8-hex of finding id>_support`;
- `follow_ups_<6-hex of args hash>`;
- orders already carry their number;
- analytics is already content-hashed.

It changes the offer ids on every discovery turn, so it needs:
- the planner-input path diff;
- a snapshot update;
- the Stage 2 E-FRESH revalidation.

Persisted replies are unaffected, because stored surfaces carry their own data keys. Batched reads (report §22)
depend on it.
Desktop's report (`research/intelligence-efficiency-pta-2026-12-17`, `88f4587d`) adds a second dependant:
- **Its E2 proposal** (a slot-id presentation schema) depends on S2.
- **Its production finding:** all 3 second-attempt planner calls cached 0 tokens after the response schema changed.
  The replay's attempt-0 schema fingerprint matches production. **Request:** approval to implement S2 with that path diff, coordinated with Desktop's batched-reads
design.

## 6. A4: scalar values in P0-3 partial replies (PROPOSAL, not implemented)

**Why not implemented:** the only reuse the owner allowed (`defaultComponent` / Stage 1 section) puts a surface into a
partial reply. That changes three pinned P0-3 contracts:
- "a partial reply never has a surface" (4 tests);
- presentation telemetry, since `composeReply` would record a model choice that was not made;
- the dispositions of a turn without an answer.

**Proposed design:**
- `recoverFromReadings` builds a data-only surface with `defaultComponent` for each eligible dataset:
  - analytics `scalar`;
  - not in `cutReads`;
  - its reading `complete`;
  - each currency part apart.
- It validates the surface with `readSurface` and passes it straight to `finish`, bypassing `composeReply`, with
  telemetry reason `recovered`.
- The P0-4 fold and merge then apply unchanged.
- It never shows anything excluded by S1, and the text stays the fixed partial sentence.
- No call and no read are added.

**Decision needed:** is a surface in a partial reply acceptable?

## 7. Workstream B: progressive-to-final reconciliation

### 7.1 Lifecycle (verified in code and in the stored 09:59:33 reply)

1. **Reader → fitted evidence → datasets.** After S1, datasets rest only on fitted facts.
2. **Unit.** E-FIT, E-STANDING and E-FRESH apply, then one unit per sendable dataset. It is shown in the waiting
   bubble, outside `role="status"`.
3. **Final answer.** The model binds datasets in its composition, or none.
4. **Dispositions (`withReadData`).**
   - `bound`: the dataset is in the answer's surface or the shown currency block.
   - `sectioned`: it goes into a collapsed "Të dhëna shtesë të lexuara" section after the answer.
   - `not_retained:*`: it is not kept, with a coded reason.
5. **End of request.** Provisional cards are cleared at every end. The stored reply alone is what history, reload and
   copy show.

**Why the visualization "disappeared."**
- In the "three actions" turn the model wrote recommendations as text and bound no dataset. `follow_ups` was therefore
  `sectioned`, into the collapsed section.
- This is the specified Stage 2a behaviour. **No data was lost by reconciliation:** the data is in the stored reply's
  section.
- **What was lost was the Sources block** (A5, §3.5), which is now fixed.
- The product problem is continuity: a card the owner just saw collapses into a closed section with a different
  heading, and nothing ties the two together.

### 7.2 Reconciliation design (PROPOSAL; nothing implemented)

Rules carried over:
- The model's binding decides what is in the answer.
- The server never promotes a component by text overlap or by an extra call.
- Data read stays distinct from conclusions reached.

| Option | What | Changes | Recommendation |
|---|---|---|---|
| R-a | Live session only: when a `sectioned` dataset was shown provisionally in this tab, the stored section opens expanded on arrival. The client compares provisional unit ids with the section's data keys. A reload shows it collapsed as stored | Client only. No protocol, persistence or model change | **Recommended first.** Small, reversible, and copy and history are unchanged |
| R-b | The terminal `done` event carries dispositions per unit (codes and ids). The provisional card is replaced in place by a one-line pointer: "Në përgjigje" (bound) or "Te të dhënat shtesë" (sectioned), then removed | Stream protocol field (M0 contract amendment) | After R-a, with approval |
| R-c | Section heading by disposition: "Të lexuara gjatë punës, nuk u përdorën në përgjigje", so read data is never mistaken for a conclusion | Stored text (history) | With R-a; wording is the owner's |
| R-d | Auto-promote provisional components into the answer | — | **Rejected.** It would present data as the model's conclusion |

**Gates:** mobile 375 px, VoiceOver announcement of the expanded section, copy, reload, disconnect (no section is
stored on an interrupted turn, as today).

## 8. Stage 2a validation status

| Item | Kind | Status |
|---|---|---|
| Evidence-budget skip through the service | Integration (real `planRequest`, scripted model) | **Added. Passes** |
| Order with >10 changes: total sent partial, nothing private | Integration | **Added. Passes** |
| Fold declines at limits → Sources kept | Integration (`five-block`) | **Added. Passes** |
| Repeated reads and identity collisions | Integration (existing S2/E-FRESH cases) | Pass. S2 itself open (§5) |
| Sources preservation (fragment links) | Integration, off and 2a | **Added. Passes** |
| Partial recovery: scalar values | — | Not implemented (§6) |
| Old decoder / unknown allowlist values | Existing tests | Pass. Allowlist unchanged: `analytics`, `follow_up` (distribution), `order_detail` (scalar) |
| Reload, copy, disconnect, 375 px, VoiceOver | **Real authenticated browser** | **Not done.** Synthetic lab only (handoff §2). **Not production evidence** |
| Privacy (no customer text in units) | Integration (`PRIVATE` list) | Pass |
| Production runtime | Read-only DB | Stored reply shapes only (§3.5, §7.1). No planner telemetry analysed (Desktop's) |

## 9. Test results (this branch, local)

- **vitest** (`src/`): 637 files / 5,171 passed, 0 failed (165 skipped, 16 todo). The base had 5,166 + the new tests;
  2 S-tests were inverted and 2 replaced.
- **Planner replays:** 23 passed.
- **`tsc`:** clean.
- **eslint:** 0 errors (17 existing warnings).
- **Streaming runtime:** 3/3.
- **Production build:** passed (exit 0).
- **Before/after:** each fix's new test was run against the unfixed file and failed. The one exception is the P0-3
  guard (§2), which is labelled as not being a reproduction.

None of this demonstrates better model quality. These are deterministic guarantees only.

## 10. PTA Foundation Assessment

| Change | Immediate problem | Reused | PTA capability supported | Traceability | Auth/exec coupling | Cost | Needed today | Class |
|---|---|---|---|---|---|---|---|---|
| S1 | Offer could cite unread evidence | `fit`, builders, `partial` | "Which evidence supports the observation" stays true | Better: a dataset implies fitted evidence | None | None | Yes (any context cut makes it live) | **Foundation** |
| S3 renderer | AI count looks verified | `EVIDENCE_LABEL`, `provenance.evidence` | "What is observed vs interpreted" visible | Better | None | None | Yes (discovery cards live) | **Foundation** |
| S7 | Stale notice cut | Protocol note | "Is it current" survives | Better | None | None | Yes | Enabler |
| P0-4 residual | Sources cut | Existing blocks | Owner can verify what an answer rests on | Better | None | None | Yes | **Foundation** |
| A5 | Sources dropped by one link | Block validator | Same | Better | None | None | Yes (production) | **Foundation** |

None of these touches authorization, execution, proposals, approvals or feedback.
- Partial replies still carry no token or preview (tested).
- A recommendation is never shown as executed: these paths change only evidence and presentation.
- No change conflicts with PTA.

## 11. Workstream D (lightweight review)

- **D1 traceability.** Identity, provenance, coverage (`partial`), freshness (S7) and evidence class (S3) now survive
  the chain from reader to fitted evidence, planner and presentation. Persistence keeps them in stored surfaces.
  - Gap: the S3 text form (`text.ts`): stored text drops the class for metric and chart.
  - Gap: owner-declared knowledge has no class (§20.2).
- **D2 proposal vs execution.** Not altered. Partial replies stay non-proposals.
- **D3 feedback.** Not touched.
- **D4 safe failure.** The Sources fix and the merge never hide a failure. P0-2 classification is unchanged. A merged
  block that cannot hold everything leaves the blocks as before rather than dropping silently. That is still a loss
  (§12), and it is stated here, not hidden.

## 12. Remaining blockers and uncertainties

1. **P0-4 smaller residual.** If currency items plus Sources exceed 8, or the notes exceed 400, a five-block reply
   still loses its Sources. Closing it needs `MAX_BLOCKS` = 5, a protocol limit change. **Approval requested** if the
   owner wants zero residual.
2. **A5 cause per production reply** is inferred. Confirm after deploy: follow-up answers should now store a Sources
   block.
3. **S2, A4 scalars, §20.1–§20.3 contracts, S3 text form and the analytics label suffix** are proposals awaiting
   approval.
4. **No real authenticated browser validation** (reload, copy, 375 px, VoiceOver, disconnect) was done.
5. **Heuristic check (AGENTS.md).** No phrase, regex or keyword logic was added. `storableHref` checks a URL format,
   which is allowed. Existing heuristics in the touched flow were not re-audited beyond these files.

## 13. GO / NO-GO

| Item | Recommendation |
|---|---|
| Merge `fix/evening-correctness-cli` (5 fixes + tests) | **GO**, after owner merge approval. It is independent of the flags |
| Deploy | **GO** with it. Every change is a no-op when its trigger is absent; A5 affects production today |
| Keep Stage 2a admin pilot on | GO (unchanged). Real browser gates still open |
| Widen Stage 2a beyond admins, or add discovery | **NO-GO** until S2 is fixed, browser gates close and the S3 text form is decided |
| S2 / A4 scalars / R-a reconciliation | Approve the designs (§5, §6, §7.2) before code |

## 14. Integration and rollback

- **Five commits on `42c716df`, each revertible on its own.**
  - `b0f82aea` S1: `readers.ts`, a comment in `service.ts`, tests.
  - `bdad8a98` P0-4 residual: `citations.ts`, `service.ts finish`, tests.
  - `d4a39fab` S3 renderer: `presentation-surface.tsx`, tests.
  - `acf36053` S7: `reader-datasets.ts`, tests.
  - `5c0e0b93` A5: `blocks.ts`, `citations.ts`, tests.
- **Overlap.** `service.ts finish` overlaps P0-3 and future batched reads (Desktop design). `readDataCollected` and the
  evidence-budget record are unchanged.
- **Rollback.** `git revert` per commit. There is no data, flag or migration to undo. Replies stored with the merged
  block or fragment-free links remain valid for every client.
- **Build:** `npm run build` passed on `5c0e0b93` (exit 0, no errors).
