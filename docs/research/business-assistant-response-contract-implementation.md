# Business Assistant: response-contract reliability, implementation (option D, bound 3,998)

Follows `business-assistant-response-contract.md`, whose investigation is not repeated here. Branch
`fix/assistant-response-contract`, from `main`, with the research commits carried over. Local only: nothing was
pushed, merged or deployed, no production write was made, no model was called, and no migration was added.

## 0. The production incident: what is and is not known

- **Request:** `a3988c0a`, failed after 71.3 s with `assistant_refusal`.
- **Inferred, from the code and the stored events:** 4 planner calls, the last 3 refused by the reply check (`readProposal`).
- **Still unknown:** which limit the last refusal broke. It was one of: `message` > 2,000, `id` not a UUID, or more than
  12 `changes`.
- **This report does not claim that the 2,000-character limit caused this incident.** Production runs on Coolify
  (standalone Docker image), not Vercel; the `[assistant.planning]` lines are in the Coolify container log (stdout of the standalone Docker image; Coolify Logs or `docker logs`).
- **Existing evidence cannot settle it.** On the code that ran, a thrown planning recorded no `assistant.planning`
  event, its log line has no failure field, and the repair diagnostic was never logged. **The rejected field of
  `a3988c0a` stays unknown.** Nothing was replayed.
- **After this change,** the same failure records its cause in `capability_events` (§5).

## 1. Exact changes

| File | Change |
|---|---|
| `blocks.ts` | Names the existing numbers: `REPLY_TEXT_MAX` 12,000, `APPENDIX_MAX` 8,002 (8,000 plus `"\n\n"`), `REPLY_SUMMARY_MAX = REPLY_TEXT_MAX − APPENDIX_MAX` = 3,998. Behaviour unchanged. |
| `model.ts` | `PROPOSAL_LIMITS = { message: REPLY_SUMMARY_MAX, changes: 12, choices: 4, choice: 160 }`, the single definition. Lengths and counts move from `refine` to `.max()`, so `modelJsonSchema` emits them. UUID and non-blank choice stay `refine`. Every stage refusal carries `ContractIssue[]`: code, field, actual, limit. The owner-facing texts, stage order and accepted set are unchanged, except for the new message bound. |
| `assistant-error.ts` | `ContractIssue` type; optional `contract` on `AssistantError`. `failure` is still `assistant_refusal`. |
| `format-reply.ts` | `replySummary` and `shownSummary`: the answer text exactly as `formatOwnerReply` will store it (citations resolved, Markdown read as rich text). |
| `service.ts` | **Repair:** coded diagnostic and per-limit instruction (never suggesting presentation prose, §3). A search refused for its arguments keeps the search repair unchanged (§5). **Check:** shown length after citations (§3). **Failure codes:** `planning.failure` set where planning gives up. **Telemetry:** `trackPlanning` records `gave_up` on a throw. Counters: `modelStarted`, plus the repair counts in the log line. |
| `response-contract.test.ts` | The 4 `todo`s become tests; the pinned tests are updated by design; 18 tests in all. |
| `proposal-contract.test.ts.snap` | The model schema gains `maxLength: 3998` (message), `maxItems: 12` (changes), `maxItems: 4` and items `maxLength: 160` (choices), and nothing else. One fixture (a 2,001-character message) changes from refused to kept. |

**Unchanged:**
- the prompt text: no global instruction was added;
- `modelJsonSchema` and the rest of the shared AI infrastructure;
- presentation protocol, readers, citations, capability registry, confirmation policy;
- billing, migrations and UI;
- `max_output_tokens` (9,000);
- the repair budget: 2 proposal repairs and 5 attempts, with no new call or loop.

## 2. Authoritative limits

| Limit | Value | Model sees | Server checks | Defined in |
|---|---|---|---|---|
| `message` length | **3,998** (was 2,000) | `maxLength` | `.max()` in `coreStage` | `PROPOSAL_LIMITS.message` = `REPLY_SUMMARY_MAX` |
| `message` as shown (quote markers expanded, Markdown read) | 3,998 | no: not expressible in the schema | `shownWithinLimit` in `askModel` (clarify only) | the same constant |
| `changes` count | 12 | `maxItems` | `.max()` | `PROPOSAL_LIMITS.changes` |
| `choices` count / each choice | 4 / 160, not blank | `maxItems` / `maxLength` | `.max()`, plus a `refine` for blank | `PROPOSAL_LIMITS` |
| `id` | UUID or null | `["string","null"]` | `refine(uuid)` | `model.ts` |
| change field / value | the action's fields / 8,000 (24,000 for plans and drafts) | no (per action) | `changesStage`, now coded `field_not_allowed` and `value_too_long` | `model.ts` |
| presentation prose | 2,000 per block, 48 components, 64 KiB | composition contract | `readSurface` | `protocol.ts LIMITS` (unchanged) |
| stored reply | 12,000 | — | DB `char_length(content) ≤ 12000`; `blockReply` | `REPLY_TEXT_MAX` |

