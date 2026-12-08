# Phase 5 — Outcome Evaluation

Status (2026-12-08): migration `20261214120000_action_outcomes.sql` applied in production (owner approved); code pushed to main. The corrective `20261214130000_proactive_privileges.sql` (below) was applied the same day (owner approved; grants verified). The daily job `action-outcomes` is not scheduled in Coolify. No paid model call was made; Phase 5 makes none.

Phase 5 measures what happened after an executed proactive action (Phase 4). The roadmap defines it as "outcome checks per kind: did resolution follow, did the metric move" (`proactive-intelligence-readiness.md`, `proactive-intelligence-resumption.md` §1). It answers from stored facts, by code. The answers are kept apart, each states how much was observed, and every change is recorded as history.

## 1. Four questions, answered apart
| Question | Source of truth | Values |
|---|---|---|
| **Execution:** did it run? | The coordinator's `business_operation_receipts` row for the action's request id: state `completed` and the same operation | `confirmed`, `uncertain` (receipt not completed, or a different operation), `missing` |
| **Effect:** does what it set still stand? | The record the operation wrote: `knowledge_entries`, `products`, `booking_services` (`updated_at` after the execution, within a 60-second clock tolerance; a product archived or deleted counts as removed). For `conversation.pause`, the conversation's `status` (every message moves its `updated_at`) | `persisted`, `changed`, `removed`, `unknown` (no target id), `not_checked` |
| **Situation:** did the source's own measure change? | Finding: later discovery runs (`business_attention_finding_runs`) that covered the window (`findings`/`none`); whether the finding's `last_run_id` is one of them. Reading: the monitor's `business_attention_episodes` for the reading's `source_id` (resolved from evidence, never from a click) | `resolved`, `persisting`, `not_observed`, `not_observable`, `not_checked` |
| **Verdict** with `sufficient` | The three above plus the observation window | `improved`, `no_change`, `pending`, `inconclusive`, `execution_uncertain`, `not_measurable` |

**Rules.** All of them are deterministic, in `evaluateOutcome` (`src/lib/business-assistant/action-outcomes.ts`), which is pure.
- **Unconfirmed execution:** if the receipt does not confirm the execution, nothing further is measured, and the verdict is `execution_uncertain`. A completed receipt is trusted over the action's own `uncertain` state, and that is noted (`receipt_completed_after_uncertain`).
- **`improved`:** the situation resolved after the action. It always carries `correlation_only`, and the owner reads it as "after, not necessarily because of".
- **Resolved before the action:** that resolution is `inconclusive` (`resolved_before_action`), not credited to the action.
- **Readings:** a reading still open after the action is `no_change` only after 3 days (`MIN_DAYS_UNCHANGED`); before that it is `pending`.
- **Findings:** one later covered run is enough either way. A run that read too few conversations (`unobserved`) or failed does not count; it is shown as a run without coverage.
- **Observation window:** 28 days (`OBSERVATION_DAYS`). After that, what could not be measured closes as `inconclusive` (`observation_window_closed`), and the action is no longer evaluated. Its history stays.
- **Not measurable:** a finding that no longer exists, a reading with no episode, or one whose monitoring stopped.

**Coverage** is stored as counts, never as percentages: days observed, covered and uncovered runs, episodes, and open episodes.

## 2. Structured outcome history
`business_action_outcomes` is append-only:
- **Contents:** evaluator version, execution, effect, situation, verdict, `sufficient`, coverage (jsonb), reasons (codes only, checked by a regex), signature and time.
- **Writer:** only `record_action_outcome`, a security-definer function callable by service_role alone. It locks the action, requires it to belong to the business and to be `executed` or `uncertain`, and inserts only when the signature differs from the action's latest entry.
- **Signature:** leaves out the number of days, so a passing day records nothing, while any changed fact does. The history is the sequence of changes, for example `pending → no_change → improved`.
- **Access:** service_role has select only; there is no update or delete grant. Owners and anon have no access, and RLS is on. Deleting an action or a business cascades to its history.

**Correction found in production (2026-12-08).** After applying the migration, the production grants showed ALL for service_role on both `business_action_outcomes` and `business_proposed_actions`. The platform's default privileges give every new table ALL, and the migrations granted without revoking them first. Owners and anon never had access, so business isolation was not affected. The server key, however, could rewrite or delete history and delete proposals.
- **Fix:** `20261214130000_proactive_privileges.sql` revokes all from service_role, then grants back only select on the history, and select, insert and update on the proposals.
- **Harnesses:** both SQL harnesses now apply the platform's default privileges first, and show the gap without the fix.
- **Schema check:** `scripts/db/schema-check.mjs` gained a `revoked` probe, so the fix is reported as pending until applied.

