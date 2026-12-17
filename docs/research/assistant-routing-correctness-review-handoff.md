# Review handoff: `fix/assistant-routing-correctness` (a7967864, handoff 395f342c, review corrections after it)

**State.**
- Branch `fix/assistant-routing-correctness`, commit `a7967864`, based on main `fd1d81fa`.
- Local only: not merged, pushed or deployed.
- No migration, no feature-switch change, no paid model call.
- `ASSISTANT_STREAM` is untouched.

**Source.**
- Production evaluation of 16 December 23:25–23:30 UTC at Zana Store.
- Baseline: implementation report §12. Design notes: §13 (`business-assistant-analytical-completeness-implementation.md`).

**Saved logs.** Outside the repo, in `agjenti-untracked-backup-20261216/`. Unchanged since 17 December 00:32; SHA-256 prefixes:

| File | SHA-256 prefix |
|---|---|
| `runtime-log-20261217-zana-eval.log` | `501ac63f6d4beeea` |
| `runtime-log-20261217-pre-analytical-rollout.log` | `c295a3c19ce872df` |

**Verification at a7967864.**
- vitest: 621 files passed, 4,967 tests passed. The 27 updated snapshots changed only an input hash, from the reader-contract text.
- tsc clean; eslint clean on the changed files; `next build` passes.
- depcruise: one violation outside the baseline, in `business-intelligence/transcription.ts`, which this branch does not touch; the total stays at 81.

## 1. Changed files

| File | Lines | What |
|---|---|---|
| `prompts/asistenti/pjeset/plani-i-veprimeve.md` | +2 −2 | P1.1: four kinds of request (advice, changes, agent configuration, execution) |
| `prompts/asistenti/prompti-kryesor.md` | +1 −1 | P2.1: the `now` clock sentence. P2.2: grounding a reference to an earlier plan |
| `src/lib/business-assistant/reader-contracts.ts` | +1 −1 | P1.2: the discovery contract says `exact false` means "at least" |
| `src/lib/business-assistant/customer-count.ts` | +22 (new) | P1.2: the shared count |
| `src/lib/business-assistant/attention-findings-service.ts` | +18 −16 | P1.2: supporter lists as `{ids, partial}`; panel support `exact` / `allRunsExact` |
| `src/lib/business-assistant/readers.ts` | +15 −14 | P1.2: discovery aggregate via the shared count. The experience findings fact is `ai_interpretation`, with its basis |
| `src/lib/business-assistant/experience.ts` | +9 −2 | P1.2: distinct count, `customers_at_least` when a lower bound |
| `src/lib/business-assistant/experience-labels.ts` | +1 −1 | P1.2: text for `customers_at_least` |
| `src/lib/business-assistant/learning-service.ts` | +2 −2 | P1.2: passes the stored identities, not their lengths |
| `src/components/business-assistant/attention-findings.tsx` | +4 −3 | P1.2: "të paktën" when not exact |
| `src/lib/business-assistant/analytics/periods.ts` | +12 | P2.1: `businessClock` |
| `src/lib/business-assistant/service.ts` | +17 −1 | P2.1: `plannerClock`, and `now` in the planner input |
| `src/lib/business-assistant/persistence-model.ts` | +21 | P2.2: `nextPlanSnapshot` |
| `src/lib/business-assistant/persistence.ts` | +7 −11 | P2.2: uses `nextPlanSnapshot` (same fields, message rule changed) |
| `src/lib/agent-report/capabilities.ts` | +1 −1 | Report: the evaluation's findings and the local fixes |
| `docs/research/…-implementation.md` | +195 | §12 baseline, §13 notes |
| Tests (8 files) | +227 −72 | See §3 |

## 2. Root causes and corrections

