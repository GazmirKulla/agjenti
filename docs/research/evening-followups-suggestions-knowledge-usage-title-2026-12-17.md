# Evening follow-ups, 17 December 2026: suggestion outcomes, owner answers, usage attribution, title latency

Follows `intelligence-architecture-efficiency-and-pta-foundations-2026-12-17.md` (cited as **EP**). Integration of the
CLI branch and EP is on `main` `8da5c176`. Item 1 below is implemented on branch `feat/suggestion-outcomes`
(`8718609b`, local). Items 2–4 are designs awaiting approval. No migration, flag change, model call or production write.

---

## 1. Suggestion outcome measurement (implemented, read-only)

**Files:** `src/lib/conversations/suggestion-outcomes.ts` (pure rules), `suggestion-outcomes-service.ts` (two reads),
`suggestion-outcomes.test.ts` (9 tests), Agent Health → Shëndeti, new section "Sugjerimet e Agjentit: çfarë ndodhi pas tyre",
using the page's period and business filters.

**Rules (deterministic, no meaning is read):**

| Outcome | First event after the suggestion, inside min(2 h, next suggestion in the conversation) |
|---|---|
| `exact` | the business's delivered message whose text equals the suggestion (whitespace runs and Unicode form aside) |
| `different` | the business's delivered message with any other text |
| `interrupted` | a customer message, or a delivered Agent message, before any owner message |
| `superseded` | nothing until the next suggestion in the same conversation |
| `no_reply` | nothing inside the window |
| `nothing_suggested` | the suggestion was empty (nothing open) |

An owner message is the same definition `reply-suggestion.ts` and `begin_knowledge_resume` already use: outbound,
`source = staff`, delivered (`sent/delivered/read`), not a campaign or offer-preference notice. Channel: no `sent_via`
→ written in Agjenti.app; `instagram_app` / `whatsapp_app` → written in the channel's own app (Meta echo,
`business-echo.ts`).

**Guarantees:** one owner message → at most one suggestion (each window ends where the next begins; test); one
suggestion → at most one owner message (the first). Message text is compared on the server and never returned.
**Not claimed:** `different` is not an edit, a rejection or a wrong suggestion; `exact` is not factual correctness.

**First production reading (30 days, read-only run of the same loader):** 38 suggestions → exact 2, different 13,
superseded 8, no reply 4, interrupted 0, nothing suggested 11; median 3.4 min to the owner's message. EP §0's naive
query (24 "different") counted one owner message for several suggestions; the attribution rule removes that.
Context (D): in 30 days 2,560 of 2,587 owner messages were written in the Instagram app, 27 in Agjenti.app.

**Gates on the branch:** vitest 638 files / 5,180 passed / 0 failed, tsc clean, eslint clean on the changed files.
Not pushed: deploying it was not part of the integration authorization.

**PTA Foundation Assessment — Foundation.**
- Immediate problem: suggestions were stored and never read; no feedback signal existed.
- Reused: `reply_suggestions`, `messages` (`source`, `sent_via`, `delivery_status`), Agent Health page and filters.
- PTA capability: Assisted Intelligence (does the owner use the proposals?) and, later, competence by category
  (reply / action / unanswered question) without a trust score.
- Separation: read-only; no execution path touched.
- Traceability: suggestion ↔ owner message attribution with explicit rules and ambiguity outcomes.
- Cost/reliability: two indexed reads per page view (`idx_messages_conversation`), caps with a `truncated` notice.
- Needed today: yes (cheap, and it is the first measured PTA signal).
- Uncertainty: small sample (38); `different` mixes edits and unrelated answers by design.

---

## 2. Owner answers → proposed knowledge (design, approval needed)

### 2.1 What exists (C, D)

- A customer question the Agent cannot answer creates `knowledge_requests` (status `open | answered | dismissed`,
  `scope business | customer`) and a `knowledge_request_conversations` link (`waiting`, …, `answered_by_staff`).
- The owner answers in Kreu, the conversation panel or Mëso Agjentin through `answerKnowledgeQuestion`
  (`src/lib/knowledge/request-actions.ts`): scope `customer` = only for the customers who asked (default), `business`
  = saved as knowledge after `checkKnowledgeWrites` (conflict/overlap shown, saved only when confirmed), or dismiss.
  This already separates a **business fact** from a **contextual answer**, and never promotes without confirmation.
