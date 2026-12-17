# Business Assistant: intelligence correctness and context optimization (research, 17 December 2026)

**Research and deterministic characterization only.** No production code changed, no model call, no production read or
write, no migration, no switch change, no push. Worktree `.claude/worktrees/intelligence-context`, branch
`research/intelligence-context-2026-12-17` from `main` 25b08e47 (production c70e8be2).

**Builds on, does not repeat:** `business-assistant-intelligence-reuse-and-context-architecture.md` (context options
A–F, §8a entitlement key, §10 caching, §11 benchmark), `assistant-routing-correctness-validation.md` (V1–V11, the V5
P1 and the four planner issues), `progressive-verified-data-stage1-production-validation.md` (the five turns and their
preserved telemetry), `assistant-five-block-reply-omission.md`, `business-assistant-product-interest-coverage-design.md`,
`conversation-memory-advisory-plan-continuity.md`.

**Evidence labels.** **(M)** measured locally from the code (characters, counts). **(R)** reproduced deterministically
through the real planner path with a scripted model (`benchmark/assistant-context/turns.eval.ts`, 5/5 pass). **(C)**
read from the code. **(D)** preserved production telemetry (codes and numbers). **(P)** provider documentation, read
17 December. **(E)** estimate. **(H)** hypothesis, not established.

---

## 0. Summary

| # | Finding | Evidence | Priority |
|---|---|---|---|
| 1 | `90b794a6` lost the order value because **two refused `group_by` searches used two of the five attempts**; attempt 4 removes `search` from the schema, so at most two reads were possible. One of three searches was never used. The refusal *did* name the allowed metrics. | R, D | P0 (fallback) / P1 (batch reads) |
| 2 | A **third** contract refusal in one turn ends the turn with an error even when valid data was already read. | R | P0 |
| 3 | `2741ac3d` answered "cannot compare products without verified data" while `items.units`/`items.value` were available, search was in the schema and one search was left. **Nothing structural compares what was asked with what was read.** | R, D | P1 |
| 4 | V5: an `automation_plan` is accepted with no stated reading of *who acts* (no assumption, no evidence); four behaviours on one capability become four steps with one title. | R, C | P1 |
| 5 | Owner knowledge reaches the planner as raw rows (`data.knowledge`) with **no evidence class**; `EVIDENCE_CLASSES` has no owner-declared class. V5's "afatet e verifikuara" was owner-stated text. | C, D | P1 |
| 6 | Five-block omission confirmed: `parseBlocks` cuts to 4 **before** filtering, so the Sources block is the one lost. | R | P0 |
| 7 | Agent Health counts a correct business refusal (V10 `check_failed`) as two failures (`assistant.planning gave_up`, `assistant.turn interrupted`); every `AssistantError` shares one code (`assistant_refusal`), mixing restrictions, invalid model output and incomplete provider responses. | C, D | P0 |
| 8 | Capability report: the streaming line says "off, panel does not show it" (false since 16 Dec); Progressive Verified Data is absent; the Step 1c line says its migration is unapplied (it is applied). | C | P0 (docs) |
| 9 | Every planner call sends **identical 49,045-char instructions**, but the **response schema changes after every read that adds datasets and on the last attempt**, and the input diverges ~176 chars in (`now.utc`, to the second), so ~42k chars of static catalogs can never be in a cached prefix. | M, R | P0 (layout) |
| 10 | The production cache pattern (0 cached on a 4-call turn whose calls all shared the same 49k instructions; hits ≈ multiples of ~10k tokens) is **consistent with the varying schema breaking the prefix or its routing**, and inconsistent with "identical instructions are enough". Placement is not documented by the provider. Per-call cached tokens are not logged, so it cannot be settled from today's logs. | D, P, H | P0 (measure first) |

None of the fixes below needs a new model call, a classifier or keyword routing, and none raises `MAX_SEARCHES` or the
attempt count.

---

## 1. Deterministic reproductions (R)

Run: `env -u OPENAI_API_KEY npx vitest run --config benchmark/assistant-context/vitest.config.ts benchmark/assistant-context/turns.eval.ts`
(`TURNS_BENCH_OUT=<file>` writes the per-call anatomy as JSON). The harness is the one of
`analytical-completeness.fixtures.integration.test.ts`: real `planRequest`, scripted model, mocked database, no network.

| Test | Shape replayed | What the real server does |
|---|---|---|
| R1 | `90b794a6`: count read → `orders.value group_by product` → `orders.count group_by product` → `items.units by product` → answer | 5 calls; `repairs.proposal = 2`; two `assistant.reader invalid contract:group_by` events (as in production); analytics RPC asked only `orders.count`, `items.units`; the repair diagnostic contains `metrics that group by product: items.units|items.value|…`; call 5's schema has 19 actions and **no `search`**, `searchesLeft 0` |
| R1 (first draft) | the same with one more contract error (`sort: "desc"`) | **the turn throws** "Këtë nuk mund ta llogaris…" at `repairProposal` (`service.ts:498–503`) although `orders.count` had been read |
| R2 | `2741ac3d`: count (compare) → value (compare) → repeated count → answer that omits products | 4 calls, 1 repair; the answer is accepted; on the answering call `search` is in the schema and `searchesLeft = 1`; `items.units` is `available` |
| R3 | V5 | `readProposal` accepts `automation_plan` with `assumptions: []`, `clarificationQuestions: []`; `toActionPlan` turns 4 behaviours on `knowledge.answer` into 4 steps titled "Përgjigje për klientët" |
| R4 | five-block reply | `parseBlocks` of [groups table, product table, surface, currency parts, Sources] keeps 4 and drops "Burimet" |

What the replays cannot show: the exact arguments the real model wrote (production keeps only `contract:group_by`),
and whether the real model behaves better after a fix. R1's order of refusals is a reconstruction; its conclusion does
not depend on the order: 5 calls with 2 refusals leave exactly 2 reads before the forced answer.

---

## 2. Workstream A: intelligence correctness

### A1. Intent resolution (V5)

**Root cause (C).**
- The four kinds (advice, business change, agent configuration, execution) are separated only by instructions
  (`prompts/asistenti/pjeset/plani-i-veprimeve.md`, added in a7967864, which deliberately did *not* add a server
  conversion).
- `automation_plan` is accepted when `automation.requestedBehaviors` is non-empty (`model.ts:197`); nothing records how
  the request was read. `planAutomation` (`service.ts:885–892`) passes the model's `clarificationQuestions` and
  `assumptions` through unchanged; both may be empty (R3).
- In the schema, `automation` is written **before** `action` (`model.ts:108–117`), so the model already commits to an
  intent object before choosing the action. That ordering can be reused.
- Duplicates: `toActionPlan` (`action-plan.ts:75–107`) makes one step per (behaviour × capability key), titled by key.
  Four behaviours on `knowledge.answer` read as four identical steps (R3). They are different behaviours, so a plain
  dedupe would lose content.

**Existing mechanisms to reuse.**
- `AutomationIntent` (`automation-intent.ts`): the same call, Zod contract, server-read.
- The evidence-in-message check of `readIndependence` (`request-relation.ts:12–15`): evidence must occur in the
  owner's text.
- `clarifyAutomation` and `choices` (≤4): an existing clarify path with no extra call.
- `ActionPlan.assumptions` already reaches the card.

**Options.**