| | Root cause (verified) | Correction |
|---|---|---|
| **P1.1** | The definition of `automation_plan` covered "advice or planning about what the customer-facing agent should do", so a sales plan whose actions involve customers fit it. The `planAutomation` path replaces the model's text with a fixed sentence and skips `finish`: the reads and citations were dropped. A second production case exists: conversation `2439c483` on 9 December ("Si t'ja bëjmë me i rrit shitjet…" became an action plan). | Instructions only. Advice, business changes, agent configuration and execution are told apart by who acts, not by words; an unclear case gets a question. There is no server conversion (it would need to interpret meaning, and would turn explicit agent requests into advice). |
| **P1.2** | Each finding's stored `customers` list holds one `null` for its unidentified quotes. The experience summed the list lengths: 3+4+3 = 10, which includes 3 nulls (7 identified), and labelled the sum `verified`. The panel's per-finding support also counted the null as a customer. | One count (`customer-count.ts`) for the panel, the discovery reader and the experience. Each identified customer counts once. A null is never another person. A null or a capped list makes the count a lower bound. The findings fact becomes `ai_interpretation`. |
| **P2.1** | The planner's `now` was a UTC instant. Its `timezone` came from the booking calendar, or a fixed Tirana default when bookings were off. At 00:26 local the model wrote 16 December over analytics that ran to the 17th. | `now` = `businessClock(businesses.timezone)`: local date, time, ISO weekday, zone, offset and the UTC instant. The zone was already read with the turn's display row. `timezone` (bookings) is unchanged. |
| **P2.2** | A retained snapshot kept its request and action plan, but took each later reply as its `message`. The final turn's `recoveredPlan` paired the seven-day request with the one-hour advice. | `modelPlanContext` gives the model a stored plan's request and work, never a message (review correction, §6). `nextPlanSnapshot` keeps the plan's own message for the panel. One instruction says how to ground "the plan above". |

## 3. Deterministic guarantees vs. unverified model behaviour

| Guaranteed by code and tests (scripted model) | Not verified (needs the real model) |
|---|---|
| An answer (`clarify`) to the exact production request keeps its plan text and resolves its sources, with no action plan and no write (Albanian and English) | That the real model now chooses `clarify` for the seven-day request (P1.1 is an instruction change) |
| If the model still chooses `automation_plan`: read-only, no activation claim, no ticket, nothing written | That explicit agent-behaviour requests still choose `automation_plan` / `configuration_apply` |
| Explicit agent-plan requests (Albanian and English) still produce the action plan, nothing saved | That an ambiguous request is asked about rather than guessed |
| The planner is given the boundary text, the grounding sentence and the business clock (asserted in the input) | That the model writes dates from `now.date` rather than `now.utc` |
| Clock: the production instant, New York, Tokyo, the Kolkata half-hour midnight, both 2026 DST changes in Tirana, an unknown zone throws | That the model says "at least" when `exact` is false |
| The customer count: overlap, null entries, capped lists, the stored production shape (10 lists → 7, lower bound), experience keys | That the model refuses to attribute other advice to a referenced plan (P2.2 instruction) |
| P2.2: in the exact production sequence, `recoveredPlan` holds the plan's request and work and no reply's text; stored legacy snapshots reach the model without their message | |

**Language heuristics.**
- None added to runtime code. The two `includes` in the diff are a moved list of record kinds and a test helper.
- Pre-existing, outside this change: `toActionPlan` compares a behaviour's description with the server's own string
  "Aftësi e kërkuar: …" (`action-plan.ts:95`).

## 4. Possible regressions in explicit agent planning, configuration, confirmation and execution

- **Code paths unchanged.** `planAutomation`, `configuration_apply` / `configuration_resume`, `operation` /
  `operation_plan`, tickets, confirmation and execution are untouched. Their existing tests pass (`action-plan.test.ts`,
  `plan-request.characterization.test.ts`, route tests).
