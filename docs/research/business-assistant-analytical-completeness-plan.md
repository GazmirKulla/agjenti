# Business Assistant: analytical answer completeness (P1.2): characterization and scoped proposal

2026-12-16. Branch `fix/assistant-narrative-persistence`, after P1.1 (`448fc91e`). Characterization and proposal
only: **no analytical behaviour was changed.** No model call, no production read or write. The one deterministic
test added (`analytical-completeness.characterization.test.ts`) pins today's behaviour.

## 0. Evidence base and its limits

| Source | Used | Notes |
|---|---|---|
| The four Zana Store cases | as described in the task brief | The stored turns were **not read**. A read-only production query was declined in this session. Statements about which readers ran, or what the model wrote, are therefore **unverified** and marked (U). |
| Code on `main` `54758296` + P1.1 | read and tested | Marked (V) when verified by reading code or by a deterministic test. |
| Earlier audits | `information-coverage-audit` §6, §8, §9; `intelligence-reuse` §3, §6 | Not repeated. Cited where relevant. |

To verify the (U) items, read these (read-only, needs approval):
- the four turns' `assistant_messages` (`content`, `blocks`);
- their `capability_events` for `assistant.reader`, `assistant.presentation` and `assistant.planning`;
- the `[assistant.planning]` lines in the Coolify container log, if the container still holds them.

## 1. What the platform already gives an analytical answer (V)

- **Typed evidence.** Every reader fact has:
  - a **class**: verified, customer_declared, ai_interpretation, recurring_observation, hypothesis, lesson,
    measured_outcome;
  - a **standing**: current, stale, superseded, incomplete;
  - a **cite marker**.

  Quotes are inserted by the server from quote markers. Sources: `readers.ts`; the prompt's evidence paragraph.
- **Discoveries** (`discovery` reader). For each finding it gives:
  - the statement, level and observation state;
  - support: supporting, contradicting and read customers;
  - the window;
  - the hypothesis's own test and what would contradict it;
  - a recommendation;
  - up to two customer quotes, each cited to its conversation.
- **Analytics.** 16 available metrics with exact, server-computed totals, groups, rankings and comparisons. Each
  carries its meaning, dimensions, coverage and exclusions (`analytics/catalog.ts`).
- **Follow-ups, readings, proposed actions with observed outcomes, experience counts and lessons.** Each reader
  states its own evidence class.
- **Presentation.**
  - Datasets are built by the server from those results (`reader-datasets.ts`).
  - Narrative prose sits between them. Since P1.1 it is stored whole in history and copy.
- **Rules the prompt already states:**
  - never present an AI finding as a fact or a statistic;
  - an improved outcome is not causation;
  - never turn separate counts of interest, questions and orders into a conversion rate or a cause;
  - say what is missing when a result is incomplete.

**What is absent (V, by reading the prompt and contracts):**
- No instruction to answer **every part** of a multi-part request.
- No instruction to say **whether a requested relationship can be established** from the results, as opposed to
  only not inventing one.
- No structure for plans beyond general formatting.

## 2. Case characterization

Categories:
- **GU:** genuinely unavailable
- **NR:** available, not retrieved
- **RU:** retrieved, not used
- **LP:** lost in composition or persistence
- **MS:** missing synthesis
- **UR:** unsupported relationship or cause
- **PD:** presentation deficiency

### Case A: "the three main sales obstacles, facts separated from hypotheses"

Observed (brief): two generic discovery cards and a short introduction; the obstacles themselves were not explained.

