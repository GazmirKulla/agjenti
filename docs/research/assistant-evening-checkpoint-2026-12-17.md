# Business Assistant: evening checkpoint, 17 December 2026

This is the closing record of the morning session. It points to the research documents and does not repeat them.

## 1. Commits

| | Commit |
|---|---|
| `main` after consolidation (validated) | `53642de9` |
| Production before this push | `fbe2fd7b` (P0-1/P0-2/P0-6 merge `e18c1142`, owner fix `18bb7a85`, then the report commit `fbe2fd7b`, which also redeployed) |
| Production after this push | `53642de9` (Coolify webhook deployment, success, 2 min 42 s); this document is pushed after it with `[skip ci]` |
| Backup of `main` before consolidation | branch `backup/main-before-evening-consolidation-20261217` = `fbe2fd7b` |

Integration order, normal merges, nothing rewritten:
1. `e5b93d97`: merge of `research/progressive-tool-results` (CLI, final `e593f390`, rebased on `fbe2fd7b`).
2. `53642de9`: merge of `feat/p0-3-partial-recovery` (`9c6f8d76`). One conflict in `runSearch`, resolved by keeping
   both changes: P0-3's evidence-budget record, then the call with CLI's new `readDataCollected(…, read, …)` signature.

The merge commit also changes one Stage 2a test (§4).

Already in production before today's evening merge, so not merged again: P0-1, P0-2, P0-6 and the morning research
(`b7868833`, `e18c1142`). The `research/full-progressive-rendering` docs (`5b039844`) are already on `main` in newer
versions, so nothing from that branch was merged.

## 2. What was integrated

**Claude CLI** (`docs/research/progressive-stage2a-desktop-handoff.md` §1 lists every commit):
- **F2:** provisional data stays outside the `role="status"` live region (`waiting-bubble.tsx`). Active for streamed
  panels.
- **P0-4:** a five-block answer keeps its Sources. The currency values are folded into the surface; the fold is skipped
  for incomplete readings and wraps grid or horizontal roots. Active, and it affects only replies that would need five
  blocks.
- **Stage 2a:** `follow_up` and `order_detail` are behind `ASSISTANT_STREAM_DATA_READERS`, a fail-closed allowlist.
  Analytics is always on and unknown names are ignored. **Disabled**: the variable is unset.
- **R1:** an order read sends only the order total before the answer, never items or timeline (M0 contract §15.8).
- **Lab:** the `/lab/progressive` synthetic lab is a 404 in production, and `e2e/` is excluded from the server image.
- **Docs:** the research, spec, review and handoff documents, plus the S1/S2/S3/S7 characterization tests.

**Claude Desktop:**
- **P0-3:** when the planner gives up after reading, the reply is the readings already collected.
  - When it applies: repairs are exhausted, the model output is unreadable or incomplete, or attempts run out.
  - What the reply holds: fixed server text, then the Sources, each currency's value and the last search's tables.
  - When it never applies: after a proposal that could prepare, save or execute, or on a provider, infrastructure or
    restriction failure.
  - Design: `docs/research/business-assistant-intelligence-correctness-and-context-2026-12-17.md` §13.1 and §19.
- **Tests:** permanent tests in `src/lib/business-assistant/partial-recovery.test.ts` (R5 made permanent).

## 3. Implemented but disabled

- **Stage 2a: switched on for admins after this checkpoint, at the owner's explicit request** (17 Dec, after
  `31af6377`). `ASSISTANT_STREAM_DATA_READERS=analytics,follow_up,order_detail` was added in Coolify and the app was
  redeployed; it applies only where `ASSISTANT_STREAM_DATA` admits the request (admins). The blockers below were
  **not** closed first, so these are now gates for the admin pilot, not for activation:
  - three tests the review asked for (handoff §4);
  - VoiceOver on macOS and iOS;
  - a check of the real logged-in panel (reload, copy, 375 px);
  - paid admin turns (not authorized);
  - the owner's activation approval.
- **Discovery streaming:** discovery is not a kind the code can send, so naming it in the variable has no effect.
- **Morning switches, unchanged:**
  - Stage 1 is admins-only (`ASSISTANT_STREAM_DATA=admins`).
  - `ASSISTANT_STREAM` is unchanged.