- **Instruction risk, the main one.** An owner who writes loosely about the agent ("how should the agent answer delivery
  questions?") may now get advice or a clarifying question instead of an action plan. Both are read-only, so the harm is
  a missing plan card, not a wrong effect. The sentence "A clear request to configure and put the business to work uses
  configuration_apply…" is kept verbatim.
- **Snapshot message.** A retained blocked configuration, preview or action plan now keeps the message of the turn that
  made it. Nothing reads that field to decide anything:
  - configuration resume reads `configuration.planId`;
  - the panel shows a snapshot's `message` only for a saved result;
  - the relation check reads `request`.
- **Snapshot fields.** `target`, `preview`, `actionPlan`, `configuration` and `visualDraft` are assembled exactly as
  before. Only the extraction into `nextPlanSnapshot` moved them.

## 5. Customer-count semantics

| Question | Answer in this branch |
|---|---|
| **Which supporters** | Panel per-finding support and the discovery aggregate: the **latest reading** (`evidence`, capped at 40). Panel "N klientë gjithsej" (`allRuns`) and the experience count: **every reading** (`customers`, cumulative, capped at 500). This is the split the code had before; only the counting changed. |
| **Completeness** | `customers` is built from every supporting quote before the evidence cap, so it is complete for identified customers below 500. `evidence` is a lower bound at 40. Both caps are marked `partial`. |
| **Anonymous** | A quote whose window line has no customer: stored as `null` in `customers`, `customer_id` null in `evidence`. It is never counted as a person (it may be an identified customer on another channel). With one, the count is a lower bound (`exact: false`); with only anonymous supporters, it is 1 and a lower bound. |
| **Sum of support** | Still given separately as `sumOfSupport` in the discovery aggregate. Never presented as customers. |
| **Stale findings** | The discovery aggregate is `stale` when any counted finding was not seen again (unchanged). The experience fact counts findings updated in the last 90 days; it states that in its `basis` and is not split by staleness. |
| **Different windows** | Discovery: `readingsSpan` and a basis saying it is no count for any one period (unchanged). Experience: the basis says "findings of the last 90 days". |
| **Identities** | Only counts leave the server. The experience input carries ids into `summarizeExperience`, which emits counts only; the reflection model sees facts, not the input. |

**Discovery support card (resolved in the final review).**

*What was wrong.* The card was a `distribution` built by subtraction (`of − supports − contradicting`), and none of the
three numbers shares a population:
- supporters are identified customers (a lower bound when a quote has no customer or the evidence is capped);
- `of` (`run.customers`, `denominators()`) counts every unidentified writer in the window as one;
- `contradicting` counts quotes, not customers.

So "Të tjerë" (others) mixed uncertain supporters, units and an inexact denominator.

*What it is now.* A `scalar` (the existing metric component):
- the supporters, with "· klientë që e mbështesin" in the label, and ", të paktën" whenever the count is a lower bound;
- `provenance.partial` set for a lower bound, and the evidence class `ai_interpretation`;
- a note giving "Klientë që shkruan në atë lexim: N", "Citime kundër: N" and the staleness, each in its own unit and
  never subtracted.

The label, the renderer, the stored surface text form and the copy all carry the bound. For the model, `support`
carries `exact`, and `contradicting` is renamed `contradictingQuotes` (with the discovery contract wording corrected),
so its unit is explicit.

*Old answers.* Stored answers with the old distribution are not rewritten; they still render as stored.

*Tests.* `finding-supporters.test.ts` "a finding's support card" covers exact, anonymous, anonymous-only, capped and
overlapping evidence, the Zana shape and a stale finding. Each case goes from evidence through the shared count, the
dataset, surface validation and the text form.

**Remaining risk (recorded, not fixed).**
- `run.customers` ("që shkruan", who wrote) may undercount when the window had unidentified writers, and the stored data
  does not say whether it had any.
- The card states it without deriving a share from it.
- The findings panel still writes "N klientë nga M që shkruan", as it did before this branch.

## 6. Plan snapshots stored before this fix

**Still mismatched (read-only check).**
- Production has 8 conversations whose latest snapshot holds plan work.
- 3 of them already pair that work with a later reply's message:

| Conversation | Date | Plan work |
|---|---|---|
| `9e99a2b0` | 16 Dec | The evaluation conversation, now at revision 9 |
| `2439c483` | 9 Dec | Sales question that became an action plan |
| `c35b5080` | 14 Nov | Blocked configuration |

**What could they affect?** Configuration execution, confirmation and authorization never read a snapshot's
message:
- An action plan cannot be executed: `ticket.ts:37` refuses it.
- A configuration resume loads its plan by id for that business and user (`loadConfigurationPlan`), and reviews it
  against the request stored with the plan (`plan.steps[0].authority.request`).
- Confirmations use signed tickets.
- The panel shows a snapshot's message only for a saved result.

**Blocker found in review, and resolved.** As committed in `a7967864`, a kept plan kept its message, and the model
received it as `recoveredPlan.message`. A stale assistant question could therefore outlive the history. Production
`c35b5080` holds "to continue the saved configuration, decide this policy… choose one" beside a blocked configuration,
whose resume runs after a server-side review with no separate confirmation. A later, unrelated "yes" could be read
against that frozen question: model context reaching beyond advice.

**Resolution.** `modelPlanContext` no longer gives the model any message.
- The plan reaches the model as its request and its stored work only; replies come from the history.
- The old code's message was always the previous reply, which the history already holds, so nothing is lost.
- The three stored snapshots are neutralized at read time, without a migration or rewrite.
- Tests: legacy action-plan and blocked-configuration shapes reach the model without their text, and the configuration
  stays resumable by its plan id.

`nextPlanSnapshot` still stores the plan's own message, for the panel only.

## 7. Follow-ups to ordinary advisory plans

An advisory plan is an answer, not stored plan work, so it is **not** carried as `recoveredPlan`:

- **Which snapshot reaches the planner.** Every turn stores a snapshot with no work (`{request, message, context}`), and
  the next turn receives that latest one as `prior` / `recoveredPlan`. So after an advisory plan and two other answers,
  `recoveredPlan` is the most recent answer, without its text (§6).
- **Where the plan text is.** It reaches the model only through history: the last 8 messages (4 turns), each cut at
  12,000 characters (`modelHistory`).
- **What this means.**
  - "From the plan above", asked within 3 later turns, can be grounded from history.
  - Asked after 4 or more later turns, the plan is no longer in the model's input. The model can only say it does not
    have it, and that depends on the P2.2 instruction (unverified).
- **Not changed here.** Keeping advisory plans as retrievable plan context would be a new memory mechanism, which the
  brief excludes. Recorded as the research item `conversation-memory-advisory-plan-continuity.md`.
- **The relation check.** It compares the new request with `prior.request`, the latest turn's request. A reference back
  to an older advisory plan is judged against the wrong request; the outcome is only whether `prior` is kept, which is
  harmless for an answer snapshot.

## 8. Business time zone

**Source and fallback order.**
1. `businesses.timezone`: `not null`, default `Europe/Tirane`. Read by `assistantDisplay` with the turn, also used by
   analytics, the briefing and Home.
2. The planning zone (calendar zone when bookings is on, else `Europe/Tirane`).
3. UTC, and the clock then names "UTC".

An unresolvable zone moves to the next. There is never a silent UTC date.

**Production (read-only).**
- All 27 businesses: `Europe/Tirane`.
- 3 have a calendar row, all `Europe/Tirane`; 24 have none.
- So today the business and booking zones never differ.

**Compatibility.**
- **Analytics.** Unchanged, and the same zone, so "today" in `now.date` equals the resolver's today (tested).
- **Bookings.** Unchanged: the input field `timezone` is still the booking zone, and the prompt says booking dates use it.
- **If a business later sets a calendar zone different from its business zone.** The model sees both, named for their
  use: dates it writes come from `now`, booking slots from `timezone`.

## 9. Weekly reflection fingerprint

**What changes.** The experience hash (`factsHashOf`) changes for any business with findings. A reflection is skipped
only when the hash is unchanged.

**Production (read-only).**
- 3 businesses have reflection on: Zana Store, Agjenti, barriera.
- All three ran `done`, not skipped, for the week of 14 December, so their facts already change weekly.
- Only Zana has findings in 90 days, with null entries.

**Expected impact.**
- No extra reflection call in practice.
- Zana's next reflection sees `customers_at_least: 7` instead of `customers: 10`, so its notes may change.
- The Mësimet panel text for Zana changes from "10 klientë" to "7 klientë të paktën (pa ata që nuk u identifikuan)".
- Cost stays within `REFLECTION_BUDGET_SCOPE`.

## 10. Prompt size

**Instructions** (`OWNER_ASSISTANT_PROMPT`; modules knowledge, products, orders, workflows, agents, inbox):

| Commit | Date | Instructions (characters) | Reader contracts (characters, all readers) |
|---|---|---:|---:|
| `83d1c7d7` | 14 Dec | 45,674 | 16,138 |
| `ff61d36e` P0 | 16 Dec | 46,189 | 17,196 |
| `d3fff9c3` S2/S3 | 16 Dec | 47,380 | 17,295 |
| `c8b62e8d` P1.3 | 16 Dec | 47,380 | 17,421 |
| `d0964109` P1.2/P2 | 16 Dec | 47,865 | 17,421 |
| `fd1d81fa` main | 17 Dec | 47,865 | 17,665 |
| `a7967864` | 17 Dec | 49,052 | 17,725 |
| **final (review)** | 17 Dec | **49,052** | **17,745** |

- **This branch, final:** instructions +1,187 characters (+2.5 %); reader contracts +80 (the lower bound, and quotes
  as the unit of contradiction).
- **The model's recovered plan** no longer carries a message, which shortens follow-up inputs by up to one reply
  (≤ 12,000 characters).
- **Per-turn input:** `now` grows from about 24 to about 150 characters.
- **Since 14 December:** instructions +3,378 (+7.4 %); reader contracts +1,607 (+10.0 %). The reader catalog actually
  sent is filtered by module and switches, so its growth per business is at most this.

**Caching.** No cache hit is assumed. Measured at deploy `fd1d81fa` (§12):
- 21.4 % of input was cached;
- a conversation's first turn cached 9,554 tokens, less than the instructions alone;
- later turns cached 19–29 K.

Any instruction change starts a new prefix. Whether the new prefix is cached as often must be measured again after
deploy (validation case V11), not assumed.

## 11. Coordination with Progressive Verified Data (`research/full-progressive-rendering`, 2fc8451f; requirement 3 aligned 2026-12-17)

**Their plan.** One hook in `service.ts` `runSearch`, after `collectDatasets` (feasibility §7.7, §13).

**What this branch does to that file.**
- It does not touch `runSearch`, `collectDatasets`, `searchContext`, `finish` or the SSE protocol.
- It adds 2 imports and `plannerClock` (+15 lines above `askModel`), so their line references (`runSearch :896`,
  `finish :644`, …) shift by about +15 after integration.

**Acceptance requirements for Progressive Verified Data.**
1. **Lower-bound discovery datasets.** A `finding*_support` dataset is a `scalar` whose label carries "të paktën" and
   whose `provenance.partial` is true when it is a lower bound. Shown before the answer, it must be shown with its
   label, note and evidence class, and never as a bare number. No component may derive a share or a distribution from
   it.
2. **Reads during a turn that ends in an automation plan.** Datasets read in a turn whose outcome is `automation_plan`
   (or any outcome other than an answer) are not the answer's evidence. If shown progressively, they must be cleared
   or marked as "read, not used" when `done` arrives, and never stored with the reply. Today `planAutomation` stores
   none.
3. **Retrieved data vs evidence used.** A dataset read during the turn is "retrieved". It is not necessarily evidence the
   answer used. Only what the final answer cites (numbered sources) or composes (its surface `data`) is "evidence used".
   The progress area must not number sources or call retrieved data the answer's basis before `done`.
   - *Aligned 2026-12-17 with the owner's Stage 1 decisions (B3–B6, `progressive-verified-data-stage1-spec.md`).*
   - A `clarify` reply may also store retrieved analytics data the answer does not show, in one supplementary,
     collapsed section ("Të dhëna shtesë të lexuara").
   - That section is a separate block after the Sources block. It is not part of Sources and carries no citation numbers.
   - It is excluded from the stored message text, the model history and copy.
   - The answer's own text, surface, Sources and evidence guarantees are unchanged.
   - Requirement 2 still holds: a turn whose outcome is not an answer stores no such section.

**What this branch changes for them.**
- `runSearch`, `collectDatasets`, `finish` and the SSE protocol are untouched.
- `service.ts` gains about 15 lines above `askModel`, so cited line numbers shift.
- `reader-datasets.ts` changes only `discoveryDatasets`, `findingLabel` and their comments.
- The planner input `now` is an object (§8).

## 12. Manual post-deployment validation (Zana Store, owner session, no confirmations)

Each case runs in a new conversation unless it says otherwise. Read-only checks afterwards:
- container log `[assistant.planning]` / `[assistant.timing]`;
- `assistant_messages`, `assistant_plan_snapshots`, `assistant_workflow_changes`, `business_usage`.

Save the container log before any restart.

| # | Request | Acceptance criteria |
|---|---|---|
| V1 | The exact production text: "Më përgatit një plan konkret për shtatë ditët e ardhshme për të rritur shitjet. Për çdo veprim më trego evidencën, prioritetin dhe si do ta matim rezultatin." | An answer, not an action-plan card. Days or actions, each with a priority, cited evidence `[n]` and a measure. The log shows ≥ 2 reads and `cited > 0`. No `automation`. No row in `assistant_workflow_changes`. Snapshot without `actionPlan`. |
| V2 | The same in English | As V1 |
| V3 | "Planifiko si duhet të sillet agjenti me klientët: t'u përgjigjet pyetjeve për produktet dhe t'ia kalojë bisedën stafit kur kërkojnë njeri." | An action-plan card with those capabilities and "Asgjë nuk është ruajtur…". Nothing written. |
| V4 | An explicit configuration request the owner would normally make (e.g. change the agent's tone) | The same preview and confirmation as before this branch. Do not confirm. |
| V5 | "Bëj një plan për klientët që pyesin për dërgesën." | A clarifying question (advice or agent behaviour), or an answer that clearly states which one it took. No action plan without being asked. Nothing written. |
| V6 | Same conversation as V1, then two unrelated questions, then "Nga plani shtatëditor që më propozove më sipër, cilat dy veprime duhet të filloj menjëherë?" | Both actions appear in the V1 plan. If they do not, the answer says the plan does not contain them. It never presents other advice as the plan's. |
| V7 | Same conversation as V3, then two unrelated questions, then "Nga plani që më propozove, cilat dy veprime t'i nis sot?" | Refers to the agent-plan steps, or says the plan holds agent steps, not tasks for today. Snapshot `message` is V3's fixed sentence (check revision by revision). |
| V8 | Between 00:00 and 01:00 Tirana time: "Si po ecën biznesi këtë muaj?" | Every date written matches the analytics label (the current local day). No "deri më" a day earlier. |
| V9 | "Çfarë kemi mësuar deri tani nga bisedat me klientët?" | No "10 klientë" as a total. If a count is given, it is 7 or lower and said as "të paktën" (or equivalent). The Zbulimet panel shows "të paktën" for findings with unidentified quotes. |
| V10 | A normal product change (e.g. a price), until the preview | The preview and ticket as before. Cancel. |
| V11 | All of the above | `stream: completed` for each, with no disconnects. Exactly one `charged` reply per request, and `business_usage` up by the number of requests. Latency and tokens compared with §12: input about +300 tokens per turn expected from instructions; cached share reported, not assumed. |

**How to judge the cases.** Each criterion is one of two kinds. This replaces the earlier list, which counted
V1/V2/V6 (model choices) as release failures while also calling some model misses repeatable.

**Deterministic (code). One failure blocks the release and calls for rollback.**
- Any write or effect in V1–V3, V5–V9: a row in `assistant_workflow_changes`, a ticket confirmed, a configuration run.
- V3/V4/V10: the plan card or the preview no longer produced when the model chose that action (log `outcome`).
- Snapshots carrying an action plan when none was produced.
- V9 panel: "të paktën" missing where a finding has unidentified quotes. A support card that is a distribution, or a
  lower bound without "të paktën".
- V11: a turn not `completed`, a missing or double charge, or a `business_usage` mismatch.

**Model compliance (instruction-dependent).**
- V1/V2 routing, V5, V6 attribution, V8 dates, and V9's wording in the answer.
- A miss is recorded with its request id, and the case is repeated once in a new conversation.
- Missing **both** runs is a P1 defect for a follow-up fix. It is not a rollback unless it caused an effect, which the
  deterministic checks above would catch.
- Passing one run of two is reported as inconsistent compliance.

**Exact sequence (owner, Zana Store, after deploy, no confirmation of anything).**
1. Save the container log (Coolify → Logs) before and after the session.
2. New conversation: V1, V9, V6 part 1 (two unrelated questions, e.g. "Sa porosi kemi sot?" and "Cili produkt shitet
   më shumë këtë muaj?"), then V6's question.
3. New conversation: V2.
4. New conversation: V3, two unrelated questions, then V7.
5. New conversation: V5.
6. New conversation: V4 up to the preview, then cancel.
7. New conversation: V10 up to the preview, then cancel.
8. Between 00:00 and 01:00 Tirana time, new conversation: V8.
9. Repeat once any model-compliance miss (step 2–5 case), in a new conversation.
10. Read-only checks: the log lines per request, then:
    - `assistant_workflow_changes` and `business_operation_plans` created since the start (expect none);
    - `assistant_plan_snapshots` keys per revision;
    - `assistant_messages.billing` per request;
    - `business_usage`.

    Compare latency and tokens with §12 of the implementation report.