| | What | Guarantees deterministically | Needs live evaluation | Cost |
|---|---|---|---|---|
| A1-a (recommended) | Add to `automationIntentContract` an `actor` object: `{ reading: "customer_agent" \| "unclear", evidence: string }`. Server: `automation_plan` is accepted only with `reading = customer_agent` and `evidence` found in the request (or in the plan's own stored request for a continuation); `unclear` or missing evidence becomes the existing clarify with the model's behaviours as context and `choices`, built by the server, **no repair call**. The evidence is shown as the plan's first assumption ("Kuptova: …"). | No plan card without a stated, quoted interpretation; an unclear reading never becomes a plan; nothing executes either way | Whether the model picks `unclear` for ambiguous wording in sq/en/it, and `customer_agent` for explicit agent requests | +1 small schema field; no call |
| A1-b | Same, but put the reading on the top-level proposal (all actions) | Same, wider | Same, for every request | Larger schema change, every turn pays it |
| A1-c | Instructions only (more examples) | Nothing | Everything | The V5 evidence says this alone did not work |
| A1-d | Server reclassification of plans into advice | Would need meaning from text | — | Not allowed (AGENTS.md) |

A substring check proves only that the evidence is the owner's words, not that it names the agent. That limit is
stated honestly: A1-a guarantees *visibility* (the owner sees which reading was taken and can correct it) and turns an
admitted `unclear` into a question; whether the model admits ambiguity is a live-evaluation question.

**Display (P2, deterministic):** group steps by capability key in `toActionPlan`, listing each behaviour under one step.

### A2. Analytical completeness (`2741ac3d`, `90b794a6`)

**Root causes.**
1. **Attempt budget consumed by contract refusals (R1).** `planAttempts` runs 5 attempts (`service.ts:1210`). A
   refused search is a RETRY that costs an attempt but no search (`runSearch`, `service.ts:973–978`). From attempt 4
   `search` is removed from the schema (`service.ts:589`, `attempt >= 4`). Two refusals therefore cap the turn at two reads. The
   constraint that bit was attempts, not `MAX_SEARCHES`.
2. **The refusal is informative (R1).** `analyticsArgs` (`reader-contracts.ts:43–47`) already returns the metric's
   dimensions and the metrics that support the asked dimension, and `readerCatalog` lists each metric's `groupBy`. The
   contract is not silent; the second refusal in `90b794a6` was a different mistake (its value is not logged).
3. **A third refusal kills the turn (R1).** `repairProposal` throws once `repairs.proposal >= 2`, discarding readings
   already made. That converts a partial answer into a failure in Agent Health.
4. **No completeness check (R2).** A `clarify` is accepted whatever it covers. The proposal has no field that says
   which parts of the request it answers, so "not available" and "not read" look the same to the server.

**Existing mechanisms to reuse.** The metric registry (`analytics/catalog.ts`: `status`, `dimensions`, `filters`,
`label`), `readerArgs`, `searchIdentity`, `planning.readers.queries` (the checked query per dataset), the
`searchLimit` / `proposalRepair` notes, `currencyParts`/`readings` for completeness of money parts.

**Options.**

| | What | Effect | Trade-off |
|---|---|---|---|
| A2-a (P0) | **Answer instead of throw.** When the repair budget is spent and the turn has read data, the next attempt is restricted to `clarify` (the same schema filter used at attempt 4) with a server note that the last search was refused; throw only when nothing was read. | A partial, honest answer instead of an interruption | One more call in that rare path (within the existing 5) |
| A2-b (P1, recommended) | **Batched reader search.** One `search` proposal may carry up to 3 analytics queries (the existing `changes` hold `kind`+args; add `queries` as a JSON array checked by the same `analyticsArgs`), run in parallel, each counted against `MAX_SEARCHES` and deduplicated by `searchIdentity`. Partial acceptance: valid queries run, invalid ones come back in one repair. | "Count, value and products, this month vs last" becomes **one** read call instead of three; a refused `group_by` no longer blocks the other queries | Schema and repair text change; characterization diff; live check that the model batches |
| A2-c (P1) | **Request coverage, structured.** Add to the `clarify` answer an optional `covers: [{ evidence, metric \| null, dataset \| null, state: "answered" \| "unavailable" \| "not_read" }]`. Server: evidence in the request; `dataset` must be this turn's; `unavailable` is accepted only if the catalog/switch says so (`METRICS[k].status`, `readerCatalog` state); an `available` metric marked unavailable, or `not_read` while `searchesLeft > 0` and attempts remain, gets **one** targeted repair ("read `items.units` this_month"); otherwise the server adds a fixed line "Nuk u lexua: …" distinct from "Nuk regjistrohet: …". | Distinguishes unavailable from not-retrieved deterministically; a false "unavailable" is refused | Output tokens; the model can omit a part from `covers` (live evaluation measures it); no phrase lists |
| A2-d | Raise attempts or searches | — | Excluded by the brief |
| A2-e | Server infers the needed metrics from the request text | — | Keyword routing; excluded |

A2-b also cuts context (Workstream B): each avoided call resends ~24–27k input tokens (D).

### A3. Evidence and measurement correctness

**Findings (C, D).**
- `EVIDENCE_CLASSES` (`readers.ts:44`) = verified, customer_declared, ai_interpretation, recurring_observation,
  hypothesis, measured_outcome, lesson. **There is no owner-declared class.** Knowledge, products and settings reach
  the planner as raw rows (`readRecords`, `service.ts:338–386`; `businessSettings`), outside the reader evidence path,
  so they carry no class and no citation. V5's delivery times came from owner knowledge and were called verified.
- **Measurements the business cannot collect.** V1/V2 proposed measures with no metric (question-to-order conversion,
  questions by topic) or with an empty source (Zana has 0 `product_interest_events`). The metric catalog already
  marks `unavailable` metrics with a reason (`catalog.ts:196–207`), and `RECORDED_AFTER_BUSINESS` marks recorded-since
  metrics, but advisory answers cite measures as text, so nothing checks them.
- **Product interest when the Customer Agent is inactive.** Designed in
  `business-assistant-product-interest-coverage-design.md` (six states, derived from committed agent turns, one RPC
  migration). Not implemented; still correct as designed. Not re-researched.
- **Partial and equivalent periods.** `periods.ts` already resolves `previous_elapsed` (same elapsed span, cut at the
  previous unit's end) and reports `applied`, `asked`, `cutAtElapsed`. The V2 "29 vs 26" problem was a model-chosen
  window in prose (a full week vs ~6 days), not a server error.

**Options.**
- A3-a (P1, small): add `owner_declared` to `EVIDENCE_CLASSES` and its label in `citations.ts` `CLASS_LABEL`; mark the
  record groups the planner receives (`knowledge`, `businessSettings`, product descriptions) with a group-level
  `class: "owner_declared"` (one field per group, not per row). Deterministic; the wording the model uses still needs
  live checks.
- A3-b (P1, with A2-c): advisory plans state each measure as a `covers`-like entry with a metric key or `null`; the
  server labels each as measurable now / recorded since `coveredFrom` / not recorded / manual. Same mechanism as A2-c,
  no second one.
- A3-c (P1, migration, owner approval): implement the product-interest coverage design as written.
- A3-d (P2): when a comparison mixes a period in progress with a whole one, the analytics fact already says `applied`;
  surface `cutAtElapsed` / `inProgress` as a fixed caption in the dataset label so prose cannot drop it.

### A4. Presentation correctness

- **Five-block omission (R4).** `parseBlocks` (`blocks.ts:110–116`) slices to `MAX_BLOCKS = 4` before validating;
  `finish` (`service.ts:694–696`) assembles `resultBlocks (0–2) + surface + currency parts + Sources`. Fix (P0): assemble
  by priority before storing: Sources and currency parts are never the block that yields; when over 4, merge the
  currency parts into the surface when one exists, else drop the second result table first. Test every combination
  `finish` can build (2×2×2×2×caption).
- **Lost requested information in narrative composition.** Already guarded by the length and evidence rules in
  `finish` (`service.ts:663–718`: `unshown`, `longer`, `narrativeFits`). What remains is semantic (a part asked and
  not written), which A2-c covers structurally.
- **Duplicate narrative + citations (V2 `message_kept:2`).** Correct by design: the composed prose dropped two cited
  sources, so the message stays and the surface sits under it. To reduce the visible repetition without losing
  evidence (P2): when the message is kept, show the surface **without its prose components** (data only). History and
  stored text are unchanged.

### A5. Agent Health classification

**Root cause (C).**
- `AssistantError.failure` is always `"assistant_refusal"` (`assistant-error.ts:14`), used for business restrictions,
  exhausted repairs (invalid model output) and `model_incomplete`.
- `trackPlanning` records any throw as `gave_up` (`service.ts:1189–1207`), and `assistant.planning gave_up` is a
  `failure` exit (`tracking/capabilities.ts:246–247`).
- `persistence.ts:226–243` records `assistant.turn interrupted` for any throw after a possible effect. `check_failed`
  is already in `controlledReasons` (`tracking/labels.ts:79`), but the exit stays a failure.
- `assistant.stream failed` is already `neutral`.

**Fix (P0, deterministic, no HTTP/billing/stream change).**
- Give `AssistantError` a typed `kind`: `restriction` (a server rule refused: `check_failed`, `unauthorized`,
  `not_found`, `limit`, module off), `model_contract` (repairs exhausted, unreadable output), `provider` (incomplete or
  failed call), `infrastructure`. Set it at the throw sites, which already know which it is.
- Add a `refused: "neutral"` exit to `assistant.planning` and `assistant.turn`. Keep `gave_up`/`interrupted` for the
  other kinds.
- The HTTP status (400), the stored "Ndryshimi nuk u zbatua: asgjë nuk ndryshoi", not charging, and `stream failed
  status_400` stay as they are.
- Update the coverage test in `tracking`.

### A6. Capability report audit (`src/lib/agent-report/capabilities.ts`)

| Line | Today | Reality | Change |
|---|---|---|---|
| 314 | `jo`: streaming M1 local, off, panel does not show it | `ASSISTANT_STREAM` on for everyone since 16 Dec 23:10 UTC; M2 panel shows the real steps (6344a2da); five production turns all `stream: completed` | `pjes`: live for everyone; the steps of the turn are shown; no text streaming and no server Stop; G2 reload/disconnect/mobile/VoiceOver checks open |
| (missing) | — | Progressive Verified Data Stage 1: **admins only** since 17 Dec 01:18 UTC; 5 turns, first data enqueued at median 4.75 s; browser delivery not measured; G2 partly passed | New `pjes` line, explicitly admin-only and server-enqueue-only |
| 282 | Step 1c "lokal, migrimi … i paaplikuar" | `20261219130000` is applied (the generative-UI audit records it in production and later migrations re-create the function from it, `assistant-generative-ui-audit.md` before §19.23) | Say applied; keep "pa provë me modelin real" |
| 279 / analytics | no mention of the incompleteness | `2741ac3d`, `90b794a6` | Add: can leave out a readable part of a multi-part request (17 Dec) |
| `mainProblems` | V5 present | add incomplete multi-part analysis and the Health misclassification | — |

The rule in the file header applies: do not raise anything that passed only deterministic tests or a partial
production check.

---

## 3. Workstream B: context optimization

### B1. Per-attempt composition (M, from R1/R2, fixture business; characters)

| Part | Attempt 0 | After a read | Varies by |
|---|---:|---:|---|
| `instructions` | 49,045 | 49,045 | nothing (same hash on every call and request) |
| response schema | 1,621 | 3,346–3,390 | **every read that adds datasets** (presentation contract per offer), the last attempt (no `search`: 3,321), workflow/configuration repairs |
| `input.assistant`, `now`, `timezone` | 176 | 176 | `now.utc` to the second: **input diverges at char ~176 on every call** |
| `data.ownerOperations` | 25,796 | 25,796 | nothing |
| `readers` (incl. analytics metric list) | 14,054 | 14,054 | switches |
| `data.capabilityDefinitions` + `workflowAuthoring` | 2,336 | 2,336 | nothing |
| records, settings, product fields | ~870 (fixture) | same | the business (Zana: larger; E from D: +3–4k tokens) |
| `presentation` (offer + guide) | 0 | 2,702–3,060 | the turn's datasets |
| `searchResult` + `earlierSearchResults` | 0 | 609–1,694 | the turn |
| `proposalRepair` | 0 | 659–2,146 | repairs |
| **Total** | ~94.2k | ~98–102k | |

Static content is ~92.9k of ~94.2k characters on attempt 0 (98.6%). A 5-call turn sends it 5 times. Production input
per call (D): 24.2k–26.6k tokens, so ≈4–5 characters per token on this mix (E; no tokenizer installed, none added).

### B2. Cache behaviour: what is known

- **(M)** Shared prefix between consecutive calls, if the provider reads instructions first: ~49,221 chars every time,
  then the input diverges at `now.utc`. If the schema comes before the instructions: 1,029–2,992 chars whenever the
  schema changed, ~52.6k when it did not.
- **(D)** Planner cached tokens per turn: 0 (4 calls, cold, all with identical instructions); 9,799 (2 calls); 19,934 (4,
  one repair); 19,934 (4); 20,531 (5, two repairs). The units are close to the size of instructions + attempt-0 schema.
- **(P)** The provider routes by a hash of the initial tokens, "including tool definitions"; overflow above ~15
  requests/minute per prefix; `prompt_cache_key` influences routing (before GPT-5.6) or separates accounting (5.6+);
  in-memory retention 5–10 min of inactivity (older models) or a 30-min minimum (5.6+); schema placement is not stated.
  The page recommends reusable instructions in a developer message at the start of `input`, and says that from GPT-6.2
  top-level `instructions` are appended after the input and never cached. The default model is `gpt-5.6-luna`
  (`model-roles.ts:1`); the model of Zana's group was not read.
- **(H)** The pattern fits "a changed schema changes the prefix or its routing". It does not fit "identical
  instructions are always reused": the cold 4-call turn would then have had about three hits. `2741ac3d`'s exact 2×9,967
  is not explained by either hypothesis, because the per-call split is not logged.
- **(C)** The planner calls `client.responses.create` directly (`service.ts:550`): no `prompt_cache_key`, no prompt
  cache options. The Model Port (`ai/model.ts:38,60`) forwards `request` extras, but the planner does not use it.

**Do not treat a longer stable prefix as savings.** Everything below is hypothetical until P0-1 measures it.

### B3. Other contributors

- **Repeated context across iterations (M):** the 40.3k-char static data blocks are resent on every attempt, and
  `earlierSearchResults` grows. A2-b (batched reads) removes whole calls: the largest lever that changes no content.
- **Operation and reader contracts (M, prior §11.2):** filtering by entitlement and switches saves ≤4% today; not
  repeated.
- **Unavailable capabilities (C, prior §8):** off readers stay callable and are charged a search; prior plan stands.
- **History (C):** last 8 messages × ≤12,000 chars (`persistence-model.ts:105`); `history` was 2 chars in the
  fixture. In production it grows with the conversation. Continuity design is recorded separately and not repeated here.
- **Relation call (D):** 1.3–2.3 s serial before planning (`request.ts:222`) on continuing turns; it is a utility call
  (not a planner call): 5 of the 24 model calls were relation/title calls.
- **Planner model time:** ~88% of server time (D). Calls per turn is the dominant latency term; tokens per call second.

### B4. Options

| | Change | Deterministic effect (M) | Expected (H/E), to be measured | Risk |
|---|---|---|---|---|
| B-0 (P0) | Log per call `[attempt, input, cached, schemaHash8]` in `[assistant.planning]` and `turn-timing` | Settles B2 | — | none |
| B-1 (P0) | Static-first input: `ownerOperations`, `capabilityDefinitions`, `workflowAuthoring`, reader contracts first; `now`, tenant data, request, attempt data last; `now.utc` to the minute | Input stays identical for ~40k more chars between calls of a turn and across businesses (prior §11.2: 81.8k chars universal) | Higher cached share where the schema is stable | Characterization diff shows moved paths only |
| B-2 (P1) | **Attempt-invariant schema.** Keep the `action` enum constant (the server already refuses search at the limit; add the same refusal at the last attempt) and make `presentation` a generic composition contract whose dataset ids/fields are checked by the server (it validates at `finish` already) instead of an enum per offer | Same schema bytes on every call of every turn (for a given entitlement and switch set) | Removes the per-read prefix break (if H holds) | The model loses enum-level guidance on dataset ids; more server refusals → evaluate repairs |
| B-3 (P1) | Reusable instructions as a developer message at the start of `input` (provider guidance); `prompt_cache_key` = a platform-level constant (no tenant data) | — | Routing stability; future-proof for models that append `instructions` | Prompt text unchanged; ordering only |
| B-4 (P1) | Batched reads (A2-b) | Fewer calls on multi-part analytics (R1: 5→3, R2: 4→2 by construction) | −24–27k input tokens and −3.5–6 s per avoided call (D-based E) | Live check that the model batches |
| B-5 (P2) | Prior §14 F (compact unavailable list) and module-scoped instruction text | ≤4% today | — | as prior report |

---

## 4. Prioritized sequence

Each step is independent, reviewable and reversible. The characterization path diff (prior §11.3) gates every
input change.

**P0 (deterministic; no prompt growth; no new calls)**
1. **P0-1 Measurement**: per-call usage and schema hash in planning telemetry (B-0). Files: `service.ts` (`askModel`,
   `trackPlanning`), `turn-timing.ts`. Acceptance: one line per turn with an array of per-call numbers; no text.
2. **P0-2 Health classification** (A5). Files: `assistant-error.ts`, throw sites in `service.ts`, `persistence.ts`,
   `tracking/capabilities.ts`, the coverage test. Acceptance: a `check_failed` refusal records `refused` (neutral);
   exhausted repairs and provider failures remain failures; HTTP 400, no charge and the stream event are unchanged.
3. **P0-3 Answer, do not throw, after repairs when data was read** (A2-a). File: `service.ts` (`repairProposal`,
   `askModel` filter). Acceptance: R1 with a third refusal answers from `orders.count`; with nothing read it still
   refuses.
4. **P0-4 Five-block priority assembly** (A4). Files: `service.ts` `finish`, `blocks.ts`. Acceptance: every
   combination keeps Sources and currency parts; R4 flips.
5. **P0-5 Static-first input and `now` to the minute** (B-1). File: `service.ts` `askModel`. Acceptance: path diff
   shows moves only; B1 table shows input shared up to the tenant block.
6. **P0-6 Capability report** (A6). File: `agent-report/capabilities.ts`. Docs only.

**P1 (schema additions; live evaluation required for quality claims)**
7. **A1-a** actor reading with evidence on automation intent; ambiguous → clarify; reading shown as first assumption.
8. **A2-b / B-4** batched analytics reads within `MAX_SEARCHES`.
9. **A2-c + A3-b** request coverage (`covers`) with server checks against the metric catalog.
10. **A3-a** owner-declared evidence class for record groups.
11. **B-2** attempt-invariant schema, **B-3** developer-message layout + platform cache key (after P0-1 data).
12. **A3-c** product-interest coverage migration (existing design; owner approval for the migration).

**P2**
13. Group plan steps by capability (A1 display); data-only surface when the message is kept (A4); period captions (A3-d);
    prior F/module-scoped text.

---

## 5. Expected impact

| Step | Correctness | Context / cost / latency |
|---|---|---|
| P0-1 | — | Makes every later claim measurable |
| P0-2 | Health stops counting correct protections as failures | — |
| P0-3 | Turn interrupted → partial honest answer (R1 variant) | — |
| P0-4 | Sources never lost from screen, stored text and copy | — |
| P0-5 | none (moves only) | ~40k more stable chars per call (M); cached share: unknown until P0-1 |
| A1-a | No plan card without a quoted reading (guaranteed); ambiguity → question (live) | +~100 output tokens on plan turns (E) |
| A2-b | Multi-part analytics no longer limited by refusals of one query | −1 to −2 planner calls on multi-part analytics (structural); ≈−25k tokens and −3.5–6 s each (E from D) |
| A2-c | "Not read" vs "unavailable" separated and checked (guaranteed for listed parts; listing is live-evaluated) | +1 targeted call only when a listed part was skippable |
| A3-a | Owner statements labelled as owner's | negligible |
| B-2/B-3 | none | Possibly most of each call cached (H); latency effect unknown (P: not guaranteed) |

## 6. Deterministic guarantees vs live evaluation

| Guaranteed by server code once implemented | Needs live model evaluation (paid, owner approval) |
|---|---|
| A plan card always carries a quoted reading; `unclear` never yields a plan | That the model says `unclear` for ambiguous sq/en/it wording and `customer_agent` for explicit agent requests |
| A refused query never prevents the other queries of a batch | That the model batches the parts of a request |
| An "unavailable" claim for an available metric is refused; a skippable "not read" gets one repair | That the model lists every part of the request in `covers` |
| Sources and currency parts are never dropped | — |
| Restrictions are neutral in Health | — |
| Prompt bytes moved, not changed (path diff) | Cached share, latency and answer quality after B-1/B-2/B-3 |

## 7. Regression tests and acceptance

- Flip R1–R4 in `turns.eval.ts` into `src/lib/business-assistant/*.test.ts` regressions as each fix lands (R1: the
  third-refusal variant answers; R2 with A2-c: repair asks for `items.*`; R3 with A1-a: no `actor` → clarify; R4: Sources kept).
- A1-a fixtures: ambiguous (sq "Bëj një plan për klientët që pyesin për dërgesën", en, it), explicit agent behaviour,
  business advice, a negation ("not the agent, for me"), a follow-up referring to an earlier plan, an expired/replaced
  plan. Test data only; no runtime phrase lists.
- A2-b: a batch with one invalid query; a batch exceeding the remaining searches; dedupe against an earlier search.
- A5: one test per `kind`, asserting exit, reason, HTTP status and billing.
- B-1/B-2: characterization path diff; the 63 context scenarios still keep every available contract.
- Live acceptance (later, budget-capped): the five smoke questions and V1/V2/V5 in three languages; compare
  `[assistant.planning]` per-call numbers with this report's baseline (482,959 input / 70,198 cached / 19 planner calls).

## 8. File ownership and conflicts with the progressive-rendering work (Claude CLI)

| File | Used by | Conflict risk |
|---|---|---|
| `service.ts` `finish`, `withSupplementaryData`, `currencyPartsOf` | P0-4 here; Stage 1/2 read-data sectioning there | **High**: land P0-4 first or rebase on Stage 2; review together |
| `blocks.ts` (`MAX_BLOCKS`, `parseBlocks`) | P0-4 | Medium: Stage 2 may change stored block shapes |
| `service.ts` `askModel`, `runSearch`, `planAttempts`, `repairProposal` | P0-1, P0-3, P0-5, A2-b | Low: the streaming code emits from readers/status, not from the request body; the streaming metering baseline tests must keep their token fields |
| `turn-timing.ts` | P0-1 | Medium: shared timing; additive fields only |
| `stream-*.ts`, `read-data.ts`, `route.ts`, panel components | not touched here | — (A5 leaves `assistant.stream` as is) |
| `automation-intent.ts`, `action-plan.ts`, `model.ts`, `analytics/*`, `reader-contracts.ts`, `readers.ts`, `citations.ts`, `assistant-error.ts`, `tracking/*`, `agent-report/capabilities.ts` | here only | none known |

## 9. Heuristic check (AGENTS.md)

The flows touched here interpret meaning only through model-written structured fields, which the server checks. No
regex, phrase list or language branch interprets owner intent in `service.ts`, `model.ts`, `automation-intent.ts`,
`request-relation.ts` or `action-plan.ts`. The regexes present are format checks: CSV file names
(`/\.csv$/i`), reason sanitizing, and the cite-marker syntax `[c1]`. `readIndependence` uses `message.includes(evidence)`
as a verbatim-evidence check, not as interpretation. Nothing in this report adds one; A1-a reuses that verbatim check.

## 10. Artifacts

- `benchmark/assistant-context/turns.eval.ts`: R1–R4 and the per-call anatomy (outside `npm test`, like the rest of the
  benchmark).
- This report.

---

# Part II: second batch (17 December, after the owner's review of 2e9d5c21)

Scope approved by the owner: implement P0-1, P0-2 and P0-6 only, in separate commits; research the shared intelligence
core across both agents; revisit P0-3, P0-4, P0-5, batched reads, stable schema and intent/coverage before asking for
the next implementation approval. No paid model calls, production reads or writes, migrations, switch changes, merge,
push or deployment. Branch `research/intelligence-context-2026-12-17` (local only).

| Commit | What |
|---|---|
| `6f1f9b58` | P0-1 per-call planner telemetry |
| `cd0a8278` | P0-2 Agent Health failure classification |
| `bbce261c` | P0-6 capability report corrections |
| `3a4d92b5` | R5–R7 deterministic characterizations (harness only) |

## 11. What was implemented

### 11.1 P0-1: per-call planner telemetry (`planner-calls.ts`, `service.ts` askModel/trackPlanning)

`[assistant.planning]` gains, per planner call, in order: attempt index, duration (ms, measured around
`responses.create` only), completed/incomplete/failed, the model id the provider returned (validated as a code, else
null), a 12-hex sha256 fingerprint of the response schema and of the instructions, and the call's own `input`,
`cached`, `output`, `reasoning` tokens. Also `cache` (the settings sent: `{key: false, retention: "provider_default"}`,
which is what is sent today) and `usage` = reconciliation with the turn sums.

| Requirement | How it holds | Test |
|---|---|---|
| Unknown usage stays unknown | `callUsage` returns `null` per missing/non-numeric field; a thrown call is `failed` with all four null | `planner-calls.test.ts` (unit + throw path) |
| Reconcile with turn metering | `reconcilePlannerCalls` sums the per-call values (null adds 0, as the turn sums already do) and reports `ok`, `failed`, `unknown` per field; the turn sums and `turnTiming().planner` are unchanged | read→answer path: per-call sums = `tokens` = timing; failure path: `usageUnknown: 1` = 1 failed call |
| Billing and timing semantics unchanged | No change to `planning.usage`, `modelStarted`, `timed(...)`, `turn-timing.ts`, `ai/usage.ts` | Full suite; `response-contract.test.ts` timing assertions unchanged |
| No prompt/answer/business data | Only codes, numbers and hashes; test asserts the request and answer text are absent | `planner-calls.test.ts` |
| Prompt, schema, model, cache configuration unchanged | The request object is the same literal, now typed `ResponseCreateParamsNonStreaming`; the planner-input characterization snapshot passes unchanged | `business-assistant` suite (1,014 tests) |

Review correction (`34244554`): the first version built the request outside the `planner_model` timing window; it is
built inside it again, and every telemetry step runs in `recordCall`, which never throws. 33 planner request bodies
(R1–R7, fixed clock) are byte-identical at `2e9d5c21` and after the change.

What it does **not** give yet: a measured cache hit per call in production (needs a deploy and real turns), and the
same telemetry for the Customer Agent or other Model Port callers (see §12, item 1).

### 11.2 P0-2: Agent Health failure classification (`failure-kind.ts` and its throw sites)

Kinds, set by the code that throws (a non-enumerable mark; the first, innermost mark wins):
`restriction`, `model_contract`, `provider`, `infrastructure`.

| Throw site | Kind | assistant.planning | assistant.turn |
|---|---|---|---|
| `assertEnabled`: module not in package / external catalog (pre-write; now also `withOutcome(…,"failed")`) | restriction | **refused** (neutral), `module_off` / `external_catalog` | **refused** (neutral) |
| `prepareOperation` external catalog (V10): `OperationError` with the non-enumerable `restriction: "external_catalog"`, outcome `failed` (operationTicket) | restriction | **refused** (neutral), `external_catalog` | **refused** (neutral) |
| Any other `OperationError` (`check_failed` default, `unauthorized`, `limit`, …), even with outcome `failed` | — | gave_up | read_failed / interrupted |
| A marked restriction with outcome `uncertain`, or after a possible change without `failed` | — | gave_up | interrupted |
| Repairs exhausted (`repairProposal`, `repairWorkflow`), unreadable JSON | model_contract | gave_up, code unchanged | read_failed/interrupted, `model_contract:<code>` |
| Response not `completed`; provider status / timeout | provider | gave_up `model_incomplete` / `model_call_failed:provider_503` | `provider:<code>` |
| Missing API key; any other throw in the planner | infrastructure | gave_up `<stage>:<code>` (was `error`) | `infrastructure:<code>` |
| Unmarked errors elsewhere | — | unchanged | unchanged (`code` or `stage:code`) |

Operation preparations (`assistant.<operation>`) gain the neutral exit `restricted`, decided by a classifier the
Assistant passes to `trackAssistantPreparation` (tracking/ keeps no domain import; dependency rules unchanged).

Review correction (`ad9280b8`): the first version (`cd0a8278`) also took the codes `check_failed`, `unauthorized` and
`limit` as restrictions. `check_failed` is `OperationError`'s default and also covers invalid model input
(`configuration-policy.ts`) and failed reads/writes (`plans.ts`, `removal.ts`); `unauthorized` also covers a failed
membership read (`access.ts:17`). Only throw sites that name the restriction count now.

Safety argument: `isHarmlessRestriction(error, effectPossible)` requires the restriction mark, and returns false for any `uncertain` outcome, and when an
effect was possible it requires the throw site's explicit `failed` outcome. `turnFailureEvent` uses `!readOnly` (the
existing `markPossibleEffect` state) as `effectPossible`. Nothing reads HTTP status or message text. The HTTP response,
the stored reply, billing, the stream event and execution paths are not touched (the functions only choose the
tracking point and reason).

Tests (`failure-kind.test.ts`, 13): the exits' outcomes; restriction refused with/without possible effect; same code
after a possible change → interrupted; uncertain never refused (even when marked); non-restriction codes stay
failures; kinds in the reason; unmarked errors keep today's codes; through the real planner: V10-shaped refusal →
planning `refused` + operation `restricted`, exhausted repairs, provider 503, unknown throw, incomplete, unreadable.
Registry snapshot updated only by the new neutral exits.

Not covered: the Customer Agent's failure reasons (§12, item 11), and the `assistant.stream` `failed` exit (already
neutral, kept). Health dashboards read existing exits generically; the new points get labels in `tracking/labels.ts`.

