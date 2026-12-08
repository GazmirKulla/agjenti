# Phase 6: learning and adaptation

Status, 2026-12-08: migration `20261215120000_learning_adaptation.sql` applied in production with the owner's approval. Schema check: 10 applied, 0 pending. The flags hash is unchanged, both switches are off for all 27 businesses, grants are as intended and both pg_cron jobs are active. The code is pushed to main. This phase made no paid model calls.

Phase 6 continues Phases 4 and 5 (`proactive-4-actions.md`, `proactive-5-outcomes.md`; the continuation design is in Phase 5 §8). It adds no new engine. Every model call goes through the Model Port (`structured`) inside a budget scope. Operations come from the Capability Registry (operations marked `proactive`). Proposals are prepared by the existing operation coordinator. Owner questions use the existing Knowledge Requests. Memory is the existing knowledge entries, versions, live sources and knowledge review. Outcomes are the Phase 5 history. Tests use the AIB replay transport and the shared in-memory database.

## 1. Knowledge continuation

**Problem.** A recommendation whose action needs something only the owner knows used to end with "insufficient evidence".

**What happens now** (only when the `action_continuations` switch is on, together with `proactive_actions`):

1. **Asking.** `proposeAction` offers the owner's open questions to the draft (`q1`…) and uses contract `proactive-action-2`, which adds `ask`. The model may reuse an offered question by its ref or write one new question. The server checks the ref, the length, and that `ask` comes only with `insufficient_evidence` (`checkAction`). `ask_owner_for_action` then rechecks the switches and the source. It creates or reuses a Knowledge Request and stores one waiting continuation per recommendation. If the owner asks again while that question waits, the model is not called again.
2. **The answer.** The answer goes through the existing paths: Kreu, Mëso Agjentin, or the Assistant's `knowledge.answer_request`. A trigger on `knowledge_requests` updates the continuation in the same transaction as the answer:
   - an answer saved as business knowledge → `ready`;
   - an answer only for the customers who asked → `superseded`;
   - a dismissal → `cancelled`.
3. **Resuming.** `resumeContinuations` runs in the owner's own request: right after the answer (`after()` in `answerKnowledgeQuestion`), and when Aktiviteti lists a ready continuation (`op: "resume"`).
   - **Why not a background job:** preparing a preview needs the owner's authority. The coordinator reads the actor from the session, and a job has no session. Giving a background job the owner's authority was rejected.
   - **Claiming:** `claim_action_continuations` gives each claim a lease and an attempt number.
   - **Revalidation before drafting:** the switches; the owner's access (`ownerAccess`: membership and module); that the answer is still active knowledge; that the recommendation still exists and is still a recommendation; and that no proposal is open for it.
   - **Drafting:** contract 1, so no question is offered and the resume cannot loop. The new knowledge entry is placed first among the records and is added to the basis.
   - **Recording:** `finish_action_continuation` is fenced by the attempt number. It records `resumed` only after checking that the proposal is stored with this `continuation_id`. A lost finish is recovered: the next claim finds the continuation's own proposal. Model or budget failures retry with backoff (5, 10, 20… minutes, at most 6 h) and become `failed` after 5 attempts. Everything else is `concluded` with a code.

**Tracking:** `assistant.proactive_actions` point `asked_owner`; `system.action_continuation` (resumed, concluded, retrying, failed, stale, finish_failed).

## 2. Experience learning (deterministic)

`experience.ts` summarises the last 90 days of stored codes:

