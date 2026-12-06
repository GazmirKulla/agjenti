# Conversational intelligence implementation checkpoints

Base commit `a222b3d20b58ec0e16ddb294946c0f7a64d104b3`. Diagnostic reference [Conversational quality audit](conversational-quality-audit.md).

## Workstream 1 — Evaluation fidelity

The customer adapter supports the existing direct coordinator layer and an Inbox projection layer with a synthetic conversation, persisted history and photo selection. Diagnostic replay writes local raw, validated, composed and simulated prepared output. Failure stages survive exceptions. Per-request instruction hashes and generation settings supplement run metadata. The fact re-ask observation compares the presented field to the same instance's retained fact.

The quality set contains 24 new repository cases, 12 existing regression references and 12 held-out drafts stored locally in the ignored `.aib-heldout/` directory. The manifest records their hashes. Independent reviewers have not yet reviewed the drafts, so they remain provisional. Their content must be shared through the existing held-out workflow before another checkout can run them.

Verification before Workstream 2: two media replay cases passed and produced all four diagnostic stages for six turns. The existing regression replay retained 33 passes, 2 known closure failures and 20 unevaluated cases. Thirty focused unit tests passed. Evidence is in `/private/tmp/agjenti-cq-ws1*`. Post-pull diagnostics use the shared checkpoint payload projection and run the production send sequence with synthetic channel receipts. Only the isolated PostgreSQL probe exercises durable writes.

## Workstream 2 — Deterministic composition

Photo headings are no longer part of model-written text. The existing selector attaches eligible media after composition. The renderer recognizes a detached legacy duplicate slot and preserves the earlier product's position and the digest of the resulting text. Prompt-only process turns use one authoritative review and require a quote from the current message for a separate information answer.

Thirty-nine focused tests passed. Regression replay retained 33 passes, the two known closure failures, and 20 unevaluated cases. Evidence is in `/private/tmp/agjenti-cq-ws2*`. This establishes structure and composition locally. It leaves semantic paraphrase quality to live evaluation.

## Workstream 3 — Contextual response necessity

The observation records whole-message closure evidence. The coordinator offers the structured `no_reply` disposition only on a quiet turn with prior business reply context and readable knowledge-wait status. Open offers, actions, process waits, notices, escalation, attachments and knowledge waits disqualify it. The reply model must also choose that outcome explicitly. The server rejects conflicting answer, photo and knowledge fields. The silent turn retains the inbound event and closes the old request's evidence boundary.

The inbound queue commits the snapshot and its receipt in one transaction and ends with nothing for transport to send. The explicit capability outcome is `customer.reply/no_reply`. The panel commits its conventional result receipt and the inbound message without an outbound message. Chat Lab presents the completion as a status. The migration is pending rollout and must precede deployment of the new callers.

The two acknowledgement regressions pass with their original assertions and a new explicit outcome check. Eight deterministic controls cover a new question, ambiguity, pending approval, missing required data, an effect receipt, handoff, a stale observation, and Italian closure. The isolated PostgreSQL 17 probe applied the silent-turn migration alongside the real checkpoint and conversation identity functions in a disposable fixture schema. It checked the inbound and panel paths, idle-work guards, lease and role checks, exactly one transcript insert on panel replay, and two concurrent commits yielding one new receipt and one replay. The script and log are `/private/tmp/agjenti-cq-sql.sh` and `/private/tmp/agjenti-cq-sql.log`.

## Remote integration checkpoint

`main` was fast-forwarded from `a222b3d2` to `46d5d4e1`, including `caab5560`. Remote shared-ground prompt edits and the order-discount feature are the integration base. Resolved the two overlapping prompt/policy files using remote wording, then reapplied the narrow photo and silence changes. The pre-pull patch and stash preserve the local changes. The order-discount findings below are review results, pending a separate fix.