### 11.3 P0-6: capability report

Streaming line `jo` → `pjes` (live for every owner since 16 Dec 23:10 UTC; no text streaming, no server Stop; reload,
disconnect, mobile, VoiceOver open). New Progressive Verified Data line (`pjes`, admins only since 17 Dec 01:18 UTC,
5 production turns, median first data enqueued at 4.75 s server-side, browser delivery not measured, G1 not run, G2
partial). Analytics and Step 1c: migrations `20261219120000` and `20261219130000` are applied (per
`assistant-generative-ui-audit.md`, production list before §19.23). Known limitation of multi-part requests added.
`mainProblems`: incomplete multi-part analysis; Health counting restrictions as failures (kept as a problem because
P0-2 is local only). Nothing raised for proposed or deterministically characterized work.

## 12. Shared intelligence core: what exists, what is duplicated, what can be shared

Production paths inspected. **Customer Agent**: Meta/WhatsApp webhook → `handleInboundMessage` → queue
(`enqueueWorkflowMessage`, `claim_workflow_transport`, 5–15 s coalescing) → `processConversation`
(`orchestration/conversation.ts`): parallel context reads → `interpretCustomer` (one structured observation, direct
OpenAI call) → deterministic `transition`/`execute` → optional `reread` → `composeProcessReply` (one structured reply,
direct OpenAI call) with one recomposition when refused and time remains → send. **Business Assistant**: route →
`planRequest` → up to 5 planner calls, one model-chosen read per call → `finish` → persistence/stream.