## 4. P0-3 limitations (owner decisions, 17 Dec)

- **No scalar values.** A partial reply does not show a single-currency analytics value (for example an order count):
  only its Sources label. Deferred to the evening; when revisited, reuse the existing presentation (Stage 1
  section / `defaultComponent`), not a new path.
- **Billing.** A stored partial reply consumes one plan message, once per request, through the same `counted` path as
  any reply. A turn that throws is not counted, as before.
- **Marked partial.** It is never marked answered:
  - text: the fixed opening sentence;
  - planner log: `answered: false` with `recovered: partial_from_readings`;
  - Health: exit `partial_from_readings`, counted as a failure, with the original planner failure as the reason.
- **No Stage 1/2a section.** The supplementary section is never part of a partial reply, so dispositions stay those of
  a turn without an answer and the reply is identical with the switches on or off. Live provisional units are cleared
  at the end, as for any turn.
- **Changed tests.** Four existing tests that pinned "a non-answer stores nothing" now pin the partial reply instead:
  - three in `read-data.integration.test.ts` (Stage 1);
  - one in `read-data.stage2.integration.test.ts` (Stage 2a).

  They still assert: no surface or section, no dispositions, the same reply on and off, and live units collected as
  before. For an order read, the partial reply is the Sources block only (labels and links), so no order line or
  timeline appears in it.
- **Five blocks.** A partial reply never has a surface, so the P0-4 fold does not apply. A partial reply with more
  than four blocks would still lose its last one, the P0-4 residual below. That needs a last search with two or more
  tables, plus currency parts, plus Sources.

## 5. Remaining P0-4 defect

When the fold steps back (an incomplete reading, or protocol limits), a five-block reply still loses its Sources.
Recommended fix: one metrics block for currency values and Sources, with no protocol change and `MAX_BLOCKS` unchanged
(`assistant-five-block-reply-omission.md`; handoff §5).

## 6. Stage 1 privacy check (static reading only)

Question: can the analytics product rankings that are live for admins include website product names or other external
text?

Answer, from reading `assistant_analytics` in `supabase/migrations/20261220130000_product_interest_events.sql`:
- `items.units` and `items.value` rankings use `products.name`, the business's own catalog name, through the order
  line's `product_id`. A line without a linked product has no name and is grouped as unlinked.
- The website order-line text (`order_items.options.website_product`) is not used, and neither is customer text.
- Product-interest rankings use `coalesce(products.name, product_interest_events.product_name)`. The event's name is
  copied from `products.name` when it is recorded.
- So the labels are catalog names. For a business whose catalog is synced from its website (catalog source external),
  those names originally come from the website, but they are the business's own catalog shown to its own owner.

**Not verified:** this is the migration file, not the function deployed in production. Production definitions have
drifted before (memory: production privilege drift). Check `pg_get_functiondef` in production before relying on it.

## 7. S1, S2, S3, S7

| | Status | Owner |
|---|---|---|
| S1 evidence fitting (datasets from the whole output) | Open. P0-3 excludes budget-cut readings; Stage 2a E-FIT skips them | Desktop |
| S2 positional dataset keys | Open. E-FRESH does not fix identity; P0-3 shows no reader dataset | Desktop |
| S3 repeated analytics labels / no evidence badge | Open. Renderer and label change go together | CLI + Desktop |
| S7 notice cut at 160 characters | Open | Desktop |

Root causes and order: the intelligence report §18; `progressive-correctness-handoff.md`. The characterization tests
stay and are inverted only by the commit that fixes each one.

## 8. Remaining validation gates

- **Stage 1 G1/G2:** browser arrival vs render and a live disconnect are not measured
  (`progressive-verified-data-stage1-production-validation.md`).
- **Stage 2a activation gates:** §3.
- **P0-2:** no real failure case has been seen in Agent Health yet.
- **P0-3:** no real partial reply has been seen in production. Watch `assistant.planning` →
  `partial_from_readings` in Agent Health and `recovered` in `[assistant.planning]` log lines.
- **Unverified environment values:** Coolify masks variable values, so the exact values of `ASSISTANT_STREAM` and
  `ASSISTANT_STREAM_DATA` were not read today (§11).
- **E2E local stack:** blocked by Docker 29 and deferred by the owner (`e2e-local-stack-docker29.md`).