## 3. Lifecycle verification for 3,998 (no silent truncation)

| Stage | Bound | 3,998-character answer | How verified |
|---|---|---|---|
| Validation | `.max(3998)` | accepted at 3,998, refused at 3,999 | test |
| Citations | Cite markers never lengthen the text (` [cN]` becomes ` [n]`, n ≤ 8). A quote marker becomes up to ~203 characters of customer words. | Before this change, a 2,000-character message with quotes could be shown much longer and then cut by `blockReply`. Now the shown length is bounded too, and an overlong one is refused and repaired. | code read + test |
| Rich text / Markdown | `parse-reply` ≤ 12,000; plain caption ≤ source | stored with its `rich_text` block, whole | test |
| `blockReply` beside the largest appendix (8,002) | summary ≤ 12,000 − appendix | 3,998 kept whole, stored message = exactly 12,000; one character more is cut | test (the exact boundary) |
| Persistence | DB ≤ 12,000 (code points; JS counts UTF-16, so stricter); `persistence.ts` slices at 12,000 | never reached: the content is ≤ 12,000 by construction | code read + test |
| UI | `blockCaption(content, blocks)` strips the exact appendix | gives back the 3,998 summary exactly | test |
| Recovery / history | `modelHistory`, `history.ts`, `request.ts` all ≤ 12,000 | whole | test (`modelHistory`) + code read |
| Recovered plan context | `modelPlanContext` ≤ 64 KB | the message adds at most ~6 KB more than before. An overflow is a visible refusal (`service.ts` re-throws it as `AssistantError`), never a cut. | code read |
| Confirmation cards | The ticket does not carry the message; the preview is server-built | prepared, token and preview returned, nothing executed, message whole | test (`product.archive`) |
| Multilingual | `ë`, `ç` | 3,998 `ë` accepted; ~36 KB of `ç` table stays under 64 KiB | tests |

**Result:** 3,998 is safe for every path where the model's `message` is the text shown. It is the exact boundary: at
3,999, `blockReply` would cut the summary beside a maximal appendix.

**A boundary this change does not govern (pre-existing, reported rather than worked around):**
- **When.** A composed surface with narrative prose is shown.
- **What is stored.** The stored text is then the prose joined, not `message`. Prose is bounded by `LIMITS.prose`
  (2,000 per block, up to 48 components), not by `PROPOSAL_LIMITS.message`.
- **When it is cut.** If the joined prose is longer than 3,998 and the appendix is at its largest, `blockReply` cuts
  the stored text at 12,000 − appendix.
- **Who sees the cut.** The panel shows the surface block, whole. The cut text is what history, copying and clients
  without blocks get.
- **Not caused by the bound.** Raising the bound neither creates nor widens this path.
- **Separately, by design:** the appendix itself is a text rendering capped at 8,000 characters with "…"; the blocks
  hold the full data.

## 4. Provider-schema compatibility

- **Provider:** OpenAI Responses API, `text.format: { type: "json_schema", strict: true }`.
- **Accepted in this exact request (verified from the code):**
  - Every planner call already sends `maxLength` and `maxItems` in strict mode: the automation-intent contract
    (`z.string().max(500)`, `z.array(...).max(16)`) is in every proposal schema.
  - Strict mode refuses a schema with unsupported keywords, and production planner calls succeed.
- **Documented support:**
  - OpenAI's Structured Outputs guide lists `minLength`, `maxLength`, `pattern` and `format` for strings, and
    `minItems`/`maxItems` for arrays.
  - It does not list them for fine-tuned models. The assistant model (`modelFor("assistant")`) is not a fine-tune.
  - Caveat: this was read through a summarising fetch, not verbatim.
- **Not verified:**
  - that decoding *enforces* `maxLength` (for example, by cutting or steering generation);
  - how the provider counts characters against our UTF-16 count.
- **So the server check stays authoritative,** and a refusal is repaired with the exact numbers.
- **UUID:** `format: "uuid"` beside `null` was not proven in this request, so it is not emitted. The UUID rule is
  told only in the repair instruction (the smallest place), not in the prompt.