Classification: **BA** Business Assistant specific; **CA** Customer Agent specific; **SP** existing shared platform
intelligence; **RS** potentially reusable shared intelligence.

| # | Area | Business Assistant today | Customer Agent today | Shared today | Class of the improvement | Benefit to both? |
|---|---|---|---|---|---|---|
| 1 | Model Port and per-call telemetry | Planner calls `responses.create` directly (known `model-through-port` violation); P0-1 per-call log | `interpret.ts`, `respond.ts`, `selection.ts`, `catalogs/retrieval.ts` direct (known violations); trace keeps input/output only, no cached/reasoning | `ai/model.ts` port (`structured`/`text`, used by request-relation, reflection, reply-suggestion…); `meteredFetch` meters every call into `ai_usage_daily` incl. cached | **RS**: move per-call fields (attempt, fingerprints, cached, reasoning, model, status) into the port or `meteredFetch`, keyed by role. Requires separate integration per caller | Yes, directly (observability for both). Platform change → separate approval (Stage 2 spec F1 reaches the same conclusion for streaming metering) |
| 2 | Prompt caching and context engineering | ~49k static instructions; `now.utc` at input char ~176; schema varies per read; no `prompt_cache_key` | `respond.ts` puts the static core first on purpose ("every business shares that prefix"); owner policy/training follow; no key | None | **RS** for the mechanism (cache key policy per role+business, retention, measuring via item 1); **BA**/**CA** for layout (each prompt's own order) | Yes, but measured per agent; customer replies are higher-volume, so the absolute saving is likely larger there |
| 3 | Sequential vs parallel tool execution | Model picks one read per call; sequential by construction | No model tool loop: server prefetches context in parallel (`Promise.all` for business, domains, training/documents, grounding) and executes transitions deterministically | Grounding `project()` returns `status: partial` + reason per source | **BA** (batching model-requested reads); the CA pattern (parallel prefetch with per-source partial status) is **RS** as a convention, not an executor | No executor to reuse; the partial-status convention benefits both |
| 4 | Tool contracts, validation, repair budgets | Zod contracts, 5 attempts, 2 proposal + 2 workflow repairs, refusals as codes | Zod contracts (`observation`, `replyModelSchema(spec)`), deadline-based: one recompose (`RECOMPOSE_BUDGET_MS`), one reread | `model-schema.ts` (strict JSON schema from Zod), `ReplyUnavailable`/`AssistantError` contract codes | **SP** for schemas; budgets stay **BA**/**CA** (count-based vs deadline-based for a reason: the owner waits; the customer channel has a window) | Schema tooling yes; budgets no |
| 5 | Intent resolution | Planner proposal + `request-relation` (utility role, `message.includes(evidence)`) | `process_observation` with handles resolved by the server; asks with dispositions | Both use "model reads, server validates identities" | **BA**/**CA**; the rule (structured reading + server identity check + quote provenance) is **SP** policy (AGENTS.md) | No shared code to extract; shared tests of the principle (R6) |
| 6 | Evidence and fact classification | `EVIDENCE_CLASSES` on reader facts; citation/fabrication counters; no owner-declared class (A3) | Facts carry quotes checked by `quotes()` (fold marks/case); live values and catalog slots rendered by the server | Two evidence-quote helpers: `quotes()` (CA) and `includes` (BA request-relation) | **RS**: one provenance helper (folded quote match) used by both; the evidence class vocabulary stays BA | Yes (consistency); behavior change for BA request-relation → separate approval |
| 7 | Knowledge retrieval | `readRecords` of knowledge (raw records) | `business-grounding` + `processGroundingContext` (semantic ranking, pinning, bounded lists, partial on failure) | `selectSemanticCandidates` (port bypass) | **RS**: the Assistant could read knowledge through the same grounding read; separate integration | Mostly BA gains; CA unchanged |
| 8 | Conversation memory | Last 8 stored turns (`modelHistory`), `uiContext`, recovered plans | Last 12 messages, `profileMemory`, open asks, request history, resume | None | **BA**/**CA** (different subjects: owner workspace vs customer conversation) | No |
| 9 | Capability awareness | `capabilityDefinitions`, `assessBusinessCapabilities`, `assertEnabled` | Module checks (`CapabilityEnforcementError`), handoff policy, selling policy | `registry/business-capabilities`, `capabilities/assessment` | **SP** already | — |
| 10 | Learning from business outcomes | Reflection, `measured_outcome`/`lesson` (proactive phases) | Training examples, conversation-training analysis, conversation-learning (Instagram history) | None between them | **RS** in the long run (lessons from customer outcomes informing replies); no code to share today | Yes, later; needs a design of its own |
| 11 | Failure classification and Agent Health | P0-2 kinds (local) | `InterpretationUnavailable` reasons (`budget`, `configuration`, `incomplete`, `invalid_output`, `provider`), `ReplyUnavailable` codes, `customer.reply` exits incl. `recomposed` | `failureCode`, `withOutcome/outcomeOf`, `tracking/capabilities.ts`, labels | **RS**: the four kinds map 1:1 onto CA's reasons (configuration→infrastructure, provider/budget→provider, invalid_output→model_contract); a shared vocabulary in `tracking/` (codes only) would let Health compare agents | Yes; CA mapping is a separate change (CA behavior untouched now) |

