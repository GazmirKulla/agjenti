# Full progressive response rendering: architecture and feasibility

Date: 2026-12-17 · Baseline: `main` **fd1d81fa** (`fd1d81fa28881bfe94a5c56ddc42ed4e41465790`), clean.
Worktree: `.claude/worktrees/full-progressive-rendering`, branch `research/full-progressive-rendering` (local, not committed,
not pushed). Scope: research only. No application code, prompt, model budget, dependency, feature flag, migration or
production system was touched. No model call was made. The only new file is this report.

**Evidence classes.** **VERIFIED**: read in the code at the baseline commit, or stated in a saved production log.
**INFERRED**: follows from verified code or data, but was not executed or measured directly. **PROPOSAL**: a design
recommendation. **UNKNOWN**: no evidence available to me.

**Sources of measurement.** The only production numbers used are the owner's saved container logs in
`/Users/miqail/repos/agjenti-untracked-backup-20261216/`: `timing-20261216-pre-rollout.log` (4 JSON turns) and
`runtime-log-20261217-zana-eval.log` (9 streamed turns, Zana Store, 2026-12-16 23:24 UTC onward). That makes **13 turns in
one business**. Every figure derived from them is a small-sample estimate, not a production distribution. The fitting
script is in the scratchpad (`/private/tmp/claude-501/s/278300076097/scratchpad/fit.py`) and is not part of the repository.

> **Decision addendum (2026-12-17).** The owner accepted this report as the baseline and asked for six refinements. They are in **Part 2** (§A1–§A8). The owner's decisions on Part 2 are recorded in **Part 3**, and the implementation-ready Stage 1 specification is `progressive-verified-data-stage1-spec.md`. Later parts win over earlier ones. In particular, it replaces the "cards disappear at the end" proposal of §7.6 and §13.

> **Independence disclosure.** One reviewer did this in one session. No second agent or person checked it.

---

## 1. Executive summary

**Short answer.** Full progressive rendering in the ChatGPT or Claude sense, with text streaming, components and actions
arriving piece by piece, is **not realistic now** without changing the shared AI metering and re-opening the response
contract. A smaller step **is realistic** with the architecture already in production: **Progressive Verified Data**.
It shows server-built, schema-validated datasets from completed reads while later model calls are still running. It
needs no extra model call and no change to `src/lib/ai/**`. It reuses the deployed status stream, the reader datasets
and the existing surface validator.

The eight questions:

1. **Is full progressive rendering realistic?** Partly. Statuses are already in production (`ASSISTANT_STREAM=on` since 2026-12-17, per the deployment workstream; addendum §A6). Verified data
   can be added on the same transport. Streaming the answer text is technically possible, but it is blocked by the shared
   metering (`usage.ts:72–77` records zero tokens for a streamed response). It is also unsafe for any turn that offers a
   presentation, because a narrative written *after* `message` can replace it (`service.ts:650–666`). Progressive
   model-composed surfaces remain unsafe (§9).
2. **How much infrastructure exists?** Most of what Progressive Verified Data needs:
   - the SSE transport, writer and decoder (`stream-protocol.ts`);
   - the "opened at `begun`, exactly one terminal" lifecycle (`stream-response.ts`);
   - the admin rollout switch (`stream-policy.ts`);
   - the client reader (`stream-reader.ts`), which already ignores unknown event types (`stream-protocol.ts:156–157`, `:218–219`);
   - server-built datasets with stable ids (`readers.ts:468`, `analytics/result.ts:98`);
   - a model-free component builder (`composition.ts:183` `defaultComponent`);
   - a tenant-checking validator (`validate.ts:128` `readSurface`);
   - a renderer (`PresentationSurface`).

   About 80% of the slice is reuse (§16).
3. **What can be done without touching shared AI infrastructure?** Statuses (done), Progressive Verified Data, server
   Stop for read-only turns, and taking the title call off the critical path. Native text streaming cannot (§8.2).
4. **What can be done without extra model calls?** Everything recommended here. Only Option D (separate synthesis) adds
   calls, and it is rejected (§10).
5. **What remains blocked, and why?**
   - Text streaming: shared metering; retraction on repair, refusal or a length check; and narrative replacement.
   - Progressive model-composed GenUI: whole-surface validation, `completeParts`, citation numbering and the
     narrative rule.
   - Actionable components: they must be signed and persisted first.
6. **The smallest meaningful improvement.** A new pre-terminal `data` event carrying one validated, display-only
   mini-surface per completed **analytics** reading (every currency part together). It is shown only to admins, only
   when the business's composed answers are on, and it is replaced by the durable answer at the terminal event (§13).
   - It reaches the screen at an estimated **22–41%** of total turn time on multi-read turns. Today the first content
     arrives at 100%.
   - It adds no model call and no change to billing or persistence.
7. **Should Progressive Verified Data come before token streaming?** **Yes.** It helps the slow, multi-read turns. For
   those, the fit in §5 puts the first verified data 60–78% earlier than the answer. It needs no shared change. Token
   streaming would mainly help 0-read turns. Those are already the short ones (4.7–7.6 s in the sample), and the
   estimated gain there is 1.2–2.3 s.
8. **Is the previous roadmap still valid?** Mostly yes. Phase 0, M1 and M2 hold. Stop (Phase 2) is unchanged. One
   revision, made explicitly and not silently:
   - The earlier **"D: progressive GenUI NO-GO"** is split in two:
     - *model-composed* progressive surfaces stay **NO-GO**;
     - *server-built verified data* becomes a **CONDITIONAL GO**.
   - The earlier reason ("data is ready in ms, then waits for the final model call") was incomplete. The data from read
     *k* waits for **every** later model call, not only the final one (§5).
   - The change needs the owner to amend the frozen M0 rule "pre-terminal payloads are built only from codes"
     (`progressive-streaming-m0-contract.md:65`).
   - **Phase 3 (text streaming) stays NO-GO.** Its reopening criteria are now explicit (§8.4).

**Unexpected finding (actual latency, not perception).** On the first turn of a new conversation, the conversation-title
model call runs **serially** between the planner and the stored answer (`persistence.ts:197–198`). In the sample it took
**1.5–3.2 s**: 42% of one 7.6 s turn. Moving it off the critical path is the cheapest real latency gain found. It is
outside streaming (§14, stage T).

---

## 2. Baseline and reconciliation of earlier documents

