# Review handoff: `fix/assistant-routing-correctness` (a7967864)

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
| **P2.2** | A retained snapshot kept its request and action plan, but took each later reply as its `message`. The final turn's `recoveredPlan` paired the seven-day request with the one-hour advice. | `nextPlanSnapshot`: a retained plan keeps its own message, and a reply with plan content of its own stores its own. One instruction says how to ground "the plan above". |

## 3. Deterministic guarantees vs. unverified model behaviour

| Guaranteed by code and tests (scripted model) | Not verified (needs the real model) |
|---|---|
| An answer (`clarify`) to the exact production request keeps its plan text and resolves its sources, with no action plan and no write (Albanian and English) | That the real model now chooses `clarify` for the seven-day request (P1.1 is an instruction change) |
| If the model still chooses `automation_plan`: read-only, no activation claim, no ticket, nothing written | That explicit agent-behaviour requests still choose `automation_plan` / `configuration_apply` |
| Explicit agent-plan requests (Albanian and English) still produce the action plan, nothing saved | That an ambiguous request is asked about rather than guessed |
| The planner is given the boundary text, the grounding sentence and the business clock (asserted in the input) | That the model writes dates from `now.date` rather than `now.utc` |
| Clock: the production instant, New York, Tokyo, the Kolkata half-hour midnight, both 2026 DST changes in Tirana, an unknown zone throws | That the model says "at least" when `exact` is false |
| The customer count: overlap, null entries, capped lists, the stored production shape (10 lists → 7, lower bound), experience keys | That the model refuses to attribute other advice to a referenced plan (P2.2 instruction) |
| P2.2: the exact production sequence leaves the plan's own message in `recoveredPlan` | |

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

**Open gap (found while preparing this handoff, not fixed).**
- The discovery support chart in `reader-datasets.ts:105–115` uses `support.customers` without `exact`.
- So a lower bound is drawn as an exact "E mbështesin" bar, and the remainder of `of − supports − contradicting` lands in
  the "neither" bar.
- At Zana the bars change from 3/43 to 2/44 without saying "at least".
- Fix: carry `exact` into the dataset as a part note or `provenance.partial`. Small, inside P1.2's scope. It waits for
  the reviewer's decision.

## 6. Plan snapshots stored before this fix

**Still mismatched (read-only check).**
- Production has 8 conversations whose latest snapshot holds plan work.
- 3 of them already pair that work with a later reply's message:

| Conversation | Date | Plan work |
|---|---|---|
| `9e99a2b0` | 16 Dec | The evaluation conversation, now at revision 9 |
| `2439c483` | 9 Dec | Sales question that became an action plan |
| `c35b5080` | 14 Nov | Blocked configuration |

**What the fix does with them.**
- The fix does not rewrite stored snapshots.
- Because a retained plan now keeps the message it holds, these three keep the wrong message until a new plan replaces
  theirs, or the model marks a new objective (`planRelation: new`).
- No migration is proposed: the impact is limited to `recoveredPlan` context in three old conversations.

## 7. Follow-ups to ordinary advisory plans

An advisory plan is an answer, not stored plan work, so it is **not** carried as `recoveredPlan`:

- **Which snapshot reaches the planner.** Every turn stores a snapshot with no work (`{request, message, context}`), and
  the next turn receives that latest one as `prior` / `recoveredPlan`. So after an advisory plan and two other answers,
  `recoveredPlan` is the most recent answer.
- **Where the plan text is.** It reaches the model only through history: the last 8 messages (4 turns), each cut at
  12,000 characters (`modelHistory`).
- **What this means.**
  - "From the plan above", asked within 3 later turns, can be grounded from history.
  - Asked after 4 or more later turns, the plan is no longer in the model's input. The model can only say it does not
    have it, and that depends on the P2.2 instruction (unverified).
- **Not changed here.** Keeping advisory plans as retrievable plan context would be a new memory mechanism, which the
  brief excludes. This is a known limit.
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
| **`a7967864`** | 17 Dec | **49,052** | **17,725** |

- **This branch:** instructions +1,187 characters (+2.5 %); reader contracts +60.
- **Per-turn input:** `now` grows from about 24 to about 150 characters.
- **Since 14 December:** instructions +3,378 (+7.4 %); reader contracts +1,587 (+9.8 %). The reader catalog actually
  sent is filtered by module and switches, so its growth per business is at most this.

**Caching.** No cache hit is assumed. Measured at deploy `fd1d81fa` (§12):
- 21.4 % of input was cached;
- a conversation's first turn cached 9,554 tokens, less than the instructions alone;
- later turns cached 19–29 K.

Any instruction change starts a new prefix. Whether the new prefix is cached as often must be measured again after
deploy (validation case V11), not assumed.

## 11. Coordination with Progressive Verified Data (`research/full-progressive-rendering`, 2fc8451f)

**Their plan.** One hook in `service.ts` `runSearch`, after `collectDatasets` (feasibility §7.7, §13).

**What this branch does to that file.**
- It does not touch `runSearch`, `collectDatasets`, `searchContext`, `finish` or the SSE protocol.
- It adds 2 imports and `plannerClock` (+15 lines above `askModel`), so their line references (`runSearch :896`,
  `finish :644`, …) shift by about +15 after integration.

**Points for that workstream.**
1. **Discovery support datasets** become lower bounds (§5 open gap). If datasets are shown progressively, the
   `exact` flag must reach them, or a lower bound appears as an exact bar during the turn.
2. **A turn that ends in `automation_plan`** (a P1.1 misroute) has read datasets the final answer discards. Shown
   progressively, they would appear and then vanish with no answer citing them. Their framing ("evidence in the
   progress area") fits, but this case should be in their acceptance.
3. **`now` in the planner input** is now an object. A hook that logs or hashes planner input should treat it as such
   (the characterization test already deletes it before hashing).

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

**Fails the release.**
- V1/V2 still produce an action plan.
- V3/V4 no longer produce the plan or preview.
- V6 attributes outside advice to the plan.
- V8 shows a UTC date.
- V9 shows 10.
- Any V11 billing anomaly.

**A model-compliance problem, not a code defect.** V5 or a single V6 miss. Record it and repeat it once before
judging.