Conclusions:
- **Benefit both directly, one platform change each**: per-call telemetry in the port/meter (1), cache-key policy and
  its measurement (2), failure-kind vocabulary in tracking (11), one quote-provenance helper (6). Each needs owner
  approval as shared infrastructure and parity tests over every caller.
- **Separate integration per agent**: prompt layout (2), knowledge retrieval for the Assistant (7), CA failure mapping (11).
- **Must stay domain-specific**: planner loop and budgets (4), memory (8), intent contracts (5), evidence classes (6).
- No unified planner is proposed. The two agents' loops differ for real reasons (model-chosen reads vs server-driven
  transitions; owner waits vs customer window).

## 13. Part C: the proposed fixes, revisited

### 13.1 P0-3 repair exhaustion (R5)

Current behavior (`turns.eval.ts` R5, fixture business, scripted model):

| Case | Calls | Result today | Readings used |
|---|---|---|---|
| Three refusals, nothing read | 3 | throws AssistantError (`unsupported_search`) | — |
| One read, then three refusals | 4 | throws; the read is discarded | no |
| Three reads, refusal, refusal on the 5th (last) call | 5 | **no throw**: generic "Nuk arrita ta përcaktoj veprimin…", `answered: false` | no |
| Repeated identical search | 4 | throws (`repeated_search`) | no |
| Non-read action refused thrice (possible effect marked) | 3 | throws (`unregistered_operation`), no write | — |