## 9. Planner telemetry: collection and analysis

1. Save the container log from Coolify → agjenti → Logs → "Show all logs" before any redeploy; a redeploy drops it.
2. Run `node benchmark/assistant-context/planner-calls-report.mjs <saved.log>`. It reads `[assistant.planning]`
   lines only (codes, fingerprints, token counts, never text).
3. Read the output by model, attempt, schema and instructions fingerprint, cache configuration, cold vs subsequent
   call, repairs and reader pattern. It is observational: P0-5 needs a before/after comparison on the same traffic mix
   (report §21). Partial replies appear as `recovered` with their `failure`.

Before today's deploy the log had only five turns (the G2 turns), too few for a conclusion.

## 10. Research in place (references)

- **Context optimization, P0-5 and the stable schema:** intelligence report §3, §13.3, §13.5, §21.
- **Batched reads:** report §13.4 and §22, design only, to be agreed with CLI before code.
- **Shared Intelligence Core:** the reuse matrix and boundaries are in report §12. No shared Model Port, streamed
  metering, cache policy, Customer Agent or provenance change without approval.
- **Contracts awaiting approval:** report §20 (coverage, owner-declared evidence classification, automation actor).
- **Streaming and Stage 2:** `progressive-tool-results-stage2-spec.md`, `progressive-streaming-m0-contract.md` §15,
  `progressive-stage2a-independent-review.md`.

## 11. Production deployment of this checkpoint

- **Final validation** on `53642de9`, before the push:
  - vitest: 636 files, 5,134 passed, 0 failed (165 skipped, 16 todo).
  - `tsc`: clean.
  - eslint: 0 errors (17 existing warnings).
  - Planner replays (`benchmark/assistant-context`): 23 passed.
  - Streaming runtime harness: 3/3.
  - The Stage 1/2a integration, P0-3 and P0-4 suites are included in the vitest run.
  - Production build passed, after setting aside a stale local webpack cache
    (`.next/cache-aside-20261217-evening`). The same cache crash happened this morning; it was not a code failure.
  - Standalone image: 0 `e2e` files, 0 synthetic progressive-data files, no `.env` files, 106 prompts.
- **Known baseline failures** (not from this work):
  - `aib:smoke` (`benchmark/run.aib.ts > AIB run`, since f4e20eba);
  - `deps:check` module-pairs: `lib/integrations <-> lib/products`, folder level.
- **Log before the push:** saved locally
  (`/private/tmp/claude-501/s/816123936589/scratchpad/prod-logs/pre-deploy-20261217T094548Z.log`). It had no
  Assistant turns since the morning deploy, only Instagram webhooks, so there is still no production planner
  telemetry to analyse.
- **Deployment:** Coolify deployed `53642de` from the webhook (success). The new container started with
  "Ready in 136ms" and no error lines.
- **Routes:**
  - `/` and `/login` return 200.
  - `/dashboard`, `/admin/health` and `/lab/progressive` redirect to login (307).
  - `/api/business-assistant` returns GET 405 and POST 403 without a session.
- **Environment:** no variable was changed.
  - `ASSISTANT_STREAM_DATA_READERS` is not among the application's variables, so it is unset and Stage 2a is off.
  - `ASSISTANT_STREAM` and `ASSISTANT_STREAM_DATA` are present, but Coolify masks their values, so their values are
    **unverified** today. The expected values are unchanged since 16/17 Dec: on, and admins.
  - Discovery cannot be streamed by the code.
- **Migrations and data:** no migration was applied, and no business data was written. No paid model call was made.

## 12. Work not integrated

All completed work is integrated. No branch was held back as unsafe. Older feature worktrees under
`.claude/worktrees/` are already in `main` or were superseded earlier; none was changed today.

## 13. Recommended evening priorities

1. Watch production for the first `partial_from_readings` and P0-2 Health exits (no paid calls needed).
2. Scalar values in partial replies, reusing the Stage 1 section or `defaultComponent` (owner decision deferred).
3. P0-4 residual: one combined metrics block for currency values and Sources.
4. S1, then S3 (renderer and label together), S2, S7, in the order from the handoff §7.
5. Stage 2a activation gates (§3), then the owner's activation decision.
6. P0-5 only after enough production planner telemetry (§9); batched reads design with CLI.