| Category | Finding | Status |
|---|---|---|
| PD | **The discovery datasets cover at most two findings and are titled generically.** `discoveryDatasets` takes `.slice(0, 2)` of the findings. Each card's label is the citation label: "Zbulim nga bisedat · <date> · klientët e lexuar", or "Hipotezë…". It never carries **what** was found. The card is a supports / contradicts / others distribution. A request for three obstacles can therefore show at most two cards, identical in title, with no statement. | V (test pins it) |
| RU | **The statement, class, support, quotes and hypothesis test reach the model as evidence**, the same data that made Case D work. A short introduction over two cards means this evidence was not written into prose. | V (evidence shape); U (what this turn received) |
| MS | **No synthesis step was performed:** ranking findings into "main obstacles", and mapping class to "verified fact" vs "hypothesis". The classes exist (`recurring_observation` vs `hypothesis`), but nothing asks the answer to group by them or to address the requested count. | V (absence of guidance); U (model behaviour) |
| NR | **"Sales" obstacles also need sales-side evidence:** orders trend (analytics), stalled orders and unanswered customers (follow_up), unanswered questions (`questions.customers`). Whether any was read is unknown; the request has 3 searches. | U |
| GU | Causes of lost sales are not recorded. No interest-to-order attribution (`coverage-audit` §1). An "obstacle" is at most an observation or hypothesis, never a measured cause. | V |
| LP | None on screen. History and copy could lose long prose (fixed in P1.1). The answer was short, so P1.1 is not the cause here. | V |

### Case B: "the relationship between customer questions and best-selling products"

Observed (brief): separate metrics, no explanation of a relationship or of whether one can be established.

| Category | Finding | Status |
|---|---|---|
| GU | **Unanswered questions are not linked to products.** `knowledge_requests` has no product column. `questions.asked` / `questions.customers` group by question, status and channel only. A per-product relationship between questions and sales cannot be computed. | V (schema + test) |
| NR | **What can be compared by product:**<br>- `items.units` (units ordered);<br>- `products.presented` / `products.referenced` / `products.requested` (agent evidence, not sales).<br><br>All share the `product` dimension. Discoveries may name products in their statements. | V (dimensions); U (what was read) |
| MS | **The answer should have said three things:**<br>- the two sets are recorded on different keys, so no relationship can be established from records;<br>- what each shows separately;<br>- which product-level comparison is possible: referenced/requested vs units, as co-occurrence only.<br><br>Nothing in the prompt asks for this "can it be established" statement. | V (guidance absent) |
| UR | **Correctly avoided.** The prompt forbids turning counts into a cause or conversion. The risk is the opposite one: silence instead of an explicit "cannot be established". | V |
| PD | **Two unrelated metric cards side by side suggest a comparison that the data does not support.** | U (exact blocks) |

### Case C: "a seven-day sales plan, evidence, priority and measurable outcome per action"

Observed (brief): failed under the previous contract (2,000-character message, unnamed repair). Not yet run under the
deployed contract.

| Category | Finding | Status |
|---|---|---|
| LP | **Before P1.1, a long plan written as narrative prose (> ~4–6k) lost text in history and copy.** Now it is stored whole up to about 12,000 characters of words. Beyond that the surface is refused and the ≤ 3,998 message is shown (`narrative_too_long`). | V (tests) |
| Contract | **Without a presentation offer, the plan must fit `message` ≤ 3,998 shown.** A 7-action plan with evidence, priority and metric is ~2,800–4,500 characters (estimate, ~400–650 per action). That is near the bound. Over it, the model now gets `message_too_long` with the exact limit and one repair, which is an extra model call. | V (contract); E (lengths) |
| NR | **The evidence spans several readers:** discovery, follow_up, analytics (orders, questions), action_outcome/experience/lesson (what worked before). With `MAX_SEARCHES = 3`, a plan can read at most three. | V (constant, test); U (what is read) |
| MS | **"Measurable outcome" can be grounded deterministically, but nothing asks for it.** A recorded analytics metric (catalog label) or an existing outcome measure (`action_outcome`) can serve. Otherwise the answer should state that the outcome is not measurable from records. | V (absence) |
| GU | Payments collected, realized revenue and product interest from customers' words are not recorded (catalog: `unavailable`). They cannot be outcome metrics. | V |