Budget proof for the proposed fallback. `askModel` is called only from `planAttempts`' loop (`attempt < 5`), once per
iteration; the fallback is placed **after** the loop/at the exhaustion throw and composes from data already collected
**without** a model call. Therefore calls ≤ 5 always; R5 "ceiling" asserts ≤ 5. Eligibility, all deterministic:
1. `planning.readUnits`/reader datasets non-empty (no readings → today's refusal, unchanged);
2. no possible effect in the turn (`markPossibleEffect` not called: only `search` and plain `clarify` were handled);
   otherwise today's refusal/uncertain path, never an answer;
3. the reply says which parts were not completed (codes → owner text from the server, not the model) and is stored
   with `answered: false` and its own Health reason (`gave_up` with `partial_from_readings`), never as `answered`.
Case "refusal on the final attempt" then returns the readings instead of the generic text; case "no remaining model
calls" is the same path. An execution failure is never converted: condition 2 excludes it. Still open: the server
text for "what was not completed" must not interpret the request (it lists the refused reads by their codes).

### 13.2 P0-4 Sources omission

R4 shows `parseBlocks` cuts to `MAX_BLOCKS` (4) before filtering. Preserving Sources by ordering alone would push out
another requested block (e.g. currency split or a table). Requirements for the fix, to be tested on the real `finish`
path with real block types (table, chart/surface, currency parts, metrics "Burimet", Stage 1 supplementary section):
- never drop a requested data block silently: when over the limit, the Sources content folds into the text appendix
  (already rendered for history/copy) or the lowest-priority block reports `not_retained:*` as Stage 1 does;
- currency separation, provenance, history (`storableBlocks`), copy and the native app parse must see the same set;
- Stage 1 supplementary dispositions (`bound`/`sectioned`/`not_retained`) unchanged.
Owner/Claude CLI coordination needed: `research/full-progressive-rendering` (5b039844) documents the same cut and that
it removes the sources from the stored text; Stage 2 spec keeps `MAX_BLOCKS` 4. **Not implemented**; proposal is to
let Claude CLI own `blocks.ts`/`finish` changes with this branch providing the test cases.

### 13.3 P0-5 static-first context

Moving fields, not changing them: move `now` (and other per-call fields: `attemptsRemaining`, `searchesLeft`,
`uiContext`, `history`, `request`) after the static `data`/`readers` parts, with the same names and values;
**keep `now.utc` to the second** (no demonstrated reason to round). Preconditions: P0-1 deployed and a baseline of
per-call `cached` measured from production logs; the planner-input snapshot then changes by order only (a test can
assert key-set and values equal). Expected effect is unproven until measured (§3 B2); the stable prefix length is
not evidence of savings.

### 13.4 Batched reads (high-priority P1 candidate)

Findings:
- **Independent vs dependent**: analytics reads with distinct metric/period/compare are independent; `order_detail`
  after `orders` search depends on ids from the first; `follow_up`/`understanding` reads are independent of
  analytics. A batch must be declared by the model as a list in one proposal; the server accepts it only when no
  item references an id not already in context (deterministic check on args), otherwise only the first item runs.
- **Partial acceptance**: each item passes `readerArgs`/contract separately; refused items return their codes in the
  same repair message without consuming an extra attempt per item; accepted items run.
- **Deterministic ordering**: results are merged in the model's declared order regardless of completion order;
  `searchKeys` dedupe within the batch and against earlier reads (same `repeated_search` rule).
- **Concurrency/budgets**: cap the batch at the remaining `MAX_SEARCHES` (no increase); bounded concurrency (≤3),
  each read under the existing reader timeout; evidence budget applied once over the merged facts in declared order.
- **Tenant isolation**: unchanged; every reader already takes `access.businessId` from the ticket, never from args.
- **Progressive Verified Data / Stage 2**: `readDataCollected` is called per read today (`service.ts` ~:995); with a
  batch it must be called per item in declared order after all complete, or per item on completion with a stable
  sequence id. Stage 2's hook signature change (`searched`, kinds before this read) must define "before" for a batch:
  proposed = items earlier in the declared order. Needs Claude CLI's agreement before either lands.
- **Customer Agent reuse**: no executor to reuse (CA has no model-driven tool loop); its parallel prefetch with
  per-source `partial` status is the convention to copy.
Not every group can run in parallel; the check above is what decides, not the model.

### 13.5 Stable schema (R7)

R1's five calls produce **3 distinct schemas**: 1,621 chars (no presentation), 3,346 (presentation offer: 1,694
chars, 14 enum/const values naming datasets/fields), 3,321 (attempt 4: 19 actions, search removed). Stabilizing:
- Action enum: keeping all 21 actions and enforcing "no search on the last attempt" server-side loses only a
  schema-level guarantee that the server already checks (`search_limit` repair) → cheap, but a refusal on the last
  attempt costs the turn (R5 "final") unless P0-3 lands first. Keep the enum filter until P0-3 is in.