- When the owner writes **directly to the customer** instead (Inbox, or the Instagram/WhatsApp app — 99% of owner
  messages), nothing links that message to the open question. If the request is later answered, the resume closes the
  link as `answered_by_staff` (`begin_knowledge_resume`, `20261201150000_knowledge_request_answers.sql:77–81`); if
  not, the question stays open or is dismissed by hand. Production: 7 requests dismissed with their links cancelled,
  3 open, 13 answered (7 resumed). The owner's text is never offered as the answer, so the Agent asks again
  (`fazat-e-agjentit.md`, Destani, 13 Dec).

### 2.2 Smallest safe change

1. **Candidate, deterministic:** a delivered owner message (same definition as §1, any channel) in a conversation that
   has a `waiting` link, created after the link's anchor message, becomes a *candidate answer* to that request. Stored
   as a reference (message id), not copied text. No meaning is inferred here.
2. **Owner decides, existing UI:** the question in Kreu / Mëso → Pyetjet shows "Ti i shkrove klientit: «…»" with the
   existing three choices, pre-filled: only for this customer (default), save as knowledge (existing conflict check and
   confirmation), not an answer. Nothing is saved without that choice.
3. **Several waiting questions in one conversation:** the candidate is shown under each; the owner picks which one it
   answers. No automatic matching.
4. **Provenance:** a saved entry gets `source = { kind: "owner", ref: "message:<id>", capturedAt }` (the existing
   `knowledge_entries.source` shape), so the answer's origin survives.
5. **Agent behaviour while undecided:** the link closes as `answered_by_staff` (existing status) so the Agent does not
   re-ask *this* customer; other customers are unaffected until the owner saves it as knowledge.

Why no model reading in the first version: a semantic reading of "does this message answer that question" would be a
new paid call per owner message (owner messages outnumber Agent replies ~10:1, EP §3) and is not needed when the owner
confirms anyway. If later wanted, it must be a structured reading with a request id, evidence quote and server identity
check (AGENTS.md), and only to *rank* candidates, never to save.

Exceptions vs rules: the default scope stays `customer` (contextual); `business` needs the owner's explicit choice and
passes the knowledge conflict check. Nothing becomes global silently.

Files (estimate): a candidate read in `src/lib/knowledge/requests.ts`, the answer form `src/components/learn/answer-question.tsx`,
`answerKnowledgeQuestion` (accept a `messageId` for provenance), a link close on the candidate. Possibly no migration
(the candidate can be read live from `messages` + links); confirm before implementing.

Tests: owner reply in Agjenti.app and via `instagram_app`; two waiting questions; a reply before the anchor (not a
candidate); campaign/failed messages (not candidates); dismissal unchanged; business scope runs the conflict check;
no write without the owner's choice.

**PTA — Foundation** (Continuous Learning from owner feedback, contextual by default). Necessary today: yes (CA group 1
open item). Uncertainty: owners who answer only in the Instagram app must still open Agjenti.app to decide.

---

## 3. Usage attribution (migration design, not applied)

### 3.1 Facts

- `ai_usage_daily` PK `(business_id, day, model)`; written only by `record_ai_usage` from `meteredFetch`
  (`src/lib/ai/usage.ts:72–90`); read by `src/lib/admin/usage.ts` (platform usage) and budgets. Isolated runs are
  metered into the same rows (`isolated-client.ts` `METERING_RPC`).