- **Quote expansion** cannot be expressed in a schema. It is checked on the server and told in the repair.

## 5. Repair and observability, before and after

**Repair diagnostic:**
- Before: `invalid_proposal: Përgjigjja e asistentit nuk është e vlefshme.`, the same text for every broken limit.
- After, for example:
  - `invalid_proposal: message_too_long (message: 4500 > 3998)`
  - `id_not_uuid (id)`
  - `too_many_changes (changes: 13 > 12)`
  - `choice_too_long (choices.1: 161 > 160)`
  - `value_too_long (changes.1.value: 8001 > 8000)`
  - `shown_message_too_long (message: 4103 > 3998)`
- Each code comes with a fixed instruction, for example: keep every requested point and its evidence; cut wording, not
  substance. It never suggests moving detail into presentation prose, whose stored text is not bounded (§3, review
  P1-1).
- **Searches keep their own repair (review P2-1).** A search refused for its arguments gets `searchDiagnostic` exactly
  as before: `invalid_search` or `unsupported_search: …`, the search instruction, the search owner texts ("Kërkimi nuk
  u formulua saktë…", "Këtë nuk mund ta llogaris…") and the failure reason `invalid_search`/`unsupported_search`. Only a
  broken limit of the proposal itself (message, id, count of changes, choices) gets the coded contract repair, also on
  a search. Tests pin both; the search tests pass unchanged against `main`.

**What goes back to the model:**
- No request, customer or reply text is in the diagnostic or the instruction.
- The existing `rejected` field (the model's own previous output) still goes back as before; it is never logged.

**Behaviour:**
- Before: three blind retries, ending in a generic error.
- After: within the same budget, the second call knows the exact limit.
- The final owner text is unchanged.

**Failure observability:**

| | Before | After |
|---|---|---|
| `capability_events` `assistant.planning` on a throw | none | `gave_up` with a reason and a `ref`. Reasons: `invalid_proposal:message_too_long:message:4500:3998`, `invalid_search`, `unsupported_search`, `repeated_search`, `search_limit`, `unregistered_operation`, `invalid_workflow`, `model_incomplete`, `model_output_unreadable`, `model_call_failed`, `refused`, `error`. The `ref` is `reads:N:calls:C:repairs:R`. |
| `[assistant.planning]` log | `modelCalls`, tokens | adds `failure`, `issues` (codes and numbers), `modelStarted`, `repairs` |
| `[assistant.timing]` | started / completed / usageUnknown / repairs | unchanged, and verified by test for an exhausted repair and a thrown call |
| `assistant.turn` | `read_failed` / `assistant_refusal` | unchanged |

**Rules:**
- Reasons pass `safeCode`: `^[A-Za-z0-9_.:-]{1,80}$`.
- Usage is counted once per returned response, as before. Billing is untouched: one message per stored reply, and an
  interrupted reply is not billed (`request-billing.test.ts` passes).

**Metric boundary for Shëndeti (review P2-2).** Before this change, `assistant.planning` `gave_up` meant only "five
attempts produced no step"; a throw recorded nothing (production since 10:48 UTC on 2026-12-16: 33 `answered`, 0
`gave_up`). After deploy, every thrown planning records `gave_up` with a reason, including ordinary refusals
(`refused`). The `gave_up` share will rise without any change in quality.
- **Mark the deploy time as the boundary** of the `assistant.planning` series, and compare `gave_up` only within one
  segment, by reason.
- Not a double count: `assistant.turn` still records the same turn under its own capability, once.

## 6. Regression results

**After the review corrections** (P1-1, P2-1), on the final candidate tree:

| Check | Result |
|---|---|
| Contract, planner, billing, route, tracking: `response-contract`, `proposal-contract`, `proposal-repair`, `model`, `plan-request.characterization`, `request-billing`, `billing/assistant-reply`, `app/api/business-assistant/**`, `tracking/**` | 23 files, **257 passed** |
| Search, readers, recovery, persistence: `search-repair`, `readers.*`, `entity-readers`, `reader-availability`, `persistence-*` | 9 files, **97 passed** |
| Full `vitest run` | **604 files passed, 19 skipped; 4,795 passed, 165 skipped** |
| `tsc --noEmit` | clean |
| `eslint` | 0 errors; the same 17 warnings, none in changed files |
| `next build` | passes |
| Search tests against `main` | the 3 search-semantics tests pass unchanged on `main`; the precise-contract test fails there by design |

`response-contract` now has 23 tests. The first implementation's 18 cover:
- 2,000, 2,001, 3,998 and 3,999 characters;
- the UUID, changes, choices and field-value codes;
- schema and validator agreement at each stated limit;
- the precise repair;
- repair succeeding within budget;
- the exhausted budget, with telemetry and timing;
- a thrown model call;
- the seven-day plan;
- citation/quote length;
- 3,998 beside a maximal appendix, through UI recovery and history;
- a Markdown table;
- a long answer with a change going through prepare and confirmation;
- codes-only issues.

Five tests were added for the review: invalid search arguments with the search guidance, an exhausted search
budget with its owner text and `invalid_search`, a reader search keeping `unsupported_search` and its owner text, the
precise contract repair on a search, and a repair instruction that never mentions presentation prose.

**Full suite, first implementation (`1e42ce22`):**

| Check | Result |
|---|---|
| `vitest run` | **604 files passed, 19 skipped; 4,790 tests passed, 165 skipped** |
| `tsc --noEmit` | clean |
| `eslint` | 0 errors; 17 warnings, none in changed files |
| `next build` | succeeds |
| `depcruise` | 1 violation, in `src/lib/business-intelligence/transcription.ts`, a file this branch does not touch. The independent review traced it to the worktree's symlinked `node_modules`; the main checkout has none |

## 7. Remaining limitations

- **The incident's cause is unknown** and cannot be recovered from existing evidence (§0).
- **P1 follow-up, Analytical and Generative UI Completeness: composed-surface narrative truncation** (review P1-2).
  Pre-existing on `main`, not caused by this change, not a merge blocker. The stored text of a narrative surface is the
  joined prose, bounded only per component. Because the appendix (`surfaceText`) repeats the prose, the cut starts when
  `P + min(8002, P + data + 2) > 12000`: from about 3,998 characters beside a large data appendix, and about 6,000 with
  almost no data. The screen shows the surface whole; the stored caption, copy and model history get cut prose with no
  marker. Fix separately: bound the joined prose by `REPLY_SUMMARY_MAX` with a contract issue and repair, or keep
  prose already in the summary out of the appendix.
- **Provider enforcement of `maxLength` is unverified.** The server check remains.
- **Astral characters (emoji):** counted as 2 by the server and possibly as 1 by the provider. A message at the stated
  limit can then be refused and repaired. Conservative; never a cut.
- **Measurement:** model quality, first-attempt success, latency, tokens and cost are **unmeasured**. A 3,998-character
  Albanian answer is roughly 1.3–2k output tokens, within `max_output_tokens` 9,000, but reasoning tokens share that
  budget.

## 8. Expected user-visible improvements (structural, not measured)

- An analytical answer of up to 3,998 characters, such as a seven-day plan with evidence, is accepted instead of
  refused.
- An over-long answer is corrected on the next attempt with the exact limit. Before, three blind attempts ended in
  "Përgjigjja e asistentit nuk është e vlefshme."
- An answer with customer quotes can no longer be cut silently in storage.
- The next failure of this kind names its field and numbers in Shëndeti / `capability_events`.

## 9. Merge readiness and coordination

**Merge readiness:** ready for review. The branch contains the research commits plus one implementation commit, on
the latest `main`. Not pushed or merged.

**Progressive Streaming M0** (`feat/assistant-streaming-m0`, same `main` base):
- **No file overlap:** M0 only adds `stream-*` files, baselines and docs.
- **Its protocol's only size cap** is an 8 MiB event limit, which does not interact with this change.
- **The hot spot for its later stages** is `service.ts` (`askModel`, `repairProposal`, `planRequest`/`trackPlanning`)
  and the timing summary. Rebase M0 after this lands; expect no textual conflicts today.

**Before deploying:**
- read the `[assistant.planning]` lines in the Coolify container log after the first days;
- compare first-attempt success and `gave_up` reasons only within the post-deploy segment (§5, metric boundary).

## 10. Recommended next step

1. **Stored narrative text (P1 follow-up, §7).** Make the stored text of a narrative surface subject to the same invariant. For example,
   bound the joined prose by `REPLY_SUMMARY_MAX` in `composedSurface`, or have the appendix exclude prose already in
   the summary. Then a composed answer, the one most likely to be long, cannot be cut in history or copy. This is a
   presentation-protocol decision.
2. **Generative UI semantics.** For analytical completeness, prefer composed answers when datasets are offered: steps
   and checklists for plans, prose per section. Measure first-attempt success and the `gave_up` reasons before raising
   any further bound.