- **High: product scope is discarded.** `form-prefill.ts:146–147` validates a product-specific reading and returns only kind, value and evidence. `conversation-panel-controls.tsx:727–747` retains the prefill after product/quantity edits and computes the discount over all lines. `20261206100000_order_discount.sql:62–78` also computes from aggregate quantity/subtotal. One eligible unit plus two unrelated units results in three units of a discount intended for one. Bind product and conditions to the confirmed cart or require explicit manual reconfirmation when the cart changes.
- **Medium: quote authorship is not validated.** The model prompt requires a business offer, but `checkDiscount` checks the quote in the joined transcript, including customer messages. The isolated probe confirms it can accept a customer’s request as evidence if the model misclassifies it. It remains an editable owner prefill, so this is an offer provenance defect.
- **Medium: time conditions lack evidence.** `form-prefill.ts:158` selects message dates, then `:174` drops them. The model gets the current day and undated text at `:186–193`, so a conversation saying “today only” is indistinguishable when sent today or yesterday. Carry source timestamps and validate time-bound terms against the selected message and business time zone.
- **Medium: the shared-ground live checks can pass an irrelevant answer.** `shared-ground.live.test.ts:34–45` checks only the absence of three repeated strings in four follow-ups. A generic acknowledgement can pass. Require the correct delivery range or warranty fact as well as the absence of repetition.

Post-pull replay **43 pass, 0 fail, 20 unevaluated** (63 regression scenarios). Run `2026-12-06T09-34-20-212Z-regression-cd6f2923`, dataset hash `5f54d98869badd1685cdf047b451a1c3badcdd7ab9cef467c42efa8fea0442e8`. The Inbox media smoke replay passed both cases via the production text/photo sequence and synthetic channel receipts. Run `2026-12-06T09-34-24-592Z-experimental-cd20db7e`. Both used prompt hash `9fa99a3de32b92547efb32b08e2160704411b5fffb7901bf6dcae0dfc547ffd6`.

## Prepared live evaluation

Freeze the post-pull build and select these eight development cases before review: price after a cover, first introduction, comparative detail, staff continuity, currency limitation, seller role, order review, and the English acknowledgement with a new question. Retain the corpus version, scenario hashes, effective instruction hashes and model defaults. Use the existing AIB runner against synthetic businesses. Make fresh copies of the identical scenario worlds per arm. Keep an arm manifest with the one configuration change and the original scenario ID/hash so an adapted fixture is never compared as if its setup were identical.

| Experiment | Baseline and single change | What would justify proceeding |
|---|---|---|
| Product details | Current `helpful` versus `essentials` via the existing communication setting. Keep reply prompt, grounding, catalog, history, and channel constant. | Fewer repeated facts on follow-up with all required facts, restrictions and identity preserved on introduction and comparison. |
| Relevance | Current eligible source set versus a diagnostic input with unrelated entries removed, retaining authoritative facts, competing candidates and pinned entities. Keep prompt and settings fixed. | Equal grounding and recall with fewer irrelevant details. If the tighter context loses a required source or increases clarification, retain the baseline. |
| Prompt clarification | Post-pull prompt versus one added sentence in the isolated variant: “When a customer asks a follow-up about an item you already discussed, give the new answer first and include earlier information only when the customer requests it or needs it to distinguish choices or review a transaction.” | Better graded directness and novelty. Confirm unfamiliar items, requested recaps and required reviews still receive the necessary detail. |
| Naturalness | Blind comparison of baseline and the successful single-variable arm, using predeclared criteria for naturalness, directness, justified repetition and required facts. | Calibrated human/LLM agreement and an improvement with no new critical gate failures. |

Use three independent repeats per arm, record model calls (including retries and judging), tokens, per-turn latency, and rates with their eligible denominators. Keep the judge blinded, require quoted evidence and apply the existing human calibration threshold. Before execution, verify model prices, cap calls and spend including judge calls, and confirm the run budget. No paid run was executed. The held-out drafts require independent review and remain outside tuning.

## Final verification on the pulled base

- `yarn build` completed with a fresh generated Next.js output directory in 63.54 seconds. This ran 3,770 unit/integration tests successfully (73 skipped), AIB smoke host tests (12 passed, two skipped), dependency validation and the production build (108 static pages generated). The dependency checks found no new violations or mutual module pairs. The previous cached build failed in Webpack's hashing worker. The fresh build passed after the synthetic transport receipt's literal type was corrected.
- AIB regression on `46d5d4e1` with the local work applied produced 95 passing deterministic requirements, six unevaluated semantic requirements, and no deterministic failures. Twenty critical requirements passed and one was unevaluated among the emitted requirements. No paid model or judge was called.
- The two source-scope discount probes preserved the reproduction evidence outside the repository in `/private/tmp/agjenti-push-review.log`. They confirmed the missing product ID and that a quote can match a customer message. This is isolated evidence of permissive validation, not a measured rate of wrong model suggestions.
- At the time of verification, production verification and independent held-out review remained pending. All migration testing used an isolated local database.