| # | Earlier statement (source) | Status at fd1d81fa | Evidence |
|---|---|---|---|
| R1 | M1 server stream and M2 client are in production; `ASSISTANT_STREAM=on` for every owner, as the deployment workstream reports (2026-12-17; not checked by this study). The checkpoint still said admins | **VERIFIED in code**: `route.ts:119–136`, `stream-reader.ts`, `panel.tsx:337–354`, `:815–817`; deployment state per the checkpoint, not re-checked | code |
| R2 | Gate 3 (real panel turns as admin) open (checkpoint §8) | **Partly superseded.** The Zana evaluation log has 9 real streamed turns, each with `"stream":"completed"`, one `billing` phase (`n:1`) and real planner and reader phases. Server-side evidence of real streamed turns therefore exists. Panel rendering and disconnect recovery are still unrecorded | `runtime-log-20261217-zana-eval.log` |
| R3 | Capability report: streaming "M1 local, off; panel does not show it" | **Stale**: `capabilities.ts:314` describes the state before 16 Dec 17:51 UTC. AGENTS.md requires the next implementation change to correct it. Not changed here (research only) | `src/lib/agent-report/capabilities.ts:314` |
| R4 | "Readers ≈140 ms; data is ready in ms, then waits for the model's single final answer" (feasibility §3, verification §19 D) | **Refined.** Reads are fast (60–611 ms per turn in the sample). But a read completes after model call *k*, and the answer follows calls *k+1…n*. On multi-read turns the first read lands at an estimated 22–41% of the turn (§5) | `service.ts:1145–1157`; log |
| R5 | B4 "reasoning vs output share unknown" (verification §17) | **Partly answered.** `reasoning_tokens` is now logged (`service.ts:582`). In the sample, reasoning is 20–64% of output tokens. A fit estimates visible-output generation at 15–36% of turn time, summed over **all** calls (§5). The final call's own share cannot be separated from per-turn sums | log, §5 |
| R6 | Narrative persistence defect (replace a long message with short prose) | **Fixed on main** by `3ce3364a`: a narrative replaces the message only when its prose is longer (`service.ts:658–666`). Only the docs commit `c98f2c9a` of that branch is unmerged | `git log` |
| R7 | Stop (Phase 2) | **Not implemented**: only the protocol types exist (`stream-protocol.ts:224–241`) | grep |
| R8 | "No status before `begin`; codes only before the terminal" (M0 §3, phase0 §14) | **VERIFIED, holds**: `stream-status.ts:35–56`, `stream-protocol.ts:45–50` | code |
| R9 | Timing gaps G1–G3 (checkpoint §7) | **Still open.** Turn `606458fd` has `otherMs` 8,213 ms next to a logged `workflow_semantic_review_failed`, consistent with an untimed model review (INFERRED) | log |
| R10 | Title call happens after `run` (verification §6 #25) | **Now measured**: 1,494–3,183 ms on the 3 sampled first turns, serially before `finish` | log, `persistence.ts:197–199` |

---

## 3. Current architecture (as deployed; status streaming on for every owner)

```mermaid
flowchart TD
  P["panel.tsx request() :337<br/>postAnswer: Accept text/event-stream for plan+JSON"] -->|POST| R
  R["route.ts handlePOST :78 · meteredRoute ALS {business}<br/>auth → requireBusinessAccess → profile → readJson<br/>streamEligible(ASSISTANT_STREAM, admin, Accept, body) :119"] -->|eligible| S
  R -->|otherwise| J["json(answerAssistantRequest) :137"]
  S["answerAsStream (stream-response.ts)<br/>observedTiming decorator → status on phase start"] --> Q
  Q["request.ts answerMessage → assertAllowance → planMessage<br/>counted(planInConversation) :122"] --> T
  T["persistence.ts persistedTurn :151<br/>begin (idempotent, 'begun' opens the stream) :163"] --> PR
  PR["service.ts planRequest :1074<br/>context · assistantDisplay (surfaces switch) :1093"] --> L{{"planAttempts ≤5 :1145"}}
  L --> AM["askModel :523 · responses.create non-streaming<br/>strict json_schema business_action"]
  AM --> HP["handleProposal :1061 · markPossibleEffect unless search/plain clarify"]
  HP -->|search| RS["runSearch :896 → runReader (readers.ts:462)<br/>facts → model · datasets → planning.readers (never to model)"] --> L
  HP -->|clarify| FIN["finish :644 → composeReply → composedSurface<br/>narrative rule · applyCitations · currencyParts · formatOwnerReply"]
  HP -->|change| PC["prepareChange → signed ticket/form · configuration execute (writes)"]
  FIN --> T2["title* :197 → finish write → readConversation"]
  PC --> T2
  T2 --> B["consume_assistant_reply (once per request)"]
  B --> D["done {today's JSON body} → panel settle → archive.accept"]
  AM -. meteredFetch: usage from JSON body only .-> U[(record_ai_usage)]
  S -. status codes .-> P
```
`*` = an additional model call. No event before `done` carries anything except a stage code (`stream-protocol.ts:32–50`).

---

## 4. Verified response lifecycle

"Available" is when the information exists in server memory. "Validated" is when the server has checked it. "Safe to
display" is the earliest moment showing it cannot later be contradicted, unsaid or acted upon without the server's
durable record.

| # | Stage | Files and functions | Available | Validated | Safe to display |
|---|---|---|---|---|---|
| 1 | Authorization, tenant | `route.ts:93–97` `getRequestUser`, `requireBusinessAccess` | t≈50–120 ms | same | n/a (no content) |
| 2 | Stream eligibility | `stream-policy.ts:37–46` | after body | same | n/a |
| 3 | Allowance, switches, materials | `request.ts:139–143`, `:203` | — | — | n/a; a refusal is a JSON answer |
| 4 | Durable request | `persistence.ts:163` `begin` → `begun` (D1) | t≈0.1–0.2 s | DB RPC, idempotent on `requestId` | **status `begun`**, now |
| 5 | Pre-planner model calls | `request.ts:217` chart, `:222` relation (1.2–1.9 s in sample), `:223` prior plan | — | — | status only |
| 6 | Context | `service.ts:1088` `readPlanning`, `:1093` `assistantDisplay` (surfaces, switches, time zone) | +60–140 ms | server reads | status only |
| 7 | Planner call *k* | `askModel :523–612`; non-streaming, 45 s, 0 retries | at the end of the call | `JSON.parse` + `readProposal` (`model.ts`) + `shownWithinLimit` (`:590`); on failure `repairProposal` → RETRY | **never** for non-final attempts; their `message` is not an answer |
| 8 | Search proposal | `runSearch :896–953`: identity, limit, `readerArgs` contract | after call *k* | contract-checked args | status `search` (exists) |
| 9 | Read | `runReader readers.ts:462–488`: module, owner or operation authorization, `fit` (evidence budget), `collectDatasets` only when facts reached the model (`:468`) | +60–611 ms | Zod `DatasetSchema` per dataset (`reader-datasets.ts:248`); provenance includes `businessId`, `partial`, `evidence`; analytics currency parts enter together or not at all (`:249–256`) | **datasets: final for their own query** once `runReader` returns. They are never revised later in the turn (append-only `planning.readers.datasets`). Exceptions: operational-search tables (`planning.resultBlocks`), which are **overwritten** by the next search (`service.ts:932`), and `calculation`/`form` shapes, which are interactive |
| 10 | Further attempts | `planAttempts :1145–1157` | — | — | earlier datasets unaffected; their *interpretation* may change |
| 11 | Final proposal | `askModel` → `handleProposal`: action `clarify` | end of the final call | as 7 | not yet: the narrative decision and citation numbering follow |
| 12 | Composition | `composeReply :722` → `composedSurface composition.ts:249` (contract, `normalizeLayout`, `completeParts`, `finishSurface`, `readSurface`) | +ms | whole surface | only as part of the final answer |
| 13 | Narrative and citations | `finish :644–693`: evidence rule `:653–655`, length rule `:664–666`, `narrativeFits :672`, `applyCitations citations.ts:31` (numbering in reading order, prose first) | +ms | yes | final answer only |
| 14 | Proposals, forms, tickets, calculations | `prepareChange :1025`, `offeredForm :993`, `signedCalculations :700`; configuration **execution inside the plan turn** (`:795`) | end of planning | signed; effects possible | **only at `done`, after `finish` stored the turn** |
| 15 | Title | `persistence.ts:197–198` (model, only when `title_generated === false`) | +1.5–3.2 s | — | n/a |
| 16 | Persistence | `persistence.ts:199–214` `finish` write + `readConversation` | +30–75 ms | DB, `char_length ≤ 12000`, blocks re-validated | **durable answer** |
| 17 | Billing | `request.ts:122–128` `counted` → `consume_assistant_reply` | +5–13 ms | once per request (Phase 0) | — |
| 18 | Transport | `stream-response.ts:63–79` `done`/`error`, exactly once | — | — | **answer shown** (`panel.tsx:352` `archive.accept`) |
| 19 | Disconnect and history | no code reads `request.signal`; `history.tsx` realtime re-read; `settle` → `interrupted` → history | — | — | history is the truth |

**Availability versus finality, in one sentence.** A reader's dataset is *final* as soon as `runReader` returns. The
model's words are final only after the last attempt, the narrative rule and citation numbering. An action is final only
after it is signed and the turn is stored.

---

## 5. Where the time goes in the 13 saved turns (INFERRED from VERIFIED log lines)

| request | total ms | planner ms (calls) | reads | pre-planner ms | title ms | output / reasoning tok | est. first data |
|---|---:|---:|---:|---:|---:|---:|---:|
| 9d48e7dc | 7,580 | 4,055 (1) | 0 | 207 | **3,183** | 201 / 41 | — |
| def70bd6 | 7,096 | 4,793 (2) | 1 | 2,158 | 0 | 361 / 102 | 4,555 (64%) |
| b7f99f06 | 4,692 | 3,135 (1) | 0 | 1,473 | 0 | 323 / 88 | — |
| d5138aed | 6,366 | 4,812 (1) | 0 | 1,462 | 0 | 450 / 131 | — |
| f0f22491 | 29,508 | 27,569 (3) | 1 | 172 | 1,494 | 2,618 / 1,312 | 9,361 (32%) |
| d0cb7aa9 | 16,511 | 13,974 (4) | 3 | 324 | 1,706 | 1,233 / 554 | 3,817 (23%) |
| 296fb9b2 | 16,238 | 14,139 (3) | 2 | 1,762 | 0 | 1,410 / 820 | 6,475 (40%) |
| 1b411e67 | 17,172 | 14,772 (3) | 2 | 1,832 | 0 | 1,589 / 752 | 6,756 (39%) |
| 606458fd | 43,039 | 32,700 (4) | 3 | 1,477 | 0 | 3,601 / 1,455 | 9,652 (22%) |
| da25e156 | 12,299 | 10,351 (3) | 2 | 1,575 | 0 | 1,034 / 445 | 5,026 (41%) |
| 1e1ce4b5 | 19,148 | 17,007 (4) | 3 | 1,611 | 0 | 1,708 / 833 | 5,862 (31%) |
| 09766660 | 25,313 | 22,999 (4) | 2 | 1,828 | 0 | 2,213 / 1,401 | 7,578 (30%) |
| 8ac089f9 | 15,257 | 13,282 (3) | 2 | 1,443 | 0 | 1,225 / 718 | 5,870 (38%) |

How the table was built:
- **Pre-planner** is the sum of auth, profile, body, allowance, switches, materials, begin, relation, prior_plan and
  context.
- **Estimated first data** = pre-planner + one *average* planner call. The first read can only follow the first call.
  The per-call split is not logged, so this is an estimate.
- **Fit** (least squares over the 13 turns): planner ms ≈ 598 × calls + 7.3 × visible output tokens + 10.7 × reasoning
  tokens. The largest residual is 2.3 s.
  - On this fit, visible-output generation, summed over all calls, is **15–36%** of the turn.
  - That is an **upper bound** on what native text streaming could move earlier. Only the final call's `message` is
    shown, and earlier calls write search proposals.

What follows (INFERRED, n = 13, one business, one evaluation session):
- **Model calls are 54–93% of the server time.** Reads are 0.4–3%.
- **On multi-read turns, verified data could appear 60–78% before the answer** (for example 3.8 s instead of 16.5 s for
  `d0cb7aa9`). That is the largest available perceived gain, and it needs no model change.
- **On 0-read turns (3 of 13), there is no data to show.** Only text streaming would help. The estimated visible
  generation there is 1.2–2.3 s, on turns of 4.7–7.6 s.
- **The title call delays every first answer by 1.5–3.2 s.** This is actual latency.
- **Presentation outcomes in the 9 Zana turns:** composed 3, declined 4, rejected 1, none 1. In about 6 of 9 turns
  that offered datasets, the final answer would **not** show the cards that progressive data showed. This is a central
  design constraint (§7.6).

---

## 6. Information availability and finality matrix

| Information | Earliest availability | Final when | Can a later step invalidate it? | Safe to show early? |
|---|---|---|---|---|
| Stage statuses | phase start | immediately (a fact about execution) | no | **yes** (in production) |
| Analytics dataset (scalar, series, distribution, records), with all its currency parts | end of `runReader` | immediately, for its own query and period | **no** (append-only, deterministic id `an_<sha256>`) | **yes, as "read so far"**, not as "the answer" |
| Entity datasets (order, product or customer detail, readiness, workflow) | end of `runReader` | immediately | no | yes (stage 2), with evidence labels |
| Discovery and follow-up distributions (`ai_interpretation` evidence) | end of `runReader` | immediately | no | yes only with the evidence label the renderer already shows (stage 2) |
| Operational-search table (`resultBlocks`) | end of `searchContext` | **no**: overwritten by the next search (`service.ts:932`) | **yes** | **no** |
| Operational-search entity collection (`searchDatasets`) | end of the search | yes (appended at `:934–937`) | no | stage 2 candidate |
| Calculation dataset (calculator) | end of `runReader` | needs signing at `finish` (`:700`) | — | **no** (interactive) |
| Form, ticket, preview, choices, configuration result | `prepareChange` / `finish` | after durable `finish` | — | **no, never before `done`** |
| `message` of a non-final attempt | end of that call | never | it is not an answer | **never** |
| `message` of the final attempt | while the final call streams (if streamed) | after `readProposal`, `shownWithinLimit`, the narrative rule and `applyCitations` | **yes**: repair, refusal, length check, narrative replacement | **only for turns with no presentation offer**, and only provisionally (§8) |
| Composed surface | after `composedSurface` | after `finish` | — | final answer only |
| Citation numbers | `applyCitations` | after `finish` (prose first, then message) | yes, until then | **never before `done`**; source labels without numbers are fine |
| Usage, tokens | per completed call | after the turn | — | never shown |
| Billing | after `finish` | once per request | — | never shown |

---

## 7. Progressive Verified Data

### 7.1 Which readers return independently validated data (VERIFIED)
Readers that produce datasets (`readers.ts:376`, `reader-datasets.ts:230–233`):
- `analytics`: its own `datasets`, built by `runAnalytics`, with ids from `datasetId` (`analytics/result.ts:98`, `:239`).
- `order_detail`, `follow_up`, `discovery`, `product_detail`, `customer_detail`, `workflow`, `readiness`: through
  `BUILDERS`.
- `calculation`: a calculation shape, excluded.
- `fulfillment`, `experience`, `lessons`, `readings`, `outcomes`: facts only, no dataset builder (INFERRED from
  `BUILDERS`).

Every dataset:
- passes `DatasetSchema` (`reader-datasets.ts:248`);
- carries `provenance { reader, businessId, generatedAt, timezone, partial, evidence? }` (`protocol.ts:43–56`);
- enters the offer **only when its facts reached the model** (`readers.ts:467–468`), so nothing shown says more than
  the evidence.

### 7.2 Relevance before planning completes
- **The reader and its arguments come from the model.** What the server checks is the contract
  (`readerArgs readers.ts:448`), not relevance.
- **A dataset is true for its own query.** Its label names the metric and the counted period, for example
  `countedPeriodLabel`, `readers.ts:331`. It is **not** guaranteed to be what the final answer is about.
- **Refused searches never produce data.** Repeated, limit-exceeded, contract-refused and `invalid_input` searches all
  return RETRY before or instead of a read (`service.ts:900–931`).
- **So provisional data must be presented as "read for this request so far"**, never as an answer. That is UI text,
  allowed by AGENTS.md.

### 7.3 Can later attempts invalidate it?
- **The dataset: no.** `planning.readers.datasets` only gains keys (`reader-datasets.ts:251–256`, `service.ts:934–937`).
  The evidence budget is decided at read time (`fit`, `readers.ts:511–529`).
- **Its use: yes.** The final answer may not bind it, may reinterpret it, or the turn may fail (repairs exhausted, model
  error, a 45 s timeout), in which case it ends as `read_failed`.

### 7.4 Can existing builders consume reader results independently? (VERIFIED)
Yes, with no model:
- `defaultComponent(id, data, dataset)` (`composition.ts:183–194`) maps every shape to its one whole primitive: scalar →
  metric, series → line chart, distribution → status, records → table.
- `composedSurface` already uses it for its fallback layout (`:261–268`).
- A mini-surface `{ type: "surface", version: 2, root, components: [stack, …defaultComponents], data }` validated by
  `readSurface(surface, businessId)` (`validate.ts:128`, with a per-dataset tenant check) is exactly the object the panel
  already renders (`message-blocks.tsx:53` `PresentationSurface`).

This is **not** a second validation path.

### 7.5 Coverage, exclusions, currency and evidence
- **Currency.** An analytics reading's currency parts enter the offer together or not at all (`reader-datasets.ts:249–257`).
  One provisional unit per reading must carry all its parts. That is the same rule `completeParts` enforces
  (`composition.ts:205`).
- **Partial data.** `provenance.partial`, and the reasons on `built.reasons`, travel with the dataset. The renderer
  shows its partial notice.
- **Evidence.** `ai_interpretation` and `declared` datasets are named by the renderer (`protocol.ts:39–41`). Stage 1
  limits itself to `verified` analytics.
- **Exclusions:**
  - `calculation` and `form` shapes;
  - operational-search tables (overwritten);
  - any dataset while the business's composed answers are off (`planning.surfaces`, `service.ts:1094`). The final
    answer would not show datasets then, so neither may the progress.

### 7.6 Identity, duplicates and reconciliation
- **Stable id.** Analytics ids are content hashes of business, arguments, period and currency. The same reading gives
  the same id, and the unit id is the sorted list of its dataset ids. The client deduplicates by unit id. There is no
  duplicate rendering on a repeated event.
- **Reconciliation (PROPOSAL): append-only during the turn, then one atomic replacement at the terminal event.**
  - The provisional area is cleared when `done`, `error`, `interrupted` or Stop arrives (the same moments the status
    label is cleared today, `panel.tsx:361–370`).
  - The durable answer from `archive.accept` is then the only thing shown.
  - No `update` or `revise` event is needed, because datasets are immutable within a turn.
- **Why not keep provisional cards under the answer?** They are not stored. A refresh would show a different screen
  than the one the owner saw. That is the "stored text is exactly what the owner sees" principle from the narrative
  persistence work (`service.ts:680–684`), which this must not break.
- **Consequence.** In about 6 of 9 sampled offered turns, the cards disappear when the answer arrives (§5). This is the
  main UX question for the owner (§17 Q1). The recommended framing is **evidence in the progress area** (like a step
  log), not "answer components", so their disappearance reads as the step log closing.

### 7.7 Model calls, SSE extension, shared infrastructure
- **No additional model call (VERIFIED).** Datasets already exist and are never sent to a model.
- **The SSE protocol extends additively.** Deployed decoders drop unknown event types and keep reading
  (`stream-protocol.ts:157`, `:218–219`). A new `data` event can stay protocol v1, and old clients simply do not show it.
- **`src/lib/ai/**`, `src/lib/conversations/**` and `src/lib/orchestration/**` stay untouched.**
- **Carrier.** The sink travels explicitly on `access.session` (rule R1), never in AsyncLocalStorage, exactly as
  `session.timing` does (`turn-timing.ts:113–120`).
- **One hook in `service.ts` `runSearch`, after `collectDatasets`, is required.** `service.ts` is owned by the parallel
  reliability workstream (checkpoint §7), so this needs their agreement. The timing decorator cannot carry it: `measure`
  sees the reader's model-facing result, not `planning.readers.datasets`.

### 7.8 Smallest safe vertical slice
See §13.

---

## 8. Real token streaming

### 8.1 The four meanings of "streaming text"

| | What | Real progress? | Verdict |
|---|---|---|---|
| A | Typewriter animation of a completed `done.message` | **No.** It delays text that is already complete | **Rejected** (as the brief requires) |
| B | True provider token streaming of the final `message` | Yes | blocked (§8.2) |
| C | Validated semantic sections (narrative blocks) | Only with B underneath. Without provider streaming, every section exists only after the final call, so emitting them one by one is A in disguise | **Rejected standalone** |
| D | A separate final synthesis call that streams free text | Yes, but adds one call | **Rejected** (§10, Option D) |

### 8.2 What true streaming would require (VERIFIED unless marked)
- **Provider.** SDK 7.27.0 supports streamed Responses with a strict `json_schema`: `response.output_text.delta`,
  `response.refusal.delta`, `response.completed` (with usage), `response.incomplete` and `response.failed`
  (`node_modules/openai/resources/responses/responses.d.ts:1707`, `:2488`, `:3321`, `:5994`, `:6740`; read in the main
  checkout).
- **Metering (the blocking issue).** `record` reads usage only from an `application/json` body and otherwise cancels
  the clone (`usage.ts:72–77`). A streamed planner call would be stored as **0 tokens, model `unknown`**.
  - Fixing it means parsing SSE `response.completed` in the **shared** `meteredFetch`.
  - That fetch meters every OpenAI call of the platform, including the customer agent.
  - The change is platform-wide and needs parity tests over all consumers.
- **Schema order.** The order is `planRelation, automation, choices, action, id, message, changes, presentation`
  (`model.ts:108–118`). `action` and `automation` are known before `message` starts, so non-final attempts (search,
  workflow, operation) can be suppressed with certainty.
- **Retraction cases** (text already shown that must disappear):
  - `readProposal` fails (contract) → RETRY (`service.ts:598–605`);
  - `shownWithinLimit` fails after quote expansion (`:590`, `:620–625`);
  - `response.status !== "completed"` (incomplete or `max_output_tokens`) (`:583–586`);
  - a refusal;
  - a model timeout.

  Each needs a `draft_reset` event. The panel would show text and then remove it. These cases are rare but real: 2 of
  the 9 sampled turns had a proposal repair.
- **Narrative replacement (new blocker since 3ce3364a).** When datasets are offered, the final call writes `message`
  and *then* `presentation`. `finish` may then show the narrative instead of the message when its prose is longer
  (`service.ts:664–666`), or keep the message (evidence rule `:653–655`). Streamed `message` text could therefore be
  **replaced** under the reader. That is the defect class the narrative work removed. **Streaming is only safe when no
  presentation is offered**: the schema then has no `presentation` field (`model.ts:117`).
- **Citations.** With no prose, numbering follows the message's own order, and the marker set is fixed when the final
  call starts. An incremental `applyCitations` would hold back an unfinished `[` and drop unknown markers.
  - Quote markers expand to customer text, which is why the shown-length check exists.
  - A streamed draft could exceed what the final answer keeps.
- **Disconnect and cancellation.** The SDK `signal` exists, but disconnect must not cancel (M0, D1). Usage of an aborted
  stream is partial or unknown: the same B5 caveat as Stop.

### 8.3 How to never show text from a rejected attempt (PROPOSAL, if B is ever built)
Five rules:
1. Stream only when `action === "clarify"`, `automation === null` and no presentation was offered. All three are known
   before the first byte of `message`.
2. Every draft carries its attempt number.
3. `draft_reset {attempt}` is sent on any RETRY, refusal, incomplete or thrown error.
4. `done.result.message` is authoritative and replaces the draft byte for byte.
5. Nothing is stored from the draft: `persistedTurn` stores only the `run` result, as today.

### 8.4 Phase 3 NO-GO revisited

| Original blocker | Status |
|---|---|
| B4 unknown benefit | **Partly answered**: upper bound 15–36% of turn time, summed over all calls. For the turns where B applies (no offer, mostly 0 reads) that is ≈1.2–2.3 s earlier text on 4.7–7.6 s turns. The real gain is the final call only; to log it, add a code-only `finalOutputMs` (time-to-first-delta would need streaming itself) |
| Shared metering change | **Unchanged** (`usage.ts:72–77`) |
| Retraction on repair | **Unchanged**, plus the shown-length check |
| Narrative replacement | **New**: restricts B to no-offer turns |

**Verdict: NO-GO stays.** Reopen only when all of these hold:
- (a) Progressive Verified Data has run in production for at least 2 weeks;
- (b) at least 2 weeks of timing data (persisted, §15) show that no-offer turns are a material share of traffic, with a
  p50 estimated first-text gain of at least 1.5 s;
- (c) the owner approves an additive, parity-tested streamed-usage branch in `usage.ts`;
- (d) the title call is already off the critical path (§14 T). Otherwise the title wait would dominate first turns
  anyway.

---

## 9. Progressive Generative UI

| Component | Early emission? | Reason (VERIFIED) |
|---|---|---|
| Metric, chart, status, donut, table, comparison, plot, collection, entity, timeline, diagram **built by the server from one dataset** | **Yes** (as provisional evidence) | `defaultComponent` + `readSurface`; no prose, no citation number, no control |
| The same components **composed by the model** | No | `composedSurface` validates the whole tree, and `completeParts` needs every component (`composition.ts:205–247`) |
| Prose and narrative | No | narrative rule and citations (`service.ts:650–684`) |
| Headings and sections | No | part of the model's layout |
| Evidence and sources block | No numbers before `done` | numbering is fixed by `applyCitations` in reading order (`citations.ts:53–56`) |
| Currency-parts block | Its data is already in the provisional unit (all parts together) | the final `currencyPartsBlock` is built at `finish` (`service.ts:715–720`) |
| Controls (`adjust`, sort, filter) | No | they need signed queries (`composeReply :728–731`) |
| Calculator, form | **No** | interactive, signed descriptors (`:700–707`, `:1013`) |
| Confirmation, ticket, preview, choices, configuration outcome | **No, never** | actionable or reporting committed effects; only after durable `finish` |

**Lifecycle (PROPOSAL).** Per unit: *created* (server, validated) → *displayed* (provisional) → *retired* at the
terminal event. There is no update, revision or finalization event, because datasets are immutable within a turn. An
append-only protocol is sufficient **only because** the slice excludes everything mutable (operational tables, prose,
citations, actions). Anything model-authored would make revisions unavoidable. That is why it stays out.

**Narrative preservation check.**
- Provisional units carry no prose and no message, so they cannot cause answer loss, duplicated narrative or
  inconsistent citations.
- The stored reply is unchanged, so `blockReply`, `narrativeFits` and copy stay as they are.
- History equals what remains on screen after the terminal event.

---

## 10. Architecture alternatives

Option names follow the brief. They are unrelated to the A–D letters of earlier reports.

| | **A. Extend SSE with verified reader data** | **B. Stream validated semantic sections** | **C. Native provider streaming** | **D. Separate planning and synthesis** | **E. Hybrid (staged A, then C conditionally)** |
|---|---|---|---|---|---|
| Reused | stream writer, decoder and policy, `answerAsStream`, `observedTiming`, reader datasets, `defaultComponent`, `readSurface`, `PresentationSurface`, panel progress state | as C | `askModel` loop, `readProposal`, `finish`, `applyCitations` | readers, evidence | all of A and C |
| New | `data` event (decoder case), `stream-data.ts` (pure: unit from new dataset ids), `session.stream` sink, one call in `runSearch`, a client provisional area, tracking codes | per-section validator and emitter | streamed `askModel`, JSON string extractor, incremental citations, `draft`/`draft_reset`, a client draft bubble, **a `usage.ts` stream branch** | a new synthesis prompt, a new call, schema split, a second budget | A, then C |
| Boundaries | `stream-*`, `service.ts` (1 hook), `ticket.ts` (`Access.session` type), `route.ts`, `stream-reader.ts`, `panel.tsx`, CSS | presentation contract | **`src/lib/ai/usage.ts` (platform-wide)** | prompts, schema, planner | A, then C |
| Shared AI infra | none | as C | **changed** | new metered call (no code change) | none, until C |
| Customer Agent | none | as C | metering path shared | none | none, until C |
| Perceived latency | first data at ≈22–41% of multi-read turns (est.) | none without C | ≤ visible-gen share, final call only; about 1–2 s on short turns | text sooner after planning, later overall | both |
| Actual latency | = | = | = | **worse**: +1 call (~0.6 s fixed + generation) | = |
| Tokens and cost | 0 | 0 | 0 | **+1 call per turn**: ≈ +24k input tokens on average (sample: 22–36k input per planner call), +25–33% on 3–4-call turns, +50–100% on 1–2-call turns | 0 |
| Persistence and recovery | unchanged; provisional is never stored; history is the truth | — | unchanged; draft never stored | a second artifact to reconcile | unchanged |
| Billing | unchanged (`counted`, once per request) | — | unchanged per message; usage recording changes | more provider cost per message | unchanged |
| Correctness risk | low: immutable, validated, display-only, no prose | high: whole-surface rules | medium: retraction, narrative rule | high: two interpretations of the same evidence | low, then medium |
| Complexity | S–M | L | M–L | L | S–M, then M–L |
| Rollback | env switch (data events off); the client ignores them anyway | — | env switch; the shared metering change stays | revert prompt and schema | per stage |
| **Verdict** | **CONDITIONAL GO** | **NO-GO** | **NO-GO now** (criteria §8.4) | **NO-GO** | **Target** |

---

## 11. Safety invariants and failure scenarios

**Invariants, and how the slice keeps them:**
- **Tenant isolation.** The data comes from `runReader` under the route's `Access` (`readers.ts:491–509`). It is
  validated with `readSurface(…, businessId)`, and the stream is only for an eligible request of the authorized member.
- **Reasoning quality.** No prompt, schema, budget or planner change. Datasets are already off the model input.
- **Evidence and citations.** No citation numbers before `done`. A dataset's own label and provenance only.
- **Coverage and currency.** One unit per reading with every currency part. Partial flags kept.
- **Structured validation.** The same `DatasetSchema` and `readSurface` as stored surfaces.
- **Confirmation.** No actionable shape. `confirm` is never streamed (`stream-policy.ts:37–46`).
- **Billing exactly once.** `counted` is unchanged. Provisional data is never billed separately. A turn that fails
  after showing data is not charged, as today.
- **Durable answer.** `done` is still byte-equal to the JSON body.
- **JSON fallback.** Non-SSE callers are unchanged. The `data` event is ignored by clients that do not know it.
- **Disconnect and refresh.** A disconnect only stops writing (`stream-response.ts:47–51`). History is the truth.
- **Idempotency.** A recovered resend runs no reader, so it emits no data.
- **Customer Agent.** No shared file. No AsyncLocalStorage carrier.
- **No private chain-of-thought.** Only server-built datasets: never model text, search arguments, prompts or reasoning.

| The owner saw provisional data, then… | Server | Panel | Stored | Result |
|---|---|---|---|---|
| the planner repaired its answer | earlier datasets unchanged; more may follow | units stay; the status shows the next step | — | consistent |
| a reader failed | `runReader` returns `unavailable` (`readers.ts:465`): no unit | nothing new | — | consistent |
| the model refused, or repairs ran out | `AssistantError` → `error` event; turn `read_failed` | provisional area cleared; error text and "Pyet përsëri" | `read_failed` | the owner saw verified figures and then an error. The figures were true for their own query; nothing was stored. Acceptable, and disclosed by the "read so far" label |
| the connection dropped | the turn finishes and is stored | `interrupted` after `begun` → area cleared, history re-read | answer | the history shows the answer |
| the owner refreshed | as above | pending notice, then realtime re-read | answer | the provisional data is gone; the answer arrives |
| the server restarted | turn lost, `pending` until superseded | `interrupted` → history | `interrupted` | same as today |
| a duplicate request arrived | `begin` → recovered or 409; no reader runs | no units | — | no double display |
| the final answer contradicted a component | the **values** cannot differ (same immutable dataset). The narrative may interpret differently, or answer about another period | area replaced by the answer | answer | this is the reason for the "read so far" framing and for removing the units at the terminal event |

---

## 12. Recommended target architecture

```mermaid
sequenceDiagram
  participant P as panel
  participant R as route (answerAsStream)
  participant S as planner (service.ts)
  participant X as runReader
  participant D as DB
  P->>R: POST plan, Accept SSE
  R->>D: begin (durable)
  R-->>P: ready, status begun
  R-->>P: status context, model
  S->>X: search (analytics)
  X->>D: read (authorized)
  X-->>S: facts → model · datasets → planning.readers
  S-->>R: session.stream.data(new dataset ids) [validated mini-surface]
  R-->>P: data {unit, surface}  (provisional, "read so far")
  R-->>P: status model (next attempt)
  S->>S: final answer, finish, citations
  R->>D: finish, billing
  R-->>P: done {today's JSON}
  P->>P: clear provisional → archive.accept → durable answer
```

Principles:
- **One execution lifecycle.** `persistedTurn`, `pending_request` and history remain the only truth.
- **Pre-terminal events are a view, never a record.**
- **Pre-terminal payloads:** stage codes, plus **server-built, schema-validated, display-only datasets** of completed
  reads. They never carry model text, citation numbers, controls or actions.
- **Explicit carriers only (R1).**

---

## 13. Minimal safe vertical slice (PROPOSAL)

**Scope.**
- Plan turns that are already streamed (`ASSISTANT_STREAM` eligible). Admins only at first, behind a **separate** env
  switch `ASSISTANT_STREAM_DATA` (off, admins or on; fails closed, the same shape as `stream-policy.ts:16–19`).
- The business has composed answers on (`planning.surfaces`).
- Reader `analytics` only.
- Shapes `scalar`, `series`, `distribution` and `records`. That covers "order totals", "values by currency" and
  "product rankings" in the brief's example.

**Event.**
```
event: data
id: <seq>
data: {"v":1,"unit":"<sorted dataset ids>","surface":{"type":"surface","version":2,"root":"root","components":[…],"data":{…}}}
```

**Server rules.**
1. **Emit only after `runReader` returned and its datasets entered the offer.** The hook compares
   `planning.readers.datasets` keys before and after.
2. **One unit per reading, with all its parts.** Build it with `defaultComponent` for each dataset in a vertical stack,
   then validate with `readSurface(surface, businessId)`. If validation fails, drop the unit and count it.
3. **Never** include prose, headings, `adjust`, `queries`, citation numbers, calculation or form shapes, or
   operational-search tables.
4. **Bounded.** At most `LIMITS.datasets` (8) units per turn, and each unit at most `LIMITS.bytes` (64 KiB).
5. **Never after the terminal event, and never before `begun`.**
6. **The sink never throws and is never awaited,** like the status decorator (`stream-status.ts:37–40`).

**Client rules.**
- **`readAnswer` gains an `onData` callback.** The decoder learns the `data` type; a v1 client without it ignores the
  event.
- **The panel keeps `provisional: Surface[]` beside `progress`.** It deduplicates by unit and re-validates on receipt
  (defense in depth, the same check stored blocks get).
- **Rendering:** a compact, labelled area inside the waiting bubble ("Të dhëna të lexuara deri tani", UI text), using
  `PresentationSurface` and `--ui-*` tokens.
- **It is cleared exactly where the status label is reset:** a new request, `settle`, `stopWaiting`, an interruption.

**Files (expected).**
- New: `src/lib/business-assistant/stream-data.ts` (pure).
- Changed:
  - `stream-protocol.ts`: the event type and the decoder case;
  - `stream-response.ts`: `writer.data`;
  - `route.ts`: the sink on `session`;
  - `ticket.ts`: the `Access.session` type;
  - `service.ts`: **one call in `runSearch`**;
  - `stream-reader.ts`, `panel.tsx`, one CSS rule.
- Bookkeeping: `tracking/capabilities.ts` (new code points of `assistant.stream`), `agent-report/capabilities.ts`
  (correct the stale line, R3).
- Not touched: `src/lib/ai/**`, the customer path, prompts, schema, persistence, billing, migrations.

**Effort.** Small to medium. It is about the size of M2 plus half of M1.

---

## 14. Staged roadmap

| Stage | Verdict | Scope | Depends on | Acceptance | Tests | Production gate | Effort | Risk and rollback |
|---|---|---|---|---|---|---|---|---|
| **0 · Close Gate 3 and Gate 4 of status streaming** | **GO**; Gate 4 (`on`) reported done 2026-12-17; Gate 3 evidence still to be recorded | owner's real panel turns, recorded | — | checkpoint §8 list | existing | panel shows steps; done equals history; one charge; disconnect recovered | owner time | switch `off` |
| **T · Title off the critical path** (not streaming) | **CONDITIONAL GO**: separate approval; `persistence.ts` owned by the reliability workstream; needs a way to write the title after `finish` (whether today's RPC allows a title-only write is **UNKNOWN**; `write_assistant_conversation` may need a variant, i.e. a migration) | first turns answer without waiting 1.5–3.2 s | — | `title` phase absent from first-turn critical path; title stored eventually or `deferred` event | persistence and title tests, `assistant.conversation_title` events | `[assistant.timing]` first-turn `totalMs` drop ≈ title ms | S–M | revert; title stays generated |
| **1 · Progressive Verified Data, analytics** | **CONDITIONAL GO** | §13 | Stage 0 closed; **owner amends M0 §3 rule** ("pre-terminal = codes only") for server-built validated datasets; reliability workstream accepts the 1-line `runSearch` hook | data units are only from fitted reads; all currency parts together; none for recovered or duplicate requests, `confirm`, surfaces off or switch off; `done` byte-equal to JSON; JSON path byte-identical | see §15.1 | admins: a multi-read turn shows the first unit well before `done` (timing line `firstDataMs`); no unit survives the terminal event; history equals screen after reload; one charge | S–M | `ASSISTANT_STREAM_DATA=off` (restart, no build); old clients already ignore the event |
| **2 · More readers** | **CONDITIONAL GO** after 2 weeks of stage 1 | entity readers, operational `searchDatasets` collections, `follow_up`/`discovery` with evidence labels | stage 1 metrics: invalidation and UX accepted by the owner | as stage 1, plus evidence label shown for `ai_interpretation` | per-reader builder parity | same | S | switch |
| **3 · Server Stop for read-only turns** | **CONDITIONAL GO** (unchanged, verification §16 Phase 2) | registry, `mode: "stop"`, `signal` | Stage 0 | F1, F12, F13, F15 | T-STOP-* | as planned | M | switch |
| **4 · Native text streaming, no-offer turns** | **NO-GO** (criteria in §8.4) | §8.2–8.3 | stages 1 and T; owner approval of a shared `usage.ts` change | draft equals the final message; no draft from non-final attempts; `draft_reset` on every failure; usage parity | extractor fuzz; usage parity over all consumers | — | M–L | switch; the metering change stays |
| **5 · Progressive model-composed GenUI, semantic sections, separate synthesis** | **NO-GO** | — | — | — | — | — | L | — |

No earlier decision is overridden silently. The two explicit amendments for the owner are:
1. the M0 "codes only" rule, for stage 1;
2. the re-classification of "progressive GenUI" into model-composed (NO-GO) and server-built verified data
   (CONDITIONAL GO).

---

## 15. Testing and observability

### 15.1 Required deterministic tests for stage 1
- **Protocol:**
  - encode and decode `data`;
  - a v1 decoder without the case ignores it and still completes (an old-client test against today's `read`);
  - oversize unit → dropped, not a broken stream.
- **Server:**
  - a unit only after a read whose facts were fitted (a read beyond the evidence budget emits nothing);
  - multi-currency reading → one unit with every part;
  - surfaces off → none;
  - `calculation`/`form` → none;
  - operational search → none;
  - repeated or limit search → none;
  - recovered resend and 409 duplicate → none;
  - emission never after the terminal event;
  - sink throws → turn unaffected;
  - `readSurface` failure → dropped and counted;
  - `done` byte equality (T-JSON-1 reused);
  - characterization snapshot unchanged.
- **Isolation:**
  - T-ALS-1/3 reused: no AsyncLocalStorage carrier and no `after(fn)` after `begin`;
  - no import from `src/lib/ai/**` in the new module;
  - another business's dataset is rejected by `readSurface`.
- **Client:**
  - units shown in order, deduplicated by unit;
  - cleared on `done`, `error`, `interrupted`, Stop and a new request;
  - the panel's existing tests (`send-attempt`, `resume`, `presentation`, `history-drawer`, `request-context`) unchanged;
  - visual check at desktop and 375 px.

### 15.2 Metrics

Existing telemetry to reuse:
- `[assistant.timing]` (phases, `totalMs`, `stream`);
- `[assistant.planning]` (tokens with reasoning, reads, presentation outcome);
- `capability_events` `assistant.stream`, `assistant.presentation`, `assistant.reader`, `assistant.planning`,
  `assistant.turn`;
- `ai_usage`.

**Gap:** timing lines are lost at each redeploy (checkpoint §3). Before comparing stages, persist a code-only summary
(owner decision). For example, a `durationMs` plus `ref` on `assistant.stream`.

| Indicator | Definition | Source | Perceived or actual |
|---|---|---|---|
| Time to first status | handler start → `begun` written | new `firstStatusMs` in the streamed timing line | perceived |
| Time to first meaningful content | handler start → first `data` or terminal | `firstDataMs` | perceived |
| Time to first verified data | handler start → first `data` | `firstDataMs` | perceived |
| Time to first narrative | handler start → terminal (stage 4: first draft) | `totalMs` | perceived |
| Time to first GenUI component | handler start → first `data` unit | `firstDataMs` | perceived |
| Total response latency | `totalMs` (server); network and render not included | existing | **actual** |
| Streaming completion rate | `assistant.stream completed / (completed + disconnected + failed)` | existing | — |
| Partial response invalidation rate | units shown whose dataset ids are absent from the stored blocks (not bound in the surface, not in the currency-parts block) / units shown | new counts `dataShown`, `dataKept` on the timing line | — |
| Recovery success rate | `interrupted` after `begun` followed by a stored answer for that `request_id` | `assistant.stream` + `assistant_messages` (read-only query) | — |
| Model calls per request | `modelPhases.started`, `planner.completed` | existing | **actual** |
| Tokens and cost | `planner.tokens`; `ai_usage` per business | existing | **actual** |

Perceived improvements (stages 1, 2 and 4) change none of the actual numbers. Stage T is the only stage that should
lower `totalMs`. No improvement, cache rate or cost change is claimed here beyond the estimates in §5.

---

## 16. Existing infrastructure reuse matrix

| Need | Existing | Reuse | Change |
|---|---|---|---|
| Transport, framing, heartbeat, exactly-once terminal | `stream-protocol.ts`, `stream-response.ts` | **reuse** | add the `data` event and `writer.data` |
| Rollout gating | `stream-policy.ts` | **reuse the pattern** | a second switch for data |
| Status source | `observedTiming` (`stream-status.ts`) | **reuse unchanged** | — |
| Explicit carrier | `access.session.timing` pattern (`turn-timing.ts:113–120`) | **extend** | `session.stream` sink |
| Verified data | `planning.readers.datasets` via `collectDatasets` | **reuse unchanged** | one hook in `runSearch` |
| Component building | `defaultComponent` (`composition.ts:183`) | **reuse unchanged** | — |
| Validation and tenant check | `readSurface` (`validate.ts:128`), `DatasetSchema` | **reuse unchanged** | — |
| Currency completeness | parts entering the offer together (`reader-datasets.ts:249–257`) | **reuse** | unit = all parts |
| Rendering | `PresentationSurface`, `InteractionProvider` | **reuse** | a provisional container |
| Client reader and recovery | `readAnswer`, `settle`, `archive`, `stopWaiting` | **reuse** | `onData`; clear on the same events |
| Billing, persistence, idempotency | `counted`, `consume_assistant_reply`, `persistedTurn` | **unchanged** | — |
| Metering | `meteredFetch` | **unchanged** (stages 1–3) | stage 4 only |
| Tracking | `assistant.stream`, `recordCapabilityEvents` | **extend** | codes for data units |

---

## 17. Open questions and blockers

| # | Item | Class | Blocks | Who |
|---|---|---|---|---|
| Q1 | Is it acceptable that provisional data disappears at the terminal event in most offered turns (about 6 of 9 in the sample)? The alternatives are an always-included "data read" block in the stored answer (a contract change, which also fights `MAX_BLOCKS = 4`, `blocks.ts:37`) or not shipping | product decision | stage 1 | owner |
| Q2 | Amend the M0 rule "pre-terminal payloads only from codes" for server-built validated datasets | architecture decision | stage 1 | owner |
| Q3 | The reliability workstream accepts one hook in `service.ts` `runSearch` | coordination | stage 1 | owner, parallel workstream |
| Q4 | Gate 3 client checks (panel rendering, disconnect recovery) still unrecorded | UNVERIFIED | stage 0 | owner |
| Q5 | Does a title-only write exist, or does stage T need a migration? | UNKNOWN | stage T | code read and SQL |
| Q6 | Final-call share of visible output time (the true gain of text streaming) | UNKNOWN (sum-only logs) | stage 4 decision | add a code-only per-call duration to `[assistant.planning]` |
| Q7 | Timing logs are lost at redeploy, so stage comparisons need persisted code-only metrics | VERIFIED gap | measurement of every stage | owner |
| Q8 | Sample representativeness: 13 turns, one business, one session | limitation | the estimates in §5 | — |
| Q9 | A failed turn can show verified figures without a charge | INFERRED, minor | none (the owner's own data, visible elsewhere in the dashboard) | — |
| Q10 | Untimed model work (G1–G3; for example `otherMs` 8.2 s in `606458fd`) | VERIFIED gap | accurate statuses and timing | reliability workstream |
| B1 | Shared metering records 0 tokens for streamed responses | VERIFIED | stage 4 | owner approval of a shared change |
| B2 | Narrative replacement makes `message` streaming unsafe when a presentation is offered | VERIFIED | stage 4 scope | design |
| B3 | Whole-surface validation, `completeParts` and citation numbering | VERIFIED | stage 5 | NO-GO |

---

## 18. Evidence ledger (key claims)

| Claim | Evidence | Class |
|---|---|---|
| Stream branch only for eligible plan turns; JSON otherwise | `route.ts:119–137`; `stream-policy.ts:37–46` | VERIFIED |
| Stream opens at `begun`; one terminal event; disconnect does not stop the turn | `stream-response.ts:41–83` | VERIFIED |
| Unknown event types are ignored by the deployed decoder | `stream-protocol.ts:157`, `:218–219` | VERIFIED |
| Codes-only rule for pre-terminal events | `progressive-streaming-m0-contract.md:65`; `stream-protocol.ts:45–50` | VERIFIED |
| Datasets built only for facts that reached the model | `readers.ts:466–468` | VERIFIED |
| Datasets are append-only; analytics parts together | `reader-datasets.ts:240–260`; `service.ts:934–937` | VERIFIED |
| Operational-search tables are overwritten by the next search | `service.ts:932` | VERIFIED |
| Deterministic analytics dataset ids | `analytics/result.ts:98`, `:239` | VERIFIED |
| Model-free component per dataset | `composition.ts:183–194` | VERIFIED |
| Tenant-checking surface validator | `validate.ts:128–139` | VERIFIED |
| Surfaces switch decides whether datasets are offered | `service.ts:527–529`, `:1093–1094` | VERIFIED |
| Schema order puts `message` before `presentation` | `model.ts:108–118` | VERIFIED |
| Narrative may replace `message` after `presentation` is known | `service.ts:650–666` | VERIFIED |
| Effect marked before any non-read action; config execution in plan turn | `service.ts:1063`, `:795` | VERIFIED |
| Metering ignores non-JSON bodies | `usage.ts:72–77` | VERIFIED |
| SDK supports streamed Responses events | `openai@7.27.0` `responses.d.ts` (main checkout) | VERIFIED |
| Title call is serial before `finish` | `persistence.ts:197–199` | VERIFIED |
| Title 1.5–3.2 s; reads 60–611 ms; planner 54–93% | saved logs | VERIFIED (13 turns) |
| First data at 22–41%; visible generation 15–36% | §5 fit | INFERRED |
| Billing once per request | `request.ts:122–128`; phase0 §0 | VERIFIED (code), tests per phase0 |
| Capability report line stale | `agent-report/capabilities.ts:314` vs checkpoint §8 | VERIFIED |

---

## Decision summary

- **Do first:**
  - close the status-stream gates (stage 0);
  - separately, take the title call off the critical path (stage T, the only *actual* latency gain);
  - then build **Progressive Verified Data for analytics readings** (stage 1). It needs an owner decision on Q1 and Q2
    and the reliability workstream's agreement on Q3.
- **Do not do now:**
  - native text streaming (shared metering, retraction, narrative replacement; reopening criteria in §8.4);
  - progressive model-composed surfaces, semantic sections, a separate synthesis call, typewriter effects;
  - any provisional action or control.
- **Why this is the safest step that is still genuinely progressive:**
  - it shows only immutable, server-built, validated data;
  - it rides the transport already in production;
  - it adds no model call, no shared-infrastructure change and no persisted state;
  - it is removed with one environment variable.

---

# Part 2 · Decision addendum (2026-12-17)

**Baseline:** unchanged, `main` fd1d81fa. Research only: no application code, prompt, migration, flag, deployment or
model call.

**What the owner decided on Part 1:**
- accepted it as the baseline;
- approved the *direction* of pre-terminal verified datasets;
- kept native token streaming as a strategic goal (NO-GO now);
- asked for six refinements, answered below.

**New evidence read for this addendum (all VERIFIED unless marked):**
- `write_assistant_conversation`, latest definition: `supabase/migrations/20261125160000_context_conversation_titles.sql`;
- `semantic-title.ts`;
- the title prompt `prompts/asistenti/titulli-i-bisedes`;
- the realtime trigger `20261123120000_realtime_invalidations.sql:78–88`;
- the streaming lifecycle guard `stream-lifecycle.test.ts`;
- `blocks.ts` `parseBlocks`/`storableBlocks`;
- the collapsed section in `presentation-surface.tsx:363`;
- the M0 contract §2–§3 and §13;
- the uncommitted parallel worktree `fix/assistant-routing-correctness`, read only and not touched.

---

## A1. Provisional component lifecycle (Decision 1)

### A1.1 Facts that decide it
- **The surface protocol already has a collapsible container.**
  - `section` with `heading` and `collapsed` (`protocol.ts:191`).
  - The panel renders it as `<details>`, closed under its heading (`presentation-surface.tsx:363–365`).
  - A surface is stored as **one** message block (JSONB), validated again when read, and shown the same after a
    refresh (`blocks.ts:121–124`).
  - **No new persistence is needed to make data durable.**
- **Block and size limits:**
  - `MAX_BLOCKS = 4`, and `parseBlocks` cuts to 4 **before** it filters (`blocks.ts:37`, `:110–116`).
  - 64 KiB for all blocks (`:42`).
  - Per surface: ≤ 8 datasets, ≤ 48 components, depth ≤ 6, 64 KiB (`protocol.ts:14–23`).
- **Block order in `finish`:** `[rich caption?] + resultBlocks + surface? + currencyParts? + sources?`
  (`service.ts:688–689`, `format-reply.ts:24–35`).
  - `currencyPartsBlock` lists only readings whose parts are **not** bound in the surface (`citations.ts:72–79`).
  - A dataset placed in the surface therefore removes its currency block. It does not add one.
- **Stored text:** a narrative's text form includes its data lines within the 8,000-character data budget
  (`blocks.ts` `narrativeReply`). A non-narrative surface becomes the text appendix (≤ 8,000).
  - Either way it is inside the existing 12,000 bound.
  - That text is what `modelHistory` gives the next turn's model.
- **Section headings count as model words in the text form** (`text.ts:64`). They count toward `narrativeFits`, by a
  few dozen characters, but not toward `narrativeProseLength` (the replace-or-keep rule).
- **Citations are numbered only for prose markers** (`citations.ts:31–65`). Data components carry no markers.

### A1.2 Comparison

| Criterion | A · temporary, removed at terminal | B · collapsible "data read" section, **client only** | **B-durable** · the same section, **built by the server into the stored answer** (stable dataset ids) | C · in-place reconciliation (provisional cards morph into their final positions) |
|---|---|---|---|---|
| Visual continuity | poor: cards vanish (about 6 of 9 sampled offered turns) | good on the live screen | good: the cards the answer uses appear inside it; the others move into one closed section at its end | best in theory |
| Duplicates | none | **yes**: a card bound in the answer also stays in the section, unless the client deduplicates | none: the section holds only datasets **not** bound in the final surface (by id) | none |
| History and refresh | consistent (nothing kept) | **inconsistent**: refresh drops the section | **consistent**: stored, re-validated, identical after a refresh, on mobile and in the native app | consistent only if the final layout is stored, which is B-durable plus animation |
| Persistence | none | none (that is the problem) | none new: one more component group in the existing surface block, or one new surface block | as B-durable |
| Limits | — | — | in stage 1 at most 4 blocks (A1.3); ≤ 8 datasets is already the offer cap; a layout that fails `readSurface` falls back to the unchanged answer | as B-durable |
| Citations | unaffected | unaffected | unaffected: no prose and no markers; Sources unchanged | unaffected |
| Complexity | lowest (client only) | low | low–medium: one pure server function, one call in `finish`, no client logic beyond clearing | high: client geometry and animation across a layout the model chose (grid, sections) |
| Mobile | interrupts | long screen | **shortest**: the extra data is closed by default | animation cost; fragile |
| Intelligence and contract | none | none | **the answer gains a server-added closed section**. The model's composition is untouched, and the next turn's history carries the section's text lines (bounded, measurable) | as B-durable |

### A1.3 Recommendation: **B-durable**
Durability comes from C's identity rule, and the existing collapsed `section` is the container.

**Rule (PROPOSAL).** In `finish`, after the surface decision (narrative rule, `narrativeFits`) and before
`currencyParts`, call a new pure function, `withReadData(surface, offer, eligible, businessId)`:

1. **`eligible`.** The datasets of eligible readers that entered the offer: in stage 1, analytics only, and only those
   whose facts reached the model (`readers.ts:468`). This is **independent of the transport**. The same request answered
   as JSON or as a stream stores the same reply, so `done` stays equal to the JSON body (T-JSON-1).
2. **`unshown`.** `eligible` minus the dataset ids the final surface binds. Every part of a reading goes in together,
   or none of them does.
3. **If `unshown` is empty, there is no change.** Otherwise append
   `{ id: "read_data", type: "section", heading: "Të dhënat e lexuara për këtë kërkesë", collapsed: true, children: [defaultComponent(…) per dataset] }`:
   - to the existing surface: its root is wrapped in a vertical stack if it is not one, and the section goes last;
   - otherwise as a new, **non-narrative** surface, which the panel shows under the message.
4. **Validate the result with `readSurface(…, businessId)`.**
   - If it fails (depth, components, bytes), keep the original answer unchanged and count `read_data:dropped:<code>`.
   - Never when `shortened` (`narrative_too_long`); that answer is already at its limit.
5. **`currencyParts` then sees the section's ids as bound**, so no second currency block appears.

**Block count in stage 1.** At most `rich + surface + sources` = 3. An operational-search table appears only in a turn
that also ran an operational search, which makes 4. A currency block cannot coexist with the section for the same
reading. **A test must pin ≤ 4**, because `parseBlocks` would silently drop the fifth (the Sources block).

**Live transition (client).**
- During the turn, units show in the progress area ("Të dhëna të lexuara deri tani").
- At `done`, the same React update that clears the progress area renders the stored answer, so there is no blank frame.
- The answer then holds the bound cards inline, and the rest under the closed section heading.
- The section stays closed on the live screen too. That matches the refresh, and keeps a long answer short on a phone.

**Costs to measure (INFERRED):**
- The next turns' history text grows by the section's data lines. This is bounded by the existing 8,000 / 12,000 caps.
- Watch `[assistant.planning]` input tokens on follow-up turns.

**Not chosen:**
- **A**, because it interrupts reading.
- **B client-only**, because it breaks history consistency.
- **C**, because its complexity has no benefit over B-durable.

**Turn without a stream.** This decision makes the section part of the **answer** for every request under the data
switch (A4), not only streamed ones. The owner should approve that explicitly (A8, O1).

---

## A2. Exact proposed amendment to the frozen M0 contract (Decision 2)

Not applied. The text below is ready to append to `progressive-streaming-m0-contract.md` as §14 when the owner signs it.

> ## 14. Amendment 2: verified data before the terminal event (proposed 2026-12-17, owner direction approved; not in force)
>
> **14.1 Scope.** Protocol **v1** gains one pre-terminal event type, `data`. The version does not change. §3 already
> requires a v1 reader to ignore unknown event types (`stream-protocol.ts:157`, `:218–219`), so clients built before this
> amendment never show it and still complete on `done`/`error`.
>
> **14.2 Replaces** the §3 bullet "Nothing private or actionable before the end". It now reads:
> Before the terminal event the server sends only:
> (a) `ready` and `status` events built from codes, as before;
> (b) `data` events, each carrying one server-built, schema-validated, display-only presentation surface of datasets
> that a reader of this turn returned.
> Tokens, forms, calculations, previews, choices, tickets, signed queries or descriptors, messages, model-authored text
> (prose, headings, captions), citation numbers, reader arguments, prompts and reasoning still exist only inside
> `done.result`.
>
> **14.3 Payload.** `data: {"v":1,"unit":U,"surface":S}`, where:
> - `U` is the unit identity: the sorted dataset ids of one reading, joined by `,`. Each id matches the protocol `key`
>   pattern, and there are at most 8.
> - `S` is a `Surface` v2 (`protocol.ts:233`) such that:
>   - its components are one vertical `stack` root plus `defaultComponent(id, data, dataset)` (`composition.ts:183`) for
>     each dataset of `U`, in reader order;
>   - it has no `narrative`, `queries`, `prose`, `section`, `heading`, `adjust`, `sort`, `filter`, `calculator` or
>     `form`;
>   - `readSurface(S, businessId)` (`validate.ts:128`) has returned ok.
> - The encoded event is at most 64 KiB (`LIMITS.bytes`), with at most 8 units per turn (`LIMITS.datasets`). A unit
>   that fails any check is not sent and is counted.
>
> **14.4 When.** A `data` event is sent only when all of these hold:
> - E1. After `begun` (D1) and before the terminal event. The writer refuses it afterwards, as it refuses any event after
>   the terminal.
> - E2. Only for a request that the data switch admits (§6 pattern, a separate variable; fails closed) and whose business
>   has composed answers on.
> - E3. Only after `runReader` returned **and** the reading's datasets entered the turn's offer, which happens only when
>   its facts reached the model (`readers.ts:468`).
> - E4. Never for a recovered resend or a refused begin: no reader runs then.
> - E5. Only for reader kinds and dataset shapes on the server's allowlist. Stage 1: `analytics`; `scalar`, `series`,
>   `distribution`, `records`.
>
> **14.5 What a unit guarantees, and what it does not.**
> - **Tenant:** every dataset's provenance names the request's business (checked by `readSurface`). The client validates
>   again before rendering.
> - **Currency:** a unit carries every currency part of its reading, or the unit is not sent.
> - **Coverage and evidence:** provenance (`partial`, `evidence`, `generatedAt`, `timezone`) and the reader's labels are
>   unchanged. `ai_interpretation` and `declared` values are named by the renderer as everywhere else.
> - **Finality:** a unit is final **for its own query**. It is not the answer, and the client presents it as "read so
>   far". Its values cannot change within the turn (datasets are append-only).
> - **No authority:** a unit authorizes nothing. It holds no control that reads again, changes, signs or confirms
>   anything. Links to the business's own dashboard pages are navigation, as in any stored block.
>
> **14.6 Unchanged guarantees.**
> - `begun` = durably recorded (§13.2).
> - Exactly one terminal event.
> - `done` = the exact JSON body, and `error` = today's status and body.
> - A request without `Accept: text/event-stream`, or not eligible, gets today's JSON.
> - Disconnect only stops writing.
> - The history is the truth after any break, and a unit is never stored as such: what the answer keeps is decided by
>   the server in `finish` (B-durable, A1.3).
> - One charge per request (`consume_assistant_reply`).
> - R1 to R7 hold. The data sink travels explicitly on `access.session`, never in AsyncLocalStorage, and `src/lib/ai/**`
>   is untouched.
>
> **14.7 Client duties.**
> - Deduplicate by `unit`.
> - Render only after re-validation.
> - Never treat a unit as an answer.
> - Clear every unit on the terminal event, on `interrupted`, `incompatible` and Stop, and on a new request.
> - Never send a request because of a unit.
>
> **14.8 Tests that change.**
> - R5 / `TERMINAL_ONLY_KEYS` (`stream.fixture.ts:47`, `stream-protocol.test.ts:130`): a `data` event may carry `unit`
>   and `surface` but none of the terminal-only keys, and its surface may contain none of the forbidden component types
>   or fields of 14.3.
> - New: an old v1 decoder ignores `data` and completes, and a writer refuses `data` after the terminal event.

---

## A3. Stage T: the conversation title off the critical path (Decision 3)

### A3.1 What the code allows (VERIFIED)

| Question | Finding |
|---|---|
| Write RPCs | One function, `write_assistant_conversation(p_business, p_user, p_id, p_operation, p_revision, p_request, p_payload)`, with the operations `create`, `begin`, `finish`, `fail`, `preferences`, `close_plan`, `rename`, `delete`, `ask` (migration `20261125160000…`, latest definition). **No title-only operation exists.** |
| How the title is stored today | Only inside `finish`. `title` is set **only when `title_generated` is false**, and `title_generated` becomes true in the same statement. `finish` checks `pending_request` and **does not** check or need the conversation revision |
| Could `rename` store a generated title? | **No, it is unsafe.** It requires `c.revision = p_revision` and **increments the revision**, so the owner's next message (`begin` with the revision the panel just received) would get `migo_revision_conflict`. It also sets `title_generated = true` unconditionally, so a background write could **overwrite a title the owner chose** if it read the revision after the owner's rename |
| Owner renames | `rename` sets `title_generated = true`. A later `finish` keeps the owner's title (the CASE above) |
| Concurrent turns | `begin` holds the conversation for 2 minutes (`migo_busy`). A superseded turn's `finish` fails (`migo_request_conflict`), so its title is never stored. Only one title can commit |
| Duplicate generation | A resend of a recorded request returns at `begin` (duplicate) before any title work. Every turn whose conversation still has `title_generated = false` generates again (it retries naturally after `topic:unclear` or a failure) |
| Metering | `semanticConversationTitle` meters itself with `withAiUsage(businessId, …)` (`semantic-title.ts:13`). That is explicit, so it does not depend on the route's AsyncLocalStorage scope. Its own 5 s timeout and 0 retries; it never throws (returns null and records `assistant.conversation_title failed`) |
| `after()` | `after(callback)` registered after `begin` is **forbidden** by the streaming guard (`stream-lifecycle.test.ts:6–12`): Next never runs a callback first registered after the client has gone, which is the case after a disconnect. `after(promise)` is safe (it uses `waitUntil`). The work is still lost if the process stops (deploy or restart) |
| How the client learns a new title | any update of `assistant_conversations` fires the `assistant` invalidation (`20261123120000…:78–88`). The history re-reads |
| Restart or failure | today the title commits with the reply or not at all. If the process dies, the turn is `pending` and the title is retried on the next turn (still `title_generated = false`) |

### A3.2 Options

| | How | Migration | Risks | Verdict |
|---|---|---|---|---|
| T1 | `after()` + `rename` | no | revision bump breaks the next `begin`; overwrites owner renames; `after(callback)` forbidden by the guard; lost on restart | **NO-GO (unsafe)** |
| **T2** | **Start the title call concurrently, right after `begin`, from the history and the user's message only. Await it just before `finish`, and store it in `finish` exactly as today** | **no** | the title's input loses the assistant's reply (quality, see below); one utility call is spent on turns that then fail | **CONDITIONAL GO** |
| T3 | After `finish`, `after(promise)` + a new operation `title` (set only `where not title_generated`, no revision bump; the trigger notifies the client) | **yes** (function replace) | the title is lost on restart (the next turn retries); the first answer shows "Bisedë e re" until the title lands | fallback if T2's quality check fails |

### A3.3 T2 in detail (PROPOSAL)
- **Where:** `persistence.ts` `persistedTurn`, after `begin` succeeded as new work (not duplicate) and
  `view.conversation.title_generated === false`.
  1. Start `const titled = timed(access, "title", () => semanticConversationTitle(businessId, [...history, { role: "user", content: input.content }]))`.
     No `await` yet. It is outside `withAssistantRequest`, so it never inherits the request's effect store.
  2. Run the turn as today.
  3. Replace today's serial call (`persistence.ts:197–198`) with `await titled`.
  4. On the failure path (`fail`), the promise is left to settle and its result is ignored. It cannot reject.
- **Why it is safe:**
  - The title is still committed atomically with the reply, by the same `finish` CASE.
  - Owner renames, the busy lock, duplicate resends and restarts behave exactly as today.
  - No `after()`, no new RPC, no migration.
  - The status decorator has no mapping for `title`, so no status changes.
  - The concurrent `measure` is already accounted for: `otherMs` uses the union of intervals (`turn-timing.ts:58–81`).
- **Expected effect (INFERRED from the 3 sampled first turns):** the planner time (4.1 s, 27.6 s, 14.0 s) exceeded the
  title time (3.2 s, 1.5 s, 1.7 s), so the title would be fully hidden. The totals would drop by about 42%, 5% and 10%.
  The general rule: the saving is min(title, time from `begin` to the end of `run`).
- **Quality condition.** The prompt asks the model to "read the exchange in context". Its required evidence is already
  a quote from a **user** message (`semantic-title.ts:28–30`), so the assistant's reply is context, not evidence.
  - Before shipping, compare titles with and without the reply on stored first exchanges.
  - That is a paid utility-model evaluation, so it needs owner approval (A8, O4).
  - If the titles get worse, use T3.
- **Ownership:** `persistence.ts` is changed in the parallel worktree in the region just before the title call (A7).
  T2 waits for that work.

---

## A4. Stage 1 implementation specification (PROPOSAL; replaces §13)

**Switch.** `ASSISTANT_STREAM_DATA`: `off`, `admins` or `on`. It fails closed, uses the `streamRollout` parser shape
(`stream-policy.ts:16–19`), and is read per request. Admitted means the request passes the switch (with the admin flag
from `requireBusinessAccess`) **and** the business has composed answers on (`planning.surfaces`).

**Carrier (R1).** The route puts `session.data = { on: boolean, emit?: (unit) => void }` on this request's `access`.
- `on` decides the durable section, for JSON and streamed requests alike.
- `emit` exists only for a streamed response, and is `writer.data`.
- The `Access.session` type lives in `ticket.ts`.

**New pure module `src/lib/business-assistant/read-data.ts`. Imports: `presentation/*` and types only.**
- `READ_DATA_READERS = ["analytics"]`, `READ_DATA_SHAPES = ["scalar", "series", "distribution", "records"]`.
- `readUnits(before: Set<string>, turn: ReaderTurn, kind, businessId): { unit: string; surface: Surface }[]`. It
  returns the units for the dataset ids added by this read (all parts together), each built with `defaultComponent`
  and checked with `readSurface`.
- `withReadData(surface: Surface | null, turn: ReaderTurn, kinds: string[], businessId): { surface: Surface | null; reason?: string }`.
  This is A1.3.

**Hook 1, `service.ts` `runSearch` (one statement, after the read):** take the dataset keys before the read; after it,
if `planning.access.session?.data?.emit`, emit `readUnits(…)` inside a `try/catch`, without awaiting. Track the kinds
the turn read (codes) for `withReadData`.

**Hook 2, `service.ts` `finish` (one statement):** when `session.data.on`, `surface = withReadData(surface, …).surface`
just before `currencyParts`, and never when `shortened`.

**Protocol (`stream-protocol.ts`):**
- `data` event type with `unit` and `surface`;
- `writer.data(unit, surface)`, refused after the terminal event and above 64 KiB;
- the decoder case `read("data")`, which validates the shape loosely; the panel validates the surface.

**Stream response:** `answerAsStream` hands `writer.data` to the route's `session.data.emit`. The timing line gains
`data: { firstMs, units, dropped }`.

**Client:**
- `stream-reader.ts`: `readAnswer(response, onProgress, onData?)`.
- `panel.tsx`:
  - `provisional` state beside `progress`, deduplicated by unit, each surface re-validated;
  - cleared wherever `setProgress(null)` runs today, and at `settle`;
  - rendered inside the `.chat-typing` bubble with `PresentationSurface`, under a label (UI text, `messages.ts`).
- One CSS rule using `--ui-*` tokens.

**Tracking (AGENTS.md):**
- A new capability `assistant.read_data`, registered in `tracking/capabilities.ts`:
  - `shown` (durationMs = first unit after handler start; ref = request id);
  - `dropped` (reason code);
  - `kept` / `sectioned` (how many units the final answer bound versus put in the section).
- The `assistant.stream` events get `durationMs` = total streamed time, so the totals survive a redeploy.
- `agent-report/capabilities.ts`: correct the stale streaming line (§2 R3, now "on") and describe the new behaviour.

**Not touched:** `src/lib/ai/**`, prompts, schema, readers, `persistence.ts`, billing, migrations and the customer path.

**Effort:** small to medium.

**Order:** after the parallel correctness work is integrated (A7).

---

## A5. Native token streaming: future architecture direction (Decision 4)

The goal: text and structured components that become **final one by one**, **without** an extra synthesis call. Four
steps, each independently useful.

| Step | What | Resolves |
|---|---|---|
| F1 · Streamed usage metering | An **additive** branch in `meteredFetch` (`usage.ts:90–127`): for `text/event-stream`, tee the clone, parse SSE incrementally with a small parser inside the AI layer (R7 forbids importing the Assistant's protocol), and record usage and model from `response.completed`, `response.incomplete` or `response.failed`. A stream with no terminal event records zero tokens, with a `[ai.usage] stream_unterminated` log, and settles the budget guard with `no_response`. The JSON path stays byte-identical | shared streamed metering |
| F2 · Shadow streaming of the planner | `askModel` uses `stream: true` with the same body and schema, accumulates the text and passes it to the unchanged `JSON.parse` + `readProposal`. Nothing is shown. It logs time-to-first-output and per-call duration (codes and numbers) | measures the true gain (open question Q6) at zero extra cost; proves parity |
| F3 · Text streaming for no-offer answers | Streams the `message` string only when `action === "clarify"`, `automation === null` and no presentation was offered (all known before `message`, by schema order). Each `draft` carries the attempt number, and every RETRY, refusal, incomplete or error sends `draft_reset`. Citations resolve incrementally over a fixed marker set, holding back an unfinished `[`. `done.message` replaces the draft | repairs and refusals (reset); citation consistency (no prose means numbering follows the message); reconciliation (`done` authoritative) |
| F4 · Response contract v2: one ordered answer | Replace `message` + `presentation` with **one ordered list** `answer: [block]`, where a block is a text block or a component bound to the fixed offer, after the action fields: `planRelation, automation, choices, action, id, changes, answer`. The server derives the stored text from the blocks, as narrative persistence already does for surfaces | narrative replacement (one text channel: nothing can be replaced); structured validation per block; progressive finality |

**How F4 makes blocks progressively final.** A block is final when its JSON object has closed **and** it validates
against a contract fixed before the final call starts:
- the offered dataset ids, fields and handles, which the composition contract already checks per component type;
- the marker set;
- running limits (total text length, components, bytes).

How F4 handles each problem:
- **Validation failures.** An action-level issue is detectable **before** the first answer byte, because the action
  fields come first. It still goes to repair, and nothing has been shown yet. An answer-level issue (a bad binding, a
  limit) **drops that block** and records it, instead of repairing the whole proposal. Nothing already shown is
  retracted.
- **Currency completeness.** The server appends the missing parts **right after** the block that left them out. It knows
  `parts` at that moment, so the protocol stays append-only.
- **Citations.** Numbers are assigned by first appearance in stream order, which is reading order. They never
  renumber, and the Sources block comes last.
- **Reconciliation.** The stored surface equals the emitted blocks, plus the server-appended parts, plus the read-data
  section (A1.3). `done` replaces the provisional blocks with identical stored ones, by block id. That is testable as
  an invariant.
- **Refusal or provider failure mid-answer.** `draft_reset`, then today's error path. Rare, and the only retraction
  left.
- **Layout.** v2 trades the free nested layout (which `normalizeLayout` needs whole) for a linear list with simple
  append-compatible hints, such as "beside previous".

**Costs and gates.**
- F1 is a platform-wide change, so it needs owner approval and parity tests over every consumer.
- F4 changes the prompt and the schema. It needs paid evaluation against today's contract on the analytical-completeness
  fixtures and live checks.
- **No step adds a model call.**
- **Separate synthesis stays rejected:** it adds a call per turn (≈ +24k input tokens) and a second interpretation of the
  same evidence (§10 D).

**Order:** F1, then F2 (data), then F3 (if F2 shows a gain), then F4 (a larger contract project). Each step can be
switched off with an environment variable, except F1's shared code.

---

## A6. Measurement (Decision 6)

### A6.1 What is measured and what is estimated

| Quantity | Status | Source |
|---|---|---|
| Phase sums per turn (planner, reads, title, pre-planner, total) | **measured** (13 turns) | saved `[assistant.timing]` lines |
| Kind and order of reads | **measured** (9 Zana turns) | `[assistant.planning]` `searches` |
| Per-call planner duration; the moment of the first read | **not logged**: estimated as pre-planner + total planner / calls | §5 |
| Visible-generation share | **estimated** (least-squares fit) | §5 |
| Browser receipt time | **not measured** | — |

| Turn | First read | Stage 1 (analytics only): est. first data | Stage 2 (more readers): est. first data |
|---|---|---|---|
| f0f22491 | analytics | 9.4 s of 29.5 s (32%) | same |
| d0cb7aa9 | analytics | 3.8 s of 16.5 s (23%) | same |
| 296fb9b2 | analytics | 6.5 s of 16.2 s (40%) | same |
| da25e156 | analytics | 5.0 s of 12.3 s (41%) | same |
| 1b411e67 | discovery | **none** (no analytics read) | 6.8 s of 17.2 s (39%) |
| 606458fd | discovery | none | 9.7 s of 43.0 s (22%) |
| 1e1ce4b5 | discovery | none | 5.9 s of 19.1 s (31%) |
| 09766660 | follow_up | none | 7.6 s of 25.3 s (30%) |
| 8ac089f9 | follow_up | none | 5.9 s of 15.3 s (38%) |
| def70bd6 | unknown kind (no planning line) | unknown | 4.6 s of 7.1 s (64%) if it builds datasets |

**Corrected statements:**
- The §1 and §5 range "22–41%" applies **to stage 2**.
- **Stage 1 (analytics only) helps 4 of the 9 sampled streamed turns,** with estimates of 23–41%.
- The other 5 began with discovery or follow-up reads. Those return AI-interpreted or mixed evidence, and they are the
  readers the parallel work is changing (A7).
- All of this is **one business, one evaluation session**.

### A6.2 Minimum telemetry
1. **Server emission, persisted** (survives redeploys):
   - `assistant.read_data shown` with `durationMs` = ms from handler start to the first enqueued unit;
   - `dropped` and `sectioned` codes (A4);
   - `durationMs` added to the existing `assistant.stream` event.
   - No text, values or dataset contents.
2. **Server emission, log:** `[assistant.timing]` `data.firstMs`, `units`, `dropped`. Comparable with `totalMs` in the
   same line.
3. **Browser receipt.** There is **no** client telemetry path in the app (VERIFIED: no beacon or event route under
   `src/app/api`), so a new one would be new infrastructure. The minimum is a **gate measurement**: in DevTools →
   Network → EventStream, the receipt time of the first `data` event against the line's `firstMs`, on a few turns.
   - Gate 2 already showed events delivered unbuffered through Traefik.
   - If continuous browser numbers are wanted later, the smallest path is to send the previous turn's
     `{ requestId, firstDataMs, doneMs }` as numbers in the next plan request body. That is an owner decision (O6).
4. **Perceived versus actual.**
   - `firstMs` is perceived.
   - `totalMs` is actual and must not move in stage 1.
   - Stage T is the only stage that should lower `totalMs` on first turns.

### A6.3 Documentation corrected in this addendum
- §1, §2 R1, §3 and §14 stage 0 of this report.
- `progressive-streaming-phase1-checkpoint.md`: a dated note that production runs `ASSISTANT_STREAM=on`, as reported by
  the deployment workstream and not re-verified here.
- The stale line in `src/lib/agent-report/capabilities.ts:314` is **application code**. It is listed for the stage 1
  change (A4), not edited here.

---

## A7. Coordination with the Desktop correctness work (Decision 5)

**State read on 2026-12-17 (read only):** worktree `.claude/worktrees/assistant-routing-correctness`, branch
`fix/assistant-routing-correctness`, base fd1d81fa, **23 uncommitted files**.

| File | Parallel change (hunks) | Planned here | Overlap |
|---|---|---|---|
| `service.ts` | `readPlanning` end (≈ line 464); `askModel` input (≈ 539) | stage 1: `runSearch` (≈ 918–937), `finish` (≈ 688) | **different functions; no textual overlap**, but the same file, and `askModel`'s input is the evidence the units describe |
| `readers.ts` | `followUps`, `discoveries`, `experience` readers | stage 1: none; stage 2 would emit discovery and follow-up data | **semantic overlap for stage 2** |
| `persistence.ts` | `persistedTurn` around lines 186–195 (just before the title call) | stage T: lines 197–199 | **adjacent: wait** |
| `reader-contracts.ts`, `analytics/periods.ts`, `persistence-model.ts`, prompts | yes | none | — |
| `agent-report/capabilities.ts` | yes | stage 1 bookkeeping | textual merge |

**Rules:**
1. **No edit to `service.ts`, `persistence.ts` or `readers.ts`** until that branch is integrated into `main`, or the
   owner has reviewed the overlap.
2. Stage 1 then rebases onto the integrated `main` and re-runs the characterization snapshot and the
   analytical-completeness fixtures.
3. Stage 2 starts only after the parallel changes to the discovery and follow-up readers are in production.
4. Most of stage 1 can be written in new files without touching their files: `read-data.ts`, the protocol, the
   client. The two `service.ts` statements land last.

---

## A8. Tests, production gates and remaining owner decisions

### A8.1 Required tests

**Stage 1:**
- **Protocol:**
  - encode and decode `data`;
  - an old v1 decoder ignores it and completes;
  - refused after the terminal event, and above 64 KiB;
  - `TERMINAL_ONLY_KEYS` and the forbidden component types (A2 14.8).
- **`read-data.ts`:**
  - units only for new ids;
  - all currency parts together, or none;
  - shapes and readers outside the allowlist ignored;
  - a dataset of another business is refused by `readSurface`;
  - `withReadData`: none when every eligible dataset is bound; the section holds only unbound ids; a narrative surface
    stays narrative and its replace-or-keep lengths are unchanged; the fallback keeps the original answer on a
    `readSurface` failure; never when `shortened`.
- **Assembly:**
  - currency block not duplicated;
  - **≤ 4 blocks** for every stage 1 combination;
  - stored text ≤ 12,000;
  - a JSON request and a streamed request store the same reply (T-JSON-1 extended).
- **Route and stream:**
  - units only after `begun`;
  - none for recovered or 409, `confirm`, surfaces off, or the switch off;
  - an emit that throws never affects the turn;
  - `done` equals the JSON body;
  - the timing line is written once with `data`;
  - one charge;
  - T-ALS-1/3 and `stream-lifecycle.test.ts` unchanged.
- **Client:**
  - units shown and deduplicated, then cleared on every end;
  - the stored answer shows the section closed;
  - after a reload the history is identical;
  - the panel's existing suites unchanged;
  - visual check at desktop and 375 px.
- **Unchanged:** the planner characterization snapshot and the analytical-completeness fixtures.

**Stage T:**
- the title is started once, only for new work with `title_generated = false`;
- it is not started on a duplicate resend;
- a turn that fails stores no title, and the promise never rejects;
- an owner rename during the turn is kept;
- a superseded turn stores no title;
- `title` overlaps `run` in the timing line and `otherMs` stays correct;
- the existing persistence and title tests still pass.

### A8.2 Production gates

| Stage | Gate |
|---|---|
| 0 | Gate 3 recorded: real panel turns, done equal to history, one charge, one disconnect recovered |
| T | Title-quality comparison approved (O4); after deploy, first-turn `totalMs` falls by about the former `title` ms; `assistant.conversation_title stored` rate unchanged |
| 1, admins | On real multi-read turns: `assistant.read_data shown` with `durationMs` well below `totalMs`; DevTools receipt close to `firstMs`; reload equals live; no `dropped` beyond isolated cases; `[assistant.planning]` follow-up input tokens watched for history growth; one charge per turn |
| 1, `on` | After two weeks: the share of units sectioned versus bound, no regression in `assistant.presentation` outcomes, the owner accepts the UX |

### A8.3 Decisions that remain with the owner

| # | Decision |
|---|---|
| O1 | Adopt **B-durable**: the stored answer gains a closed "Të dhënat e lexuara për këtë kërkesë" section of eligible, unbound datasets, for every request under the data switch, streamed or not |
| O2 | Sign the M0 amendment text of A2 (§14) |
| O3 | Rollout through a separate `ASSISTANT_STREAM_DATA` (admins, then on) |
| O4 | Stage T as T2 (concurrent title from the user's message): approve a small paid title-quality comparison. If rejected, T3 with a migration |
| O5 | Sequencing: stage 1 and T wait for the integration of `fix/assistant-routing-correctness` (A7) |
| O6 | Whether continuous browser-receipt telemetry is wanted (the piggyback in A6.2) or gate measurements are enough |
| O7 | Start F1 (shared streamed metering) and F2 (shadow streaming) as the measured path towards token streaming. Both need approval for a platform-wide file |

---

# Part 3 · Decision record (2026-12-17, second round)

**Long-term objective (unchanged):** Full Progressive Response Rendering. That means progressive verified data, native
text streaming and progressively rendered Generative UI.

**The implementation-ready Stage 1 specification** is `progressive-verified-data-stage1-spec.md` (exact files, contract
text, tests, fallbacks and gates).

| # | Owner decision | Conditions | How the spec meets them |
|---|---|---|---|
| 1 | **B-durable: conditionally approved** for Stage 1, including persistence and JSON/SSE parity under the new switch | separate retrieved from used evidence; unused data must not imply support; deduplicate by dataset identity; preserve the answer, citations, Sources and controls; no silent drop at `MAX_BLOCKS`; an explicit fallback; measure history and context growth separately; no limit increases; verify mobile, refresh, copy, history and recovery | Spec §2 (three structural evidence classes, I1–I12) and §3.<br>**Refinement of §A1.3:** the section is its **own block after Sources**, not nested in the model's surface. The answer's text and blocks stay byte-identical (I1). The section is excluded from the stored text, so model-context growth is 0 and copy is unchanged (I7, owner decision B4). Fallback ladder F1–F4. The native app shows text only, so it does not show the section (B5) |
| 2 | **M0 amendment: conditionally approved** | verified against actual client behaviour; no unvalidated model output, conclusions, mutations or confirmation controls | Spec §4: final §14 text. §4.1: today's decoder and `readAnswer` were run against 7 cases (unknown, malformed, duplicate, interrupted, after-terminal, `v:2`); all safe except `v > 1`, which the text forbids. A new-client hazard was found and pinned (`readAnswer`'s `else` branch) |
| 3 | **Title optimisation: deferred** to a separate workstream | no paid comparison, no title persistence change | §A3 stays the analysis on record. Nothing scheduled |
| 4 | **`ASSISTANT_STREAM_DATA`, default off**, Stage 1 analytics only | status streaming unchanged and on; reuse existing results, validation, components, auth, tenant and persistence; no new model call, reader, classifier, query or pipeline | Spec §1, §5, §6 |
| 5 | **Wait for review and integration** of `a7967864`, then re-verify against the integrated `main` | no edits to overlapping files before then | Spec §0 (C0: `a7967864` is **not** in `main` `153a0a13`), §5.3 (overlapping hooks land last), §11 (re-verification list) |
| 6 | **Durable server first-data telemetry, manual browser measurement**; no continuous browser telemetry | measured versus estimated; eight quantities | Spec §7 (M1–M8, each with its source and today's status) |
| 7 | **F1–F4 stay the research roadmap.** F1 and F2 are not started. F4 is promising but not an approved redesign | investigate block finality, citation stability, repair semantics, rejected output and terminal reconciliation before any proposal | Open research items R-F4.1 to R-F4.5 below |

## Open research before any F4 proposal (not started)

| # | Question | What would settle it |
|---|---|---|
| R-F4.1 | **Block finality.** Can a block be validated when its JSON object closes, against a contract fixed before the call (offer ids, fields, markers, running limits)? | A replay over stored proposals: split each into blocks, validate each block alone, and compare with today's whole-proposal validation. This needs no model call |
| R-F4.2 | **Citation stability.** Does stream-order numbering always equal reading-order numbering? | It is true by construction if the blocks are the reading order. Prove it with a property test over generated block lists |
| R-F4.3 | **Repair semantics.** Today a whole proposal is repaired up to 5 attempts. If a block is dropped instead, how much of today's repaired output would lose content? | Count repairs by issue type in stored `[assistant.planning]` lines (codes only) |
| R-F4.4 | **Rejected model output.** Refusal, `incomplete` or a schema failure in the middle of the answer: what does the owner see, and is `draft_reset` acceptable UX? | A UX decision. Prototype only after R-F4.1 and R-F4.3 |
| R-F4.5 | **Terminal reconciliation.** Does `done` always equal the emitted blocks, plus the server-added parts, plus the read-data section? | An invariant test on the replayed proposals of R-F4.1 |

## Pre-existing finding recorded (spec §10.1)
A `clarify` reply can already assemble 5 blocks, which silently drops Sources or the rich caption. This is not caused by
the streaming work. It should be a separate correctness item.