## 3. When it runs (no new engine)
- **On approval:** right after execution, `decideAction` records the first entry. The receipt is confirmed and the situation is usually not observed yet. An evaluation failure never fails the approval.
- **On read:** `loadActions` evaluates the business's actions as the owner reads them. A failed measurement leaves the list readable and unmeasured.
- **Daily:** the job `GET /api/cron/action-outcomes` (`runActionOutcomes`) covers businesses with `proactive_actions` on, for actions updated in the last 30 days. It is registered in `scheduled-jobs.ts`, `vercel.json` (`50 4 * * *`, after `attention-findings` at 04:30) and the route-access table. **It needs a Coolify task to run in production;** until then Shëndeti i Agjentit will list it as missed.
- **Before the migration:** the service still evaluates and shows the outcome, keeps no history, and records no event (`stored: false`).

Phase 4's provisional `outcomeOf` is replaced; there is one evaluator. `stageOf` now marks **Rezultat i verifikuar** when the outcome is measured with enough observation, whichever way it went (`improved` or `no_change`). An `uncertain` action stands at **Miratuar**.

## 4. Owner experience
`ActionOutcome` (`src/components/business-assistant/action-outcome.tsx`) sits under an executed or uncertain action in `ProposedAction`. It shows:
- the verdict sentence;
- the effect, worded for a pause as a conversation state;
- the observation in counts;
- the reasons as plain sentences;
- a collapsible **Historiku i matjes** with Albanian dates (`albanianDate`).

The state's own sentence is hidden when an outcome exists, so "not confirmed" is not said twice.

## 5. Observability
- **`system.action_outcome`:** exits improved, no_change, pending, inconclusive, execution_uncertain and not_measurable. It is recorded once per **new** history entry, with the operation key as ref.
- **`system.cron.action_outcomes`:** job runs, via `trackScheduledJob`.

## 6. Validation (deterministic, zero paid calls)
| Check | Result |
|---|---|
| `action-outcomes.test.ts`: every rule above, signature stable across days | 15/15 |
| `action-outcomes-service.test.ts`: in-memory DB (`src/test/memory-db.ts`, shared with Phase 4) applying the service's filters and orders, plus `record_action_outcome` with the migration's signature rule. Covers history only on change, newest first; isolation by business; created record found through the receipt; window close keeps history; pre-migration path; daily job only for enabled businesses | 6/6 |
| `proactive-actions-service.test.ts` (Phase 4 flow, now on the shared helper): approval records the first outcome | 16/16 |
| `benchmark/actions/outcomes.test.ts`, replay: reading → replayed pause proposal through the real Model Port → server checks → approval with receipt → pending (day 2) → no_change, verified (day 4) → improved after the episode resolves (day 6), history `improved, no_change, pending`; rejection measures nothing | 2/2 |
| `scripts/ai/test-action-outcomes-sql.py`, disposable Postgres on top of the Phase 4 migration: idempotent; Phase 4 table and flags untouched; dedupe by latest signature (and a return to an earlier outcome is a change); refusals for unknown, unexecuted and foreign actions, invalid verdicts, non-code reasons and malformed signatures; no owner or anon access; no service-role update, delete or direct insert; 12 concurrent writers never record the same outcome twice in a row; cascades | 22/22 |
| Synthetic browser check: a temporary page (removed) rendering the real `ProposedAction` with a patched fetch, desktop and 375 px. Four states: improved with history, pending without coverage, execution uncertain, unchanged with the effect changed. Three issues were found and fixed: a duplicated uncertain sentence with the stage stuck at Rekomandim, wrong wording for a pause, and English month names | checked |

## 7. Limitations
- **No real outcome measured yet:** no proactive action has been executed in production, and there are 0 proposals.
- **Correlation, not effect:** "improved" is correlation. There is no holdout for actions, so the effect of an action cannot be separated from what would have happened anyway. The 2B holdout arm is for readings, not actions.
- **Findings** depend on weekly discovery runs (none in production yet). A finding acted on in a quiet week stays `pending` until a covered run.
- **Readings** depend on the monitor's episodes: only the detector kinds that are on (`waiting_lead`, `unanswered_customer`, `stalled_order`), one episode per following user.
- **Business metrics** (orders, revenue, reply time) are not measured: only the situation the action came from.
- **The daily job** needs a Coolify task. Without it, outcomes are evaluated only when the owner reads them.

