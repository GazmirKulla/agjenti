# Migration approval package: usage attribution and title operation; owner-answer review (17 Dec 2026)

Status: both migration branches are **local, unpushed and not applied in production**. They need the owner's explicit approval to go further. Owner-answer candidates (no migration) is deployed separately.

All SQL tests ran on a throwaway PostgreSQL 17.11 server:
- private Unix socket in a `mktemp` directory (mode 0700);
- `listen_addresses=''`, so no TCP;
- peer authentication.

All 262 repo migrations were replayed into a `schema_test` database, with these stubs and replay deviations:
- Supabase stubs: roles, `auth`, `storage`, and a `realtime` whose `send()` records into a table.
- The W0-B rollout acknowledgement set only for that session.
- One FK dropped where replay drifts (`onboarding_audio_attempts_user_id_fkey`).

PostgREST behaviour was tested in a pair of `--network none` containers (supabase/postgres 17.11.0.018 + postgrest v16.5) with a test-only JWT secret. Both were removed afterwards. No existing local Supabase instance and no production database were touched.

## 1. Usage attribution — `feat/usage-attribution` @ `c4a74505`

**Migration.** `supabase/migrations/20261231200000_ai_usage_attribution.sql` (sha256 prefix `154aafc92e1640a3`). It is additive:
- table `ai_usage_attributed`;
- function `record_ai_usage_attributed`;
- view `ai_usage_unattributed`.

`ai_usage_daily` and `record_ai_usage` are unchanged.

**Change from the reviewed version.** The function is now plpgsql. It counts the totals first, exactly as `record_ai_usage` does, then writes the attribution in its own subtransaction. This keeps two different things apart:
- **Invalid labels** are normalized to `unknown`. The call is still attributed, as unknown.
- **A failure of the attributed write itself** (lock, constraint, table missing) is caught and logged as a `WARNING`. The totals stay counted, and the call shows in `ai_usage_unattributed`.

Normalizing labels alone would not have protected the totals.

### SQL results

| Check | Result |
|---|---|
| Existing totals unchanged by the migration (5 calls / 5,000 input seeded before) | PASS, no backfill |
| totals = attributed + unattributed; bad labels → unknown; old function still counts | PASS |
| Grants: anon/authenticated cannot execute; service_role only; view not readable by clients | PASS |
| RLS as owner: sees only own business rows, cannot insert, cannot read the view | PASS |
| Business deletion cascades the attributed rows | PASS |
| Injected attributed-write failure (trigger): totals kept, row missing, visible as unattributed | PASS |
| 48 concurrent calls on two keys: totals 48, attributed 24 + 24 | PASS |
| Mixed versions concurrently (old 5-arg and new 9-arg writers): 30 = 20 attributed + 10 unattributed | PASS |
| Rollback (drop view, function, table): totals identical, including calls made via the new function | PASS |

### PostgREST

- **Before the migration:** the new RPC returns `PGRST202`. This is exactly the code the app falls back on: it falls back to `record_ai_usage` and caches the miss for 10 minutes.
- **After the migration:** the `notify pgrst` reload makes the new RPC answer `204`. The old RPC answers `204` with both 5 and 4 named arguments.
- anon gets `42501`.
- Because the new function has a new name, there is no overload ambiguity (`PGRST203`).

**Application tests.** The full suite passed on the branch (see §4). Added:
- `ai-workload-coverage.test.ts`, a ratchet: every metering entry point must be labelled, or listed with its reason.

### Coverage matrix (37 files open a metering scope)