- Presentation: replacing the 14 enum values by free strings validated after the fact removes the model's
  constrained decoding to real dataset ids; the server check (`answerContract` parse) would refuse instead, i.e. more
  repairs. Not proposed: the validation loss is real and the cache gain is unmeasured. Revisit with per-call `cached`
  data (P0-1) showing the schema change actually breaks the cached prefix (placement is undocumented, §3 B2).

### 13.6 Intent and request coverage (R6)

Deterministic guarantees vs model-dependent behavior:
- A verbatim (or folded) quote guarantees **provenance** only: R6 shows a negated sentence, a rejected earlier option,
  an ambiguous "atë" and a continuation "vazhdo" all pass `quotes()`; only fabrication fails. So a quote cannot be
  proof of semantic intent, for either agent.
- A model-declared coverage list is checked only against itself. The server can guarantee: every declared part is
  answered or explicitly marked not read/unavailable (with codes); the declared metric ids exist and their status is
  known (`METRICS[...].status`); a part declared "unavailable" while `available` is refused. It cannot guarantee the
  list is complete; that is model-dependent and needs live evaluation with paraphrases, negations, ambiguous
  references and continuations (AGENTS.md test rule).
- No keyword routing or extra model call is proposed.

## 14. Revised implementation sequence (for approval)

1. Deploy P0-1/P0-2/P0-6 (after review). Measure 3–7 days of per-call `cached` and Health reasons. Gate for 5 and 6.
2. **P0-3** partial answer from readings (13.1), with R5 turned into regression tests (calls ≤ 5, no answer after
   possible effect, `answered: false`).
3. **Coverage contract** (13.6): declared parts must each be answered or explained with codes; server refuses
   "unavailable" for available metrics. Live eval required.
4. **P0-4** with Claude CLI (13.2), on the real `finish` path.
5. **P0-5** move-only reorder (13.3), only if step 1 shows misses after the instructions.
6. **Batched reads** (13.4) after Stage 2's hook lands, with the batch semantics agreed.
7. Shared core (each a separate owner approval): per-call telemetry in port/meter (§12-1); failure-kind vocabulary
   in tracking + CA mapping (§12-11); one provenance helper (§12-6); Assistant knowledge through grounding (§12-7).
Not proposed: stable presentation schema (13.5), larger MAX_SEARCHES/attempts, keyword routing, extra model calls.

## 15. Verification (this batch, local)

