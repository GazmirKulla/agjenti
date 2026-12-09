# Learning from real activity: Shadow Mode, one learning lifecycle, intelligence transfer

**Status.** Proposal for approval, 2026-12-09.
- Nothing has been changed.
- Evidence comes from the code and from read-only production queries (counts, no message text read except Zana's first discovery finding).
- No paid model calls.

## 0. What production says today

**Zana, since its last Conversation Training on 19 Nov:**

| | Count |
|---|---|
| Customer messages | 1,715, in 332 conversations |
| Staff text replies | 1,081, in 323 conversations |
| Distinct texts among those replies | 628 |
| Messages covered by the 10 most used texts | 412 (38%) |
| Texts reused 5 or more times | 14, covering 435 messages (40%) |

The business answers largely with canned texts. They are its de facto knowledge, and the agent has never seen them.

**Conversation Training at Zana:**

| Status | Count | What |
|---|---|---|
| Applied | 10 | 7 examples, 1 style, 1 service, 1 workflow |
| Pending | **24**, unreviewed for 3 weeks | 7 examples, 5 products, 4 gaps, 2 knowledge, 2 profile, 2 services, 1 style, 1 workflow |
| Rejected | 2 | |

At Filiz, 16 applied, 3 pending, the rest superseded by later sessions.

**What this shows:**
- **The analysis works.** The bottleneck is that it last ran 20 days ago and the owner's review has stalled.
- **Reply suggestions are on demand only.** Zana has 15 in total, all on 6–7 Dec. Each is stored for measurement, but **no code reads them back** to compare with what staff sent.
- **Discovery (P3) ran for the first time today.** Zana got 1 finding: a pattern, knowledge `not_covered`, with a recommendation to document how the child's photo is adjusted in the puzzle. This is exactly the kind of intelligence that should become an owner question, and today it stays a report.
- **Knowledge at Zana:** 11 active entries, 9 inactive. Knowledge requests: 0, because with auto-reply off the agent never runs.

## 1. Shadow Mode

**What already exists (`src/lib/conversations/reply-suggestion.ts`):**
- **The real pipeline.** `suggestReply` runs the Customer Agent's own turn, `processConversationMessage`, in `mode: "test"`. It works on an **isolated copy** of the stored conversation state (`isolatedCopy`).
- **The same inputs as a live turn:** prompt, processes, catalogue, knowledge and history. It reads only the customer messages since the business last answered, exactly like a live turn.
- **No side effects.**
  - Nothing is sent and nothing is created.
  - Knowledge requests and handoffs are recorded as `SIMULATED`.
  - This is the same isolation as "Provo Agjentin" and Chat Lab.
- **Measurement data.** Each draft (or the gap the agent would have waited on) is stored in `reply_suggestions` with `based_on`, the newest message it read.

**What is missing for a real Shadow Mode:**

1. **It doesn't start by itself.** It runs only when the owner clicks. A shadow must run for every customer turn the agent skips because auto-reply is off.
2. **Nothing reads the result back.** The migration describes the comparison with what staff sent (sent as suggested, edited, not used), but no code does it.
3. **The gap question is not kept.** Only `unanswered: boolean` is stored. That question is the most valuable learning signal.
4. **Shadow drafts can't be told apart from owner requests.** There is no origin field.
5. **Photos are not covered.** The draft passes `hasPhoto: false`. At Zana many turns are photos for the puzzle, so these turns must be excluded from the measurement, not counted as failures.
6. **Accounting.** Automatic calls must run in their own budget scope and be tracked as background work (`system-events`), as AGENTS.md requires. They must not inflate the owner's usage counter.

**The smallest change.**
- **A platform switch `shadow_replies`.** New, off by default, on only for Zana once approved.
- **A scheduled job** that picks conversations whose newest customer message has waited about 2 minutes (the time a live turn would batch), has no shadow for that message, and skipped the agent because auto-reply is off.
  - It calls the existing `suggestReply` with origin `shadow`.
  - It doesn't touch the inbound path (`handle-inbound.ts`).
  - Leased claim, tracked as background work.
- **Two columns in `reply_suggestions`:** `origin` (`owner` | `shadow`) and `gap_question` (text).
- **A deterministic reader.** For each shadow, the first staff reply in the same conversation before the next customer message. It classifies the pair as:
  - staff sent the same text;
  - staff answered a turn the agent would have suspended on (**a knowledge gap with a human answer**);
  - both answered;
  - staff didn't answer.

  Whether two different answers say the same thing is a **semantic** judgement. It is done by people on a sample (the existing review page) or by the judge offline with approval. It is never done by text matching (AGENTS.md).

**Cost and risk.**
- At Zana's volume, at most 1,715 customer messages in 20 days, fewer turns. At the measured $0.002 per turn, that is a few dollars a month.
- Customers see nothing.
- **This is a new data processing: every conversation goes to the model automatically.** It needs Zana's owner's agreement. Today it happens only when the owner clicks.

**This replaces experiment E2.** It is the real-world counterfactual, with the business's consent, with no export of conversations outside the system.

## 2. One learning lifecycle, from existing mechanisms

| Stage | Existing mechanism | Role |
|---|---|---|
| **Observe** | Inbox conversations and staff replies; **Shadow** (new trigger only); P3 discovery; 2A attention readings; Phase 5 outcomes | Raw activity |
| **Identify** | **Conversation Training** analysis: destinations knowledge, profile, product, service, example, style, workflow, gap. Shadow gaps that have a staff answer. P3 findings with a knowledge relation. Phase 6 reflection notes. | Candidate learning, each with a type |
| **Validate** | Training's own dedupe and `superseded`. `checkKnowledgeWrites` (conflict and overlap) on every knowledge write. P3 citation and record checks. `checkReflection`. | The server's rules; not the model's word |
| **Consolidate** | Training merge; Knowledge "Rishiko dhe riorganizo" (consolidation, the "dreaming" one: merges, contradictions, unread entries) | Keep one current version of each fact |
| **Approve** | The **owner**, in three existing queues: Training review (facts, examples, style, catalogue); Knowledge Requests (questions); Phase 4 proposals (configuration and actions) | Authority stays with the owner |
| **Apply** | `knowledge_entries`, profile, products and services, `agent_training_memories` (examples), the learned-style block in the instructions, versioned configuration | What the agent reads on the next turn |
| **Measure** | **Shadow reader** (new): gap rate and agreement per week. Repeated owner questions. Phase 5 outcomes for approved proposals. | Did the behaviour change? |

There is no new engine. The lifecycle is three connections between pieces that already exist:
- Shadow → Training/Knowledge;
- Discovery → owner question;
- the Shadow reader → the weekly number.

**The 1,081 staff replies, through Conversation Training.**
- Training already imports Inbox conversations (`inbox-import.ts`, 30/90/180 days) and reads staff replies as the business's answers.
- **No new code is needed:**
  1. A new 30-day session at Zana.
  2. Training's merge marks the November items it replaces as `superseded`; the rest stay pending.
  3. The owner reviews.
- The canned texts used 5+ times are the first candidates for facts and examples.

**Reconciliation with the 24 pending items:**
- The new session doesn't erase them; Training's merge supersedes what it replaces.
- The real bottleneck is review: 24 items pending for 3 weeks.
- So the proposal is a session **and** a guided review, highest-evidence items first. With the owner, not by code.

**Shadow gap + staff answer:**
- These pairs come from the same conversations Training reads, so the next Training session already covers them.
- The Shadow reader only counts them, as a measure of what the agent didn't know and staff did.
- No second extraction path is built.

## 3. Transfer: where each kind of intelligence goes

| Kind | Example | Where it lives | Who reads it | Path to it | Never |
|---|---|---|---|---|---|
| **Authoritative business fact** | gift wrap costs 150 lekë; the photo-adjustment process | knowledge, profile, products | Customer Agent, Assistant | owner answer with business scope; Training item approved; P3 finding → **owner question** → answer | written by a model or a finding without the owner |
| **Customer-specific memory** | this customer's order, address, preference | customers, orders, conversation state; owner answers with customer scope | Customer Agent, in that customer's conversation only | the turn itself; owner answer for one customer | shared with other customers, or turned into knowledge |
| **Operational observation** | many customers uncertain about the photo; late deliveries in Durrës | P3 findings, 2A readings | owner (Assistant / Aktiviteti) | discovery, attention | the Customer Agent's context; it isn't a fact about the offer |
| **Behavioural lesson** | how staff phrase the photo confirmation; tone | Training examples and style block | Customer Agent | Training, approved | applied without approval; drawn from a hypothesis |
| **Hypothesis** | "the price may be the cause of drop-off" | P3 hypotheses, Phase 6 notes | owner only | discovery, reflection | applied, or put in any agent's context |
| **Proposed configuration change** | a setting, an entry to deactivate | Phase 4 proposals | owner | reflection "accept" → proposal → preview → receipt → outcome (Phase 5) | executed without approval and receipt |

**The two gaps worth connecting now:**
- **Discovery → owner question.** The Phase 4 action path accepts a finding or a reading as its source (`source_kind` finding/reading). When the action needs a fact only the owner knows, the Phase 6 continuation asks with a Knowledge Request, and the answer resumes the action. P3 findings with `knowledge_relation` `not_covered` or `contradicted` are exactly this case. Whether today's finding reaches that path by itself, or only when the owner opens it, has to be confirmed in the code before activation.
  - The switch for this part (`continuations`) is separate from reflection.
  - Turning on **only the continuation** at Zana opens the path.
  - Reflection stays off; it has the `outdated` defect.
  - This is an activation, not code.
- **Owner answer → business knowledge.** The checkbox defaults to customer scope; this is proposal #1 in `improvement-proposals.md`.

Without these two, the finding found today at Zana stays a report and the owner's answers stay with one customer.

**Deliberately not connected:**
- Observations and hypotheses don't go into the Customer Agent.
- The Assistant reading findings is useful, but it is a further step. It waits until Shadow shows whether the agent's behaviour improves.

## 4. The smallest coherent implementation

**Code (one branch; everything behind switches; nothing changes until a switch is turned on):**
1. **Shadow:**
   - switch, scheduled job and two columns (migration);
   - `suggestReply` with origin;
   - budget scope and tracking;
   - the deterministic reader and a simple weekly view in Platform Admin → Shëndeti i Agjentit;
   - tests: isolation (no message, no effect, no knowledge request), photo turns excluded, idempotent claim.
2. **The knowledge checkbox default** (proposal #1).

**Activations (one by one, each needs your approval and Zana's):**
- Shadow on for Zana.
- Phase 6 **continuation** on for Zana. Reflection stays off.

**Owner work (no code):**
- a new 30-day Training session at Zana;
- review of pending items, highest-evidence first;
- answering the questions that come from discovery.

**Not done:**
- auto-reply at Zana;
- Assistant reading findings;
- reflection;
- any new layer.

**Effort.**
- Code: 2–3 days with tests.
- Risk: low. Customers see nothing.
- The main risk is model cost and data processing, both controlled by the switch and the budget scope.

## 5. How we show Agjenti gets better through real use

**Weekly, from the Shadow reader, at Zana. Deterministic, except where marked:**
1. **Gap rate.** The share of shadow turns where the agent would have waited because a fact was missing.
   - Expected to **fall** as Training and Knowledge Requests add facts.
   - This is the direct measure of cumulative learning.
2. **Gaps with a human answer.** The share of those gaps that staff answered. This shows what is left to learn.
3. **Same text.** The share of shadow drafts staff sent exactly. This is a lower bound on usefulness.
4. **Semantic agreement** on a sample. Human labels, or the judge once calibrated. This shows whether the agent would have said what staff said.

**And, from production:**
- knowledge entries added by source (owner answer, Training, discovery question);
- pending Training items and their age;
- repeated questions to the owner on the same topic.

**When it counts as demonstrated.**
- The gap rate falls over at least 3 consecutive weeks, while customer volume stays comparable.
- It falls more on topics where knowledge was added than on topics where it wasn't. This is the comparison that separates learning from coincidence.
- Weekly n is reported. No percentage is promised ahead of time, because there is no real baseline. The first Shadow week is the baseline.

**What only comes later, with more usage:**
- the auto-reply decision by topic, which needs high, stable semantic agreement;
- the value of reflection;
- the value of outcome evaluation;
- the real reduction in staff workload.