- **Role is not agent identity (C):** the `assistant` role is used by the Business Assistant planner and also by
  onboarding (`onboarding/suggest.ts`), discovery (`discovery/*`), catalog indexing, conversation-training analysis,
  Inbox form prefill and workflow semantics; `utility` serves both agents (titles for the Assistant and the Customer
  Agent's `workflow-queue.ts`). Calls that send a concrete model id have no role at all (`roleOf` → null).

### 3.2 Design: additive table, old table untouched

```sql
create table public.ai_usage_attributed (
  business_id uuid not null references businesses(id) on delete cascade,
  day date not null, model text not null,
  agent text not null check (agent in ('customer','assistant','system','unknown')),
  role text not null check (role in ('customer','assistant','utility','none')),
  workload text not null check (workload ~ '^[a-z][a-z0-9_.]{0,60}$'),   -- capability code, e.g. customer.reply, assistant.planning, system.cron.discovery
  execution text not null check (execution in ('live','isolated')),
  calls integer not null default 0, input_tokens bigint not null default 0, cached_tokens bigint not null default 0, output_tokens bigint not null default 0,
  primary key (business_id, day, model, agent, role, workload, execution));
```

- `record_ai_usage(…, p_agent, p_role, p_workload, p_execution)` — new parameters with defaults (`unknown`, `none`,
  `unknown`, `live`), so the current four/five-argument calls keep working. One function, one transaction: the existing
  upsert into `ai_usage_daily` unchanged, plus an upsert into `ai_usage_attributed`. Totals and the old PK stay; every
  existing reader is unaffected.
- **Where the values come from:** `agent` and `workload` from a label bound at each entry point in the same
  AsyncLocalStorage scope that already carries the business (`aiUsageBusiness()`); the existing capability codes
  (`tracking/capabilities.ts`) are the vocabulary, so no second list. `role` from `roleOf(requestModel)`; `execution`
  from `currentExecution().kind`. Never from model output or request text.
- **Historical rows:** not backfilled. Reconciliation view: `ai_usage_daily − sum(ai_usage_attributed)` per
  (business, day, model) = unattributed; before the switch-over day that is everything.
- **Concurrency:** both upserts are single statements on conflict; finer keys reduce hot-row contention compared with
  today. No read-modify-write in code.
- **Rollback:** code returns to calling without the new arguments (the old behaviour); drop the table and the four
  parameters. No data in the old table changes at any point.
- **Tests:** (1) for each caller kind (CA turn, planner, utility title, cron, Chat Lab isolated) a row with the right
  agent/role/workload/execution; (2) totals: sum over the new table = the old table's increment for the same calls;
  (3) the old call signature still works; (4) missing scope → `unknown`, never a guess; (5) concurrent upserts (two
  parallel calls same key) add, not overwrite (SQL test).
- **Alternative rejected:** widening the old PK — rewrites the hottest table's key and every reader's grouping.

**PTA — Foundation** (economic measurement of continuous intelligence). Needed before billing pilots. Uncertainty:
entry-point coverage; a coverage test like the capability one should fail when a model call has no workload.

---

## 4. Conversation title latency (investigated, not implemented)

- **Now (C, D):** the title is generated after the reply and before `writeConversation(…, "finish")`
  (`persistence.ts:192`); `finish` stores reply and title atomically and only when `title_generated` is false
  (`20261125160000_context_conversation_titles.sql:53–54`). Cost: 1.2–3.1 s on first turns (EP §2.2).
- **Why not move it now:** the only other title write is `rename`, which sets `title_generated = true` **and bumps
  the conversation revision** (line 77). Run in the background, it would make the panel's next request (which sends
  the revision) look like a concurrent edit in another window. `after()` (already used in the route and in
  `request-actions.ts`) can run the work after the response, but the write itself needs a new RPC operation:
  `title` = set title only while `title_generated` is false, without a revision bump, plus a realtime/refresh path
  for the sidebar. That is a migration → separate approval.
- **Also to verify before implementing:** a disconnect does not cancel `after()` work on Node (expected, to test on the
  standalone server); duplicate generation when two first turns race (the `title_generated` guard in SQL makes the
  second write a no-op); the Customer Agent's own title path (`workflow-queue.ts:194`) is separate and unaffected.

**PTA — Neutral.** Recommendation: include the `title` operation in the next approved migration batch.

---

## 5. Planner efficiency (no change)

Per-call telemetry keeps accumulating; the container log was saved before the `8da5c176` deploy (no new planner
turns since the 5 already preserved). Stable schema waits for S2 (CLI, `fix/s2-dataset-identity`, owner-approved)
and a larger sample; the schema/cache relation stays a strongly supported hypothesis (EP §4 E2).
