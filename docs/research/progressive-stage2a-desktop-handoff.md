# Integration handoff for Claude Desktop: Stage 2a, F2, P0-4 (2026-12-17)

**Branch:** `research/progressive-tool-results`. The worktree is
`/Users/miqail/repos/agjenti/.claude/worktrees/progressive-tool-results`.

**Base:** `main` `fbe2fd7b`, rebased today. The final commit is in §1; the last commit is this document.

**Not pushed, not merged, not deployed. Stage 2a disabled:** `ASSISTANT_STREAM_DATA_READERS` is unset everywhere.
Stage 1 production configuration (`ASSISTANT_STREAM_DATA=admins`) is untouched.

**Backup tags:**
- `backup/progressive-tool-results-pre-rebase` (state before the first rebase);
- `backup/progressive-tool-results-pre-rebase-2` (state before today's rebase onto `fbe2fd7b`).

Desktop owns the merge into `main`. It needs the owner's separate merge approval.

## 1. Commits (oldest first; all on `fbe2fd7b`)

| Commit | What |
|---|---|
| `285b5292` | Research, H1/M2 harnesses, S1/S2/S3/S7 characterization tests |
| `3638beca` | F2: provisional data outside the `role="status"` live region (`waiting-bubble.tsx`) |
| `ca749760` | Stage 2a: `follow_up` and `order_detail` behind a fail-closed `ASSISTANT_STREAM_DATA_READERS` allowlist; E-FIT, E-STANDING, E-FRESH |
| `fb78db76` | P0-4: currency values folded into the surface so a five-block answer keeps its Sources |
| `7c5d8bfe` | Adversarial external-text and dataset-identity tests |
| `aab57d4f` | Stage 2a synthetic browser scenarios (dev-only lab) and in-tab timing |
| `4df11667` | Independent-review handoff |
| `492f2c99` | **R1:** `order_detail` sends only the order total. Items and timeline are never sent early. M0 §15.8 |
| `5256a542` | P0-4 review fixes: decline on incomplete readings; wrap grid or horizontal roots |
| `6c09426b` | Review #6–#8: `useId`; lab lookup; `outputFileTracingExcludes` keeps `e2e/` out of the image |
| `b7fbcb1d` | Lab timing record survives a dev remount (synthetic instrument only) |
| (this file) | Review report and this handoff |

Product files touched:
- `src/lib/business-assistant/read-data.ts`;
- `service.ts` (`readDataCollected`, `finish`);
- `citations.ts` (`currencyPartsInSurface`);
- `stream-policy.ts`;
- `src/app/api/business-assistant/route.ts`;
- `src/components/business-assistant/waiting-bubble.tsx` and `panel.tsx`;
- `globals.css`;
- `messages.ts`;
- `next.config.ts` (one tracing exclude);
- `tracking/capabilities.ts` (comment);
- `agent-report/capabilities.ts` (one line).

The lab (`src/app/lab/progressive/*`) is a 404 in production.

## 2. Validation (on `6c09426b`, rebased on `fbe2fd7b`)

- **vitest:** 635 files / 5,125 tests passed, 0 failed (165 skipped, 16 todo; same as base).
- **Typecheck and lint:** `tsc` clean. eslint 0 errors (17 existing warnings, untouched files).
- **`npm run build`** (placeholder env): passed. `/lab/progressive` prerenders as a 404, and **0** `e2e` files are in
  `.next/standalone`; prompts are still shipped.
- **`yarn e2e:streaming-runtime`:** 3/3 passed.
- **`b7fbcb1d`** (lab instrument only, after this run): `tsc`, eslint and lab tests passed.
- **Synthetic browser check** (`e2e/progressive-data/lab-check.mjs`, 375 and 1280 px, local `next dev` with placeholder
  Supabase):
  - **Passed in 2 of 3 consecutive runs.**
  - The failing run timed out waiting for the third provisional card on its first Stage 2a page, right after the dev
    server recompiled. Earlier runs of the same kind failed the timing-count assertion.
  - **Classified as a flaky synthetic harness in development mode** (dev compile and React StrictMode remounts in the
    lab page). The root cause is not proven.
  - It is **not evidence about production correctness.** Production rendering paths are covered by the deterministic
    tests above, and the real panel has not been tested in a browser.
  - In passing runs, all of these held:
    - every provisional card was cleared at every end (done, error, interrupted);
    - 0 surfaces inside a status region;
    - 0 requests leaving the tab or to `/api/`;
    - no overflow;
    - no order items or timeline before the answer;
    - the answer still shows the items.
- **Synthetic in-browser render time** (lab stream → painted card), not transport timing: median 4–7 ms, p95 11–13 ms.
- **Stored production replies:** 2 rows were read and checked against branch code (parse, section last, text unchanged).
  **This was not a browser reload or copy-button test.**

## 3. Remaining integration blockers

None known in the code. The merge needs:
1. the owner's separate merge approval;
2. a rebase if `main` has moved past `fbe2fd7b`;
3. after the merge: full vitest, `tsc`, eslint, build, `yarn e2e:streaming-runtime`, plus both workstreams' focused
   tests (`read-data*`, `five-block.integration`, `currency-parts-surface`, `route.stream`, `waiting-bubble`,
   `src/app/lab/progressive`, `progressive-*`).

Do not update the characterization tests to make them pass. Invert only the test of the defect a commit fixes.

**Deploying with Stage 2a disabled changes, for every user:**
- F2 (waiting-bubble structure, for streamed panels);
- P0-4 (only replies that would have needed five blocks).

## 4. Activation blockers (Stage 2a for admins; separate approval)

- Test gaps (review #4):
  - an evidence-budget skip through the service;
  - an order incomplete because it has more than 10 changes;
  - the fold declining at protocol limits.
- VoiceOver on macOS and iOS (checklist: review handoff §6). TalkBack is untested.
- Real authenticated panel: reload, copy button, 375 px, with stored replies.
- Real paid admin turns with order and follow-up reads (not authorized). Browser arrival vs render and a live disconnect
  are unmeasured (Stage 1 G2 open).
- P0-3 interaction (below).
- Owner activation approval. `ASSISTANT_STREAM_DATA_READERS` stays unset until then.

## 5. Known baseline issues (not introduced here; open)

| Issue | Owner | Note |
|---|---|---|
| S1 evidence fitting | Desktop | E-FIT pins `evidence_budget:`; its test fails first if the code is renamed |
| S2 dataset identity | Desktop | Positional keys collide. **E-FRESH does not fix identity**; it only sends ids a read added. Characterization tests stay |
| S3 analytics label repetition | CLI renderer + Desktop label, as one pair | No linguistic matching. The badge comes from `provenance.evidence` |
| S7 stale notices | Desktop | — |
| P0-4 residual | CLI + Desktop | Sources are still lost when the fold declines. Recommended: one metrics block for currency values and Sources (no protocol change). `MAX_BLOCKS` is unchanged |
| R2 order UUID | — | Required by the records schema, unused by the table. Accepted limitation; no protocol change |
| Not checked | — | Whether Stage 1 analytics product rankings can include website product names (external text) |

## 6. Overlap with Desktop's work

| Place | This branch | Desktop | Action |
|---|---|---|---|
| `service.ts finish` | P0-4 fold before `formatOwnerReply` | P0-3 recovery goes through `finish` | Rerun `five-block` and Stage 1/2a integration tests on P0-3 |
| `service.ts readDataCollected` / `runSearch` | Stage 2a hook | Batched reads (§22, design) | Per-item emission order when batching lands |
| `readers.ts fit`, `reader-datasets.ts` keys | Read only | S1, S2, S7 | Characterization tests invert in Desktop's commits |
| `presentation-surface.tsx` | None | None | S3 renderer change, coordinated |
| `agent-report/capabilities.ts` | One Stage 2a line after P0-6 | P0-6 lines | Textual only |
| `next.config.ts` | One `outputFileTracingExcludes` line | — | — |

`feat/p0-3-partial-recovery` currently equals `main` (no commits), so there is no code overlap yet.

**P0-3 requirements from this side:**
- A recovered answer marks itself on `planning`.
- `withSupplementaryData` must then not report it as `completed`: either a reason suffix such as `:recovered` or no
  section.
- The original planner failure is kept in telemetry (`recovered: partial_from_readings`).
- Provisional units are cleared at the terminal as usual.
- No second recovery or presentation path.

## 7. Recommended merge order

1. Desktop's integration already on `main` (`fbe2fd7b`).
2. **This branch**, after the owner's merge approval.
3. Desktop P0-3, rebased on it.
4. S1.
5. S3 renderer and label together.
6. S2.
7. S3 text and history semantics, then S7.

**Docs on this branch:**
- `progressive-stage2a-independent-review.md` (review and resolutions);
- `progressive-stage2a-review-handoff.md`;
- `progressive-streaming-m0-contract.md` §15 (§15.8 is the R1 rule);
- `progressive-tool-results-stage2-spec.md`;
- `assistant-five-block-reply-omission.md`;
- `progressive-correctness-handoff.md`.