| Category | Entry points | State |
|---|---|---|
| Customer reply | `process-conversation-message.ts` | `customer.reply` |
| Reply suggestion | suggestion route | `customer.reply_suggestion` |
| Assistant turn | `api/business-assistant/route.ts` | `assistant.turn` |
| Discovery queue | `discovery/queue.ts` | `system.discovery` |
| Training analysis | `conversation-training/job.ts` | `system.training` |
| Nested (inherit caller's label) | voice-media, reference-vision, semantic-title, Model Port `ai/model.ts` | labelled via caller |
| Assistant background | learning, action continuations, proactive actions, attention findings/understanding/route, upload, conversations route, capability activation | unknown (next: `assistant.*`) |
| Owner setup / knowledge | onboarding ×2, discovery route/process, products ×2, catalog index, mobile import, live source, proposal compare, reorganize, instruction split, training suggestions, workflow editor | unknown (next: `system.*`) |
| Customer workflow / prefill | workflow-queue, prefill route | unknown (next: `customer.workflow`, `customer.reply_suggestion`) |
| Admin test tools | test chat, agent-test turns/upload | unknown (next: `system.agent_test`) |

Counts: 37 files open a metering scope. 5 are labelled; 4 are nested and counted under their caller's label; 28 are unknown. The coverage test lists 32 files because it lists the 4 nested ones too. How much of the spend the 5 labels cover is **not known yet**; production attribution will establish it.

**Measurable path to full attribution:**
1. The ratchet test stops new unknown entry points.
2. The production share is `sum(calls) where workload='unknown'` / `ai_usage_daily`, plus `ai_usage_unattributed`.
3. Each label added removes a line from the list.

No expansion was done now.

### Deployment order

1. Apply the migration. The old code keeps calling `record_ai_usage`, unaffected.
2. Push the code. New instances call the new RPC; old instances keep the old one. Totals are correct either way.

The reverse order is also safe (PGRST202 fallback), but loses attribution until the migration is applied.

### Rollback

1. Revert the code.
2. Then `drop view ai_usage_unattributed; drop function record_ai_usage_attributed(...); drop table ai_usage_attributed;`

The totals are untouched (tested). If only the SQL is rolled back, the code falls back via PGRST202 after at most one failed call per instance per 10 minutes. That call still counts, because the fallback writes it.

### Remaining risks

- If the totals insert itself fails, the call is lost, the same as today.
- The `WARNING` is only in the Postgres log; unattributed rows are the measurable signal.
- Tokens from 28 entry points are `unknown` until they are labelled (the 4 nested ones inherit their caller's label).

## 2. Title off the critical path — `feat/title-off-critical-path` @ `bd99e4d8`

**Migration.** `supabase/migrations/20261231210000_assistant_title_operation.sql` (sha256 prefix `fff93189bb28aeee`). It recreates the production `write_assistant_conversation` and adds only the `title` operation. The operation:
- requires a stored assistant reply for that request;
- writes only while `title_generated` is false;
- does not bump the revision or touch `updated_at`.

Function grants and security are as in production.

### Duplicate writes vs duplicate paid generations

- **Duplicate writes** are prevented by the database. The second title is a no-op and never overwrites a rename (tested, also concurrently).
- **Duplicate generations** (paid) are reduced by the code. It added fixes in `bd99e4d8`:
  - no generation before the reply is stored;
  - a read just before the model call skips it if a title already exists (another turn, a rename);
  - one generation per conversation at a time per process;
  - a failed read means no call.
- **What remains possible:** two instances that both read "no title" before either writes will both pay for a title. Only one is stored. This is rare (a second turn within seconds, on another instance). Today's code has the same exposure.
- **Code deployed without the migration**, or the function rolled back: the first title write fails with `migo_invalid` and is recorded as `storage:no_title_operation`. For 10 minutes, titles then go with `finish` as before. Without this, every turn would pay for a title it cannot keep.

### SQL results

| Check | Result |
|---|---|
| Title refused before the reply; no revision bump; second title no-op; rename kept; empty/stranger/unknown request refused | PASS |
| Realtime invalidation sent on the title update (sidebar `subscribeChanges(["assistant"])` refetches) | PASS |
| Next turn accepted with the revision the panel held (no revision conflict) | PASS |
| `finish` with a title still works (old instances during deploy) | PASS |
| Title vs manual rename, 12 concurrent races: rename always wins, one revision bump | PASS |
| Two concurrent titles: one stored, the other a no-op | PASS |
| Rollback (function without the branch): `title` → `migo_invalid`, `finish` + title works | PASS |

### Application lifecycle

| Case | Behaviour |
|---|---|
| Reply write fails | No model call, no title write. `title_generated` stays false, so the next turn retries. |
| Client disconnects | The task keeps running; `after(promise)` keeps it alive on the platform. A late `after` is caught. |
| Title write fails | Recorded `storage:failed`. The reply is unaffected; the next turn retries. |
| Retries of a turn | The same request id makes the reply idempotent; the in-process map avoids a second generation. |

There are tests in `title-after-reply.test.ts` (8) and `persistence-chart.test.ts`.

### Deployment order

1. Apply the migration.
2. Push the code.

### Rollback

1. Revert the code.
2. Then recreate the function from the production definition (without the `title` branch).

If the order is reversed, the code's fallback avoids paid titles that are lost.

### Remaining risks

- Cross-instance duplicate generation, as above.
- The title now appears a few seconds after the reply, through realtime, not in the same response.

## 3. Owner-answer candidates — review (deployed separately, no migration)

| Point | Finding |
|---|---|
| Candidate ≠ resolution | Candidates are read-only. The question stays open and the chat keeps waiting until the owner answers. |
| Tenant isolation | Every read filters `business_id`. The chosen message is re-verified on the server (`verifiedCandidate`); the client id is never trusted, and its UUID is validated. |
| External channels | Owner messages from the Instagram/WhatsApp apps count. Campaign and preference messages do not, and delivered statuses are the same as in `begin_knowledge_resume`. |
| Multiple pending questions | The same message may be offered for each question in that chat after its anchor. The owner chooses per question. |
| Stale candidates | The server requires the request to be `open`, a `waiting` link in that chat, and the message after the anchor. Otherwise it shows a "refresh" message. |
| Double submission | `knowledge_request.answer` locks `FOR UPDATE` and requires `open`, so the second submit is refused. |
| Knowledge conflicts | A business-wide answer still goes through `checkKnowledgeWrites` (conflict/overlap review) before saving. |
| Customer-only default | "Ruaje si njohuri" is unchecked by default. Choosing a candidate does not change it. |
| Provenance | Business-wide knowledge records `source.ref = message:<id>`. The owner may edit the text after choosing it, so the ref means "started from this message". |
| No unexpected messages | Where the owner wrote after the question, `begin_knowledge_resume` closes the link as `answered_by_staff` with the same `>=` rule. The Agent does not write, and the UI says so. |

Known limits:
- `ownerMessagesAfter` reads at most 200 messages, so very busy chats can crowd others out.
- **Rejected candidates reappear after reload.** The rejection is kept only in the session.
- **Customer-only answers have no persisted message provenance.** No knowledge row is written, so there is nowhere to put it.

**Smallest future additive migration (not implemented):** one table, `knowledge_request_candidate_decisions(business_id, request_id, message_id, decision check in ('used','rejected'), decided_by, decided_at, primary key (request_id, message_id))`, with RLS like `knowledge_requests`. It would be:
- written by `answerKnowledgeQuestion` (`used`) and by the reject button (`rejected`);
- read when candidates are listed.

This fixes both limits without a separate feedback framework. It also gives a measurable signal (candidates used vs rejected) for PTA.

## 4. Gates per branch

The full suite, tsc and eslint pass on each branch. `next build` runs on the branch being deployed. Results are in the final report of the session.

## 5. PTA foundation assessment

- **Usage attribution.** Gives cost per agent, per workload and per execution mode. This is the cost basis for deciding where autonomy pays, and is needed before any trust level is granted per workload. Decision-free; it only measures.
- **Title operation.** Narrow, revision-neutral writes to one field, guarded by state. This is the pattern for small, safe side writes that do not conflict with the owner's edits.
- **Owner-answer candidates.** The owner's own behaviour becomes an explicit, owner-confirmed signal. Nothing is learned or promoted automatically. The proposed decisions table would make "owner accepted / rejected" measurable, which is the evidence PTA would need, without building PTA.