| Check | Result |
|---|---|
| `vitest run` (whole repo) | 627 files passed, 19 skipped; 5,061 tests passed, 165 skipped, 16 todo |
| `tsc --noEmit` | clean |
| `eslint` | 0 errors; 17 warnings, none in changed files |
| `depcruise --ignore-known` | 1 error in an untouched file (`business-intelligence/transcription.ts`, already a known violation; resolved differently through this worktree's symlinked `node_modules`) |
| `aib:smoke` | 1 failed / 93 passed: the known failure since f4e20eba (stale replays), unrelated |
| Replays `turns.eval.ts` | 13 passed (R1–R7) |
| `next build` | succeeded |

No paid model calls, no production reads or writes, no migrations, no switch changes, nothing pushed.

## 16. Unresolved risks and live-evaluation requirements

- P0-1: the `cached` figures per call are only as good as the provider's reporting; whether the schema is part of
  the cached prefix remains undocumented (needs production per-call data after deploy).
- P0-2: Health dashboards may group by exit; `refused`/`restricted` are new neutral points. Check the Shëndeti view
  after deploy. Customer Agent failures are still unclassified by kind.
- P0-2 relies on throw sites marking outcome `failed`; a future restriction thrown after a write without the mark is
  (correctly) counted as a failure, so restrictions added later must mark at the right site.
- P0-3/coverage/intent: model-dependent; needs live runs with paraphrases, negations, ambiguous references,
  continuations and expired proposals before any claim (≈$1–2 budget, owner approval).
- P0-4 and batched reads overlap Claude CLI's Stage 2 (files below).
- Capability report reflects 17 Dec facts; Progressive Verified Data and streaming G2 items remain open.

## 17. File overlap and integration with Claude CLI

| File | This branch | Claude CLI (`research/progressive-tool-results`, `research/full-progressive-rendering`, uncommitted panel work) | Plan |
|---|---|---|---|
| `business-assistant/service.ts` | askModel request/telemetry (~550–620), repair throws (~486–512), planRequest catch (~1193), trackPlanning, prepareProposal classifier (~1285) | Stage 2: `readDataCollected` (~:739) and its call (~:995) | Disjoint hunks; Stage 2 spec already says land its `service.ts` hook last. Merge this branch first, rebase Stage 2, re-run the characterization snapshot |
| `business-assistant/ticket.ts`, `persistence.ts`, `failure-kind.ts`, `planner-calls.ts` | changed/new | untouched | none |
| `tracking/assistant-events.ts`, `tracking/capabilities.ts`, `tracking/labels.ts`, registry snapshot | new neutral exits | untouched (Stage 2 says no tracking changes) | none; registry snapshot regenerates on rebase |
| `agent-report/capabilities.ts` | P0-6 | likely to edit the same streaming/PVD lines when Stage 2 ships | whoever lands second rebases the two lines |
| `blocks.ts`, `finish` (P0-4) | tests only (R4) | owns the five-block analysis | Claude CLI implements; this branch supplies cases |
| `read-data.ts` | untouched | Stage 2 allowlist | batched reads wait for it |
| `panel.tsx`, `globals.css`, `waiting-bubble.tsx` | untouched | uncommitted UI work | none |

---

# Part III: third batch (17 December): coordination plans (nothing here is implemented)

## 18. Stage 2 handoff (Claude CLI, `research/progressive-tool-results` fd8c43c9): root causes and plan

All four are confirmed on `main` at the cited lines.

| # | Root cause (verified in code) | Fix (owner: this workstream unless noted) | Planner input changes? | Test |
|---|---|---|---|---|
| S1 | `readers.ts:469` passes the reader's whole `output` to `collectDatasets`; `fit` (`:512–532`) may drop facts (`evidence_budget:`), so a dataset and its offer label can exist for evidence the model never saw | Give the builders the fitted fact set: a dataset is kept only when every fact it derives from was fitted (fact→dataset relation by cite key / finding id, set in code). No dataset is built from unfitted facts | Only on turns with a budget drop (0 of 247 reads in 45 days) | Invert CLI's S1 test; R-test: budget drop → no dataset, no label in `describeOffer` |
| S2 | `reader-datasets.ts:259` keeps the first holder of a positional key (`finding{i}_support`, `follow_ups`, …) | Content-derived keys within the key grammar: `finding_<8-hex of finding id>_support`, `follow_ups_<6-hex of args>`; orders keep their number. Analytics is already content-hashed | **Yes, every discovery turn** (offer ids) → path-diff characterization and snapshot update in the same commit | Invert CLI's S2 test; two discovery reads bind their own findings |
| S3 | `Metric`/`Chart` (`presentation-surface.tsx:30–57`) and `text.ts:66–77` render no evidence class | Renderer badge: CLI implements (display only), option (a) accept the analytics label repetition for now. Text form (`text.ts`, stored history): this workstream, with a path diff | Text form changes stored history text (model history on later turns) | Every component × evidence value; `verified` renders nothing |
| S7 | `reader-datasets.ts:127` `note.slice(0,160)` over parts joined with the stale notice last | Option A: order parts by importance (stale first), fit whole sentences only | Label text only on long notes | CLI's two S7 cases |

Order: S1 → S3 renderer (CLI, independent) → S2 → S3 text → S7. S1 first because any context reduction (P0-5,
batched reads) turns it live. CLI's Stage 2 guards (E-FRESH, E-FIT, E-STANDING, E-FIRST) stay until each fix lands;
their tests are expected to fail first when S1/S2 change the codes or keys, then are rerun with Stage 2's integration test.

## 19. P0-3 (approved for local implementation): constraints from S1/S2 and the finish path

- Readings used by the recovery: only those that already passed the evidence contract **and** fit (the turn's fitted
  facts and the datasets of reads whose reason is not `evidence_budget:`). Until S2 is fixed, at most the first read of
  a positional-key reader kind (same rule as CLI's E-FIRST), so a recovered answer cannot bind the wrong finding.
- Built through the existing `finish` path and its builders (citations, currency parts, Sources, Stage 1 section), no
  new presentation code; the recovery passes a server-composed message (codes → fixed owner text) to `finish`.
- Eligibility, budget and effect rules as §13.1; `answered: false`; telemetry `gave_up` with the original planner
  failure kept (`failure` unchanged) plus `recovered: partial_from_readings`.
- Coordination: CLI's S1/S2/S3/S7 and the Stage 1 supplementary section dispositions (`bound`/`sectioned`/
  `not_retained`) are inputs, not changed by P0-3. R5 becomes permanent tests on the real finish and persistence paths.

## 20. Contracts prepared for separate approval (not implemented)

Each lists what the server can guarantee deterministically and what stays model-dependent. None adds a model call,
a classifier or keyword routing.

**20.1 Coverage contract.** The answering proposal carries `coverage: [{ part, status, readings, code }]` with `part`
a short quote of the owner's words (provenance only), `status ∈ answered | not_read | unavailable | needs_clarification`.
- Deterministic: every `readings` id exists in the turn; `answered` needs at least one bound reading; `unavailable`
  for a metric is refused when the catalog says `available`; `not_read` while searches remain triggers one repair
  within the existing budget; the owner sees the not-answered parts in a server-written line.
- Model-dependent: whether the list names every part the owner asked for (a quote proves only that the words occur,
  R6). Live evaluation: multi-part requests, paraphrases, negated parts ("not the products"), continuations.

**20.2 Owner-declared evidence classification.** Knowledge records reach the planner raw (`readRecords`), with no
class. Proposal: a reader-level class `owner_declared` (owner-authored knowledge, owner answers to customer questions)
set in code from the record's source column, mapped to the protocol's `declared`; imported website/Instagram
knowledge keeps a separate `source_declared` (decision needed: one class or two).
- Deterministic: the class comes from the storage source, never from text. Model-dependent: none.

**20.3 Automation actor contract (V5).** `automation_plan` must carry `reading: { actor: agent | owner | staff,
evidence (quote), alternatives: [actor] }`; when `alternatives` is non-empty the server turns the proposal into the
existing clarification (no plan is built); `toActionPlan` merges behaviours that share one capability into one step.
- Deterministic: presence and shape, quote provenance, the clarification when alternatives are declared, the merge.
- Model-dependent: that the model declares the alternatives at all for an ambiguous "plan". Live evaluation with the
  two V5 phrasings and their paraphrases.

## 21. Context optimization: telemetry first

`benchmark/assistant-context/planner-calls-report.mjs <container.log>` groups the P0-1 per-call records by model,
attempt, schema fingerprint, instructions fingerprint, cache configuration, cold / warm-from-earlier-turn /
subsequent-in-turn (approximated per business and instructions fingerprint within a retention window), repairs and
reader pattern, with input and cached sums, unknown counts and reconciliation. It reads a saved log only. Its output
is observational; P0-5 needs a before/after comparison on the same traffic mix, not a correlation between groups.
The constrained presentation schema stays (§13.5).

## 22. Batched reads (high-priority follow-up, design only)

To be coordinated with CLI before code: evidence fitting runs once over the batch in the declared order (S1 rules);
dataset ids content-derived (S2) before batches allow two reads of one kind; partial acceptance per item with codes;
progressive emission per item in declared order with a stable sequence id (Stage 2 hook); E-FIRST/E-FRESH semantics
defined for "earlier in the batch". No change to MAX_SEARCHES or attempts.