## 8. Phase 6 design: continuation when authoritative information is missing
Today a proposal that the business's records cannot ground ends as `insufficient_evidence`, with the model's `missing` text, and nothing is stored. In the live run, a returns question without a recorded policy ended this way 5/5. Phase 6 should turn that into a question to the owner, and resume the same action once it is answered. The design reuses what exists; it is **not** a new intelligence engine.

### What exists and fits
| Mechanism | What it already does | Role in the continuation |
|---|---|---|
| **Knowledge Requests** (`knowledge_requests`, `knowledge_request_conversations`, `record_knowledge_gap`, `enqueue_knowledge_resumes`, `answerKnowledgeQuestion`, operation `knowledge.answer_request`) | One open question per missing piece of knowledge. Conversations wait on it and resume when the owner answers. The model refers to an open request by id, or proposes a new question; the server checks the id is open | **The question queue.** An action waits on a request exactly as a conversation does |
| **Owner Learning** (answer scope `business` saves a knowledge entry through `saveConfiguration` with the write check; `customer` answers only the waiting chats; `dismiss`) | Turns the owner's answer into authoritative, versioned knowledge | **The grounding.** After a `business` answer, the next draft sees a new record with an id the server can check |
| **Elicitation** (onboarding continuation: `interpretAnswer` → `ContinuationAnswer`, structured, semantic) | Interprets an owner's free answer in chat into a structured value | **The chat path.** An answer given in the Assistant chat is interpreted the same way, never by phrase matching |
| **Memory** (`profileMemory` in `readBusinessContext`) | Business facts the Agent Core reads | Facts that belong to the profile land there through the existing write paths; the draft reads them through `readBusinessSources` |

### The continuation, step by step
1. **Contract:** `proactive-action-2` adds `ask: { requestId: string | null; question: string | null }` to `insufficient_evidence`. The model is shown the open requests (id and question) and either names one or writes a new question for the owner, as `record_knowledge_gap` already does for customer gaps. The server validates the id is open and the business's own. Deduplication is the model's reference plus the server's identity check, never a phrase match.
2. **Storage:** a new table `knowledge_request_continuations`:
   - columns: `request_id`, `business_id`, `kind`, `subject jsonb`, `status`, `requested_by`, `created_at` and `resumed_at`;
   - `kind`: `proposed_action`, extensible;
   - `subject`: `{sourceKind, sourceId}`;
   - `status`: `waiting`, `resumed`, `superseded` or `cancelled`;
   - unique on `(request_id, kind, subject)`.

   `knowledge_request_conversations` stays as it is. Its statuses are conversation-specific, and existing waiters must not change. Considered and rejected: nullable columns on `knowledge_request_conversations`, which would mix two lifecycles in one table.
3. **Owner side:** the proposal UI shows "The Assistant needs: <question>" with a link to the request. The owner answers where they already answer such questions: the Knowledge Requests page, `knowledge.answer_request` in the Assistant, or chat through elicitation.
4. **Resume:** answering a request with scope `business` marks its continuations `resumed` and re-runs `proposeAction` for each subject, as the owner who answered:
   - same budget scope, same checks, same coordinator preview;
   - the result is a **new proposal waiting for approval**, never an execution;
   - the open-proposal index keeps it idempotent.

   A `customer` or `dismiss` answer does not ground a business-wide action: the continuation becomes `superseded` or `cancelled`, with the reason shown.
5. **Tracking:** `assistant.proactive_actions` gains the exit `asked_owner`. A new `system.action_continuation` records `resumed`, `superseded` and `cancelled`.
6. **Outcome link:** the resumed proposal's basis includes `knowledge:<id>` of the answer, so Phase 5's history shows that an action rested on information the owner supplied.

### Why this shape
One owner-question queue (no second inbox). One drafting path, one validation and one coordinator. The model decides meaning (which request, what to ask), and the server decides identity, state and authorization. No new switch is needed beyond `proactive_actions`, because a continuation only exists where a proposal was asked for.

**Migration and rollback:** additive (one table, one function to resume, a contract version). Rolling back drops the table; requests and conversations are untouched.

## 9. Before relying on it
1. Apply `20261214120000_action_outcomes.sql` (additive).
2. Add the Coolify task: `GET /api/cron/action-outcomes`, daily at 04:50 UTC, with the cron secret like the other tasks.
3. After the first real executions in Zana and Filiz, read the history in Shëndeti i Agjentit (`system.action_outcome`). Compare a few verdicts with the conversations by hand before reporting outcome rates.
