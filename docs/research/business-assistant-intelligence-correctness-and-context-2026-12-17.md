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