### Case D: "concrete explanations of two discoveries" (positive example)

| What made it work | Mechanism | Status |
|---|---|---|
| Specific observations | The discovery fact's statement and support counts | V (evidence shape) |
| Original customer quotations | Quote markers expanded by the server, cited to the conversation | V |
| Supporting evidence and limitations | support / contradicting / window, the hypothesis test, standing | V |
| The request named the subject (the discoveries) | One reader answers it, so the 3-search budget is not a constraint | V |

D shows that the evidence already suffices when the question maps to one reader and asks for explanation. A, B and C
fail at the edges:
- **A:** the cards' own titles and number;
- **B:** the absence of a shared key, unexplained;
- **C:** breadth across readers and length.

Nothing here argues for new intelligence infrastructure.

## 3. Scoped implementation proposal (for review; not implemented)

Ordered by value per risk. None adds a model call, a planning attempt, an output budget, a table or a dependency.

**S1. Discovery datasets say what was found (PD, A).** Deterministic, in `reader-datasets.ts` only.
- **Label.** Label each `finding<n>_support` dataset with the finding's own statement, cut to ≤ 120 characters,
  prefixed by its kind (observation / hypothesis) as server text. Today it carries the generic citation label.
- **Count.** Offer up to `min(findings, 4)` instead of 2, within `LIMITS.datasets` (8 per turn, shared).
- Statements are stored AI output and stay labelled as such; nothing is promoted to fact.
- **Context:** `input.presentation` grows by about 100 characters per offered finding. That is ≤ ~400 characters
  (E ~100 tokens) and only on discovery turns.
- **Test:** the characterization test flips from "generic, two" to "statement, up to four".

**S2. Relationship truth in contracts, not prose rules (GU/MS, B).**
- **Metric metadata.** State in the `questions.asked` / `questions.customers` metric metadata (`about` or
  `exclusions`) that questions are not linked to products or orders. Those strings are already generated into
  `input.readers`.
- **Prompt clause.** Add one clause to the existing evidence paragraph: when the owner asks how two things relate, say
  whether the results share a key that relates them. If they do not, say the relationship cannot be established
  from the records, and give what each shows separately.
- This is language-neutral: it is about keys and dimensions, not wording.
- **Context:** about +250 characters static. Measure with the prompt-size test before and after.

**S3. Every requested part addressed (MS, A and C).**
- **Prompt clause** in the same paragraph: answer every part the owner asked for, such as a requested number of
  items, a separation (verified vs hypothesis by the facts' class), or a field per item (evidence, priority, how it is
  measured).
- **Unanswerable parts.** When a part cannot be answered from what was read, say so for that part.
- **Measurable outcomes** name a recorded analytics metric or an action's measured outcome, or say that it is not
  measurable from records.
- **Context:** about +300 characters static.

S2 and S3 together are about 0.5k characters on a ~26k static prompt (about 2%). That is the only static growth
proposed. Alternatively, they can go only in the reader contracts' `about`, but S3 is not reader-specific.

**S4. Plans use what exists (C).** No new mechanism.
- With datasets offered, a plan is narrative prose between the datasets it cites. P1.1 now stores it whole. Without
  an offer, the `message` bound applies.
- **Decision for review:** whether a plan with no data offer may compose prose-only narratives. Today
  `no_data_bound` refuses them. Allowing that would be a protocol change, so it is not proposed now.

**Deferred (P2, needs its own approval):**
- A deterministic cross-metric dataset that joins two analytics results already read in the turn on a shared
  dimension (e.g. `products.referenced` and `items.units` by product). It is new code over existing outputs.
- Any change to `MAX_SEARCHES`. First measure searches per analytical turn from `[assistant.planning]`.

**Explicitly not proposed:**
- a planner or classifier call;
- report templates;
- forcing dashboards;
- business-, product- or language-specific logic.

## 4. Acceptance criteria and fixtures