- proposals and the owner's decisions;
- latest measured outcomes (only `sufficient` ones count; receipts reach it through the outcome's `execution`);
- the owner's reading ratings and notice feedback;
- discovery findings;
- continuations.

Labels are arithmetic over these counts:

| Label | When |
|---|---|
| `uncertain` | fewer than 2 measured outcomes |
| `worked` | at least two-thirds improved |
| `did_not_help` | at least two-thirds no change |
| `failed` | half or more of attempts failed or uncertain |
| `mixed` | anything else |

Every fact has `causal: false` and cites the stored records it rests on. "Worked" means only that the situation changed after the action.

## 3. Memory consolidation

**Reviewed first:**
- knowledge entries with provenance (`source.kind`, `owner_edited_at`);
- versioned writes (`apply_agent_configuration_change`, `agent_configuration_versions`);
- live sources (`notFoundAt`);
- the semantic knowledge review (`knowledge-review` job, `knowledge_review_checks`);
- the write check (`checkKnowledgeWrites`, for conflicts and overlaps when saving);
- training memories;
- Knowledge Requests.

Nothing new was added beside them.

**Deterministic part** (`consolidation.ts`):
- **Exact duplicates** among active knowledge, lessons or open questions. "Exact" means the same after Unicode NFKC, case and spacing are normalised. This is character identity, not meaning.
- **Which copy is authoritative:** the owner's own words, then instructions, then imports, then newest.
- **Outdated imports:** entries whose source has `notFoundAt`.
- **Conflicts:** the review's stored conflicts are cited, not recomputed.

**Semantic part:** paraphrases and contradictions stay with the existing review and write check.

Improvements are not applied here. They become proposals through the reflection (§4) and the versioned operation path.

## 4. Reflection ("dreams")

**When it runs:** `learning-reflection`, weekly (`10 5 * * 1`), only for businesses with `learning_reflection` on.
- `claim_learning_runs` allows one run per business per week, with a lease and at most 3 attempts.
- A run is skipped with no model call if there is nothing to review, or if the computed input (`facts_hash`) is the same as the last finished run.
- Otherwise it makes one call (`reflection-1`, prompt `prompts/asistenti/reflektimi.md`) in the budget scope `learning.reflection`, capped at $0.03 per day.

**What the model writes:** at most 8 notes, each a fact, observation, hypothesis, lesson or proposed change. `checkReflection` enforces these rules:

| Note kind | Rule |
|---|---|
| any | every ref must be one the server gave |
| fact | cites only computed facts or memory findings |
| hypothesis | must state its uncertainty |
| lesson, proposed change | must rest on a measured fact or a memory finding, never on an `uncertain` one |
| proposed change | operation must be offered, fields must be the operation's own, ids must be known |

Notes are deduplicated by what they rest on (kind, evidence, change), not by wording. `finish_learning_run` stores them in one transaction and supersedes open notes the new run did not restate.

**Nothing is rewritten automatically:**
- Accepting a proposed change prepares it with the coordinator and the owner's access, as a Phase 4 proposal (`source_kind = 'learning'`, `learning_note_id`). It runs only when the owner approves that proposal. Its receipt and outcome are then measured like any other.
- Other notes can only be dismissed.
- Instructions, policies and prompts are never offered as operations.

**Tracking:** `system.learning_reflection` and `assistant.learning_notes`.

## 5. UI

- **Under each recommendation:** the question it waits on, with where to answer it, and afterwards what came of it (resumed, no action, answered only for the customers, dismissed, failed). The propose button is hidden while a question waits.
- **"Mësimet nga përvoja" on Aktiviteti** (hidden while the switch is off): open notes by kind; accepted changes with their proposal; what the history shows; and the memory check.

## 6. Storage and safety

- **Migration:** additive only. It adds two columns that default to off, three tables, seven functions, one trigger, two nullable columns on proposals, and widens the `source_kind` check.
- **Switches:** only `set_learning_feature` (platform admin) can change them, and it emits an event.
- **Privileges:** row-level security is on. Owners and anonymous users have no access. `service_role` can read the new tables but write them only through the functions; the platform's default privileges are revoked explicitly.
- **Isolation:** every function scopes to the business, and claims never cross businesses.
- **Rollback:** written in the migration header.

## 7. Validation (no paid model calls)

| Check | Result |
|---|---|
| Contract 2 checks (`proactive-actions.test.ts`) | 7 new |
| Experience (`experience.test.ts`) | 13 |
| Consolidation (`consolidation.test.ts`) | 8 |
| Reflection checks (`reflection.test.ts`) | 15 |
| Continuation service, in memory (`action-continuations-service.test.ts`): ask, no second draft, resume with the answer first, lost-finish recovery, retry then fail, revalidation (source gone, knowledge off, already open), customer-only answer, switch off | 13 |
| Reflection and note decisions (`learning-service.test.ts`) | 9 |
| Replay, end to end through the Model Port (`benchmark/actions/continuation.test.ts`): same structure in Albanian, English and Italian; an unoffered question ref is refused | 4 |
| SQL harness (`scripts/ai/test-learning-adaptation-sql.py`): idempotent apply, flags unchanged, switch guard, ask/claim/finish fencing, backoff, lease expiry, concurrency, trigger paths, reflection runs and notes, privileges, cascade | 44/44 |
| Synthetic browser check (temporary page, removed; real components with fixture responses, desktop and 375 px) | One layout fix (history facts were squeezed into columns) and one ordering fix (continuation note moved above its proposal) |
| Full `yarn build` | tests 4105 passed, AIB smoke 66 passed, `next build` passes. `deps:check` fails locally on a violation that predates this work and is present on a clean checkout of HEAD: in this worktree `transcription.ts → openai` resolves through the main checkout's `node_modules`, so it does not match its baseline entry. Not caused by Phase 6. |

## 8. Limitations

- Asking under contract 2 and the reflection prompt have not been run against a live model. No business has continuations or reflection on. The prompts and limits are untested in production.
- A continuation resumes only in an owner's request. If the owner answers through the Assistant chat and does not open Aktiviteti, it waits, still ready, until they do.
- Experience labels rest on Phase 5 outcomes. Production has no executed proposals yet, so every label would currently be "uncertain" or "observed".
- Duplicate detection is exact identity only. Paraphrased duplicates stay with the semantic review.
- The reflection's only operations are the registry's proactive ones (knowledge.save, conversation.pause, product.edit, service.save). Training memories and instructions cannot be changed from a note.

## 9. Production activation

1. Apply `20261215120000_learning_adaptation.sql` (additive; owner approval). Then run `node scripts/db/schema-check.mjs` and confirm the flags baseline is unchanged.
2. Push and deploy (the full build passes locally).
3. Coolify: add `learning-reflection` with schedule `10 5 * * 1` (same command shape as `action-outcomes`). Continuations need no scheduled task.
4. Before turning either switch on for a business, run one small paid live evaluation each of contract 2 (asking) and reflection-1, within a cap the owner chooses.
5. Turn them on per business with `set_learning_feature` (platform admin), starting with one business.