**Fixtures.** Scripted-model runs through the real `planRequest`. The harness is `generative-ui.integration.test.ts`:
real readers, `applyCitations`, `finish`; stand-in database rows. Each case has synthetic reader rows in the readers'
real shapes and a scripted proposal. Fixtures are business-neutral. Their statements are placeholders, and each runs
in at least two languages.

| Fixture | Reader data | Scripted answer variants |
|---|---|---|
| F-A obstacles | discovery: 2 observations + 1 hypothesis, quotes; analytics `orders.count` with a previous period | complete / generic cards only |
| F-B relationship | `questions.customers` by question; `items.units` and `products.referenced` by product | "cannot be established" + separate facts / invented correlation |
| F-C plan | discovery + follow_up + analytics; 7 actions | narrative prose with cite markers per action / message-only > 3,998 |
| F-D explanation | discovery: 2 findings, 4 quotes | the current good shape (regression guard) |

**Deterministic criteria** (checkable in code, language-neutral):
1. **Evidence use.**
   - Every fact the fixture marks as required is cited: its id is in the turn's `cited` set.
   - `fabricated = 0`.
   - Customer words appear only through quote markers: `quoted ≥` required.
2. **No invented numbers.** Every number in the stored answer text appears in the turn's evidence values or the
   datasets. Dates, cite numbers and list ordinals are excluded.
3. **Discoveries presented meaningfully.**
   - Each offered finding dataset's label contains its statement prefix (after S1).
   - The findings shown are ≥ min(requested, available).
4. **Class kept.** A fact of class `hypothesis` is never offered or labelled as verified.
5. **Nothing lost.** The stored text contains every prose component whole and once (P1.1). Citations are listed in
   `Burimet`.
6. **Coverage stated.**
   - For an incomplete result (`complete: false`), the answer includes the reader's own coverage text or partial
     marker.
   - For a relationship without a shared dimension, the answer cites no derived number (criterion 2) and binds no
     dataset that combines both.
7. **Bounds and cost.** Model calls per turn stay ≤ today's for the same fixture, including no repair on the complete
   variant. The stored text is ≤ 12,000.

**Semantic criteria** (human review now; a paid graded evaluation only with approval and a budget, see
`intelligence-reuse` §11.4). Score each 0–2 per answer:
- every meaningful part of the question addressed;
- facts, observations and hypotheses distinguished;
- what the evidence supports and does not;
- recommendations tied to cited evidence;
- priorities and measurable outcomes when asked;
- missing information stated;
- no causal claim.

The fixture's "complete" variant must score 2 on all of them, and each degraded variant must fail at least the
criterion it targets. That proves the rubric discriminates.

## 5. Performance and context impact (proposal)

| Item | Static prompt | Per-turn input | Model calls | Output |
|---|---|---|---|---|
| P1.1 (done) | 0 | history ≤ before (measured) | 0 | 0 |
| S1 | 0 | +≤ ~400 characters on discovery turns (E) | 0 | 0 |
| S2 + S3 | +~550 characters (E; measure) | 0 | 0 expected. A plan that ignores the bound still gets one repair, as today. | may grow within existing bounds |
| Deferred P2 join | 0 | +1 dataset when two results share a key | 0 | 0 |

No claim of better reasoning, latency or cost is made without a post-deploy segment. Compare `assistant.presentation`
reasons and `assistant.planning` `gave_up` within one segment.

## 6. Recommended next scope

1. **Review and land P1.1.**
2. **Approve S1:** deterministic, smallest, and directly fixes Case A's visible symptom.
3. **Approve S2 + S3 as one prompt and contract change,** measured with the prompt-size test and the F-A to F-D
   fixtures above.
4. **With approval, read the four stored turns** (read-only) to confirm the (U) rows before S2/S3 are tuned.
5. **Decide later:** the P2 join dataset, and whether to change the search budget, from measured searches per
   analytical turn.
