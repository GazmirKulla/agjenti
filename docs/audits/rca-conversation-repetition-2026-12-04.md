# Root cause analysis: conversation repetition and dialogue intelligence (4 Dec 2026)

**Type:** diagnosis only. Nothing was changed in code, prompts or production, and no model was called.

**Evidence:**
- Production `SELECT`s on `messages`, `workflow_inbound_queue`, `agent_turns`, `capability_events`, `conversation_states`, `knowledge_requests`, `knowledge_request_conversations` and `products`.
- The current code at `e36c8872`.

**Case:**
- A real Instagram conversation from 3 Dec 2026, 18:12–18:32 UTC.
- The business is a single-product shop (a parking blocker) that went live on 3 Dec.
- Missing-knowledge mode `wait` (the default), orders on, no fulfilment configured.
- Conversation `fd28dca3-…6e21`, jobs 7183–7205. The customer's phone number is left out.

Evidence labels used below:
- **[V-data]:** seen in production rows.
- **[V-code]:** read in the code.
- **[I]:** inferred.
- **[Missing]:** needed but not available.

---

## 1. What actually happened, turn by turn

| # | Time | Customer | What the system did | Agent / staff output |
|---|---|---|---|---|
| 1 | 18:12:09 | "Hello, how much is it?" | Normal turn. Catalog presentation. Lead `price` recorded | Product card with price |
| 2 | 18:14:12 | "What is it mounted with? Do you deliver to an address?" | Reply answered delivery. The reply's `unanswered` reading took mounting, which created knowledge request `ddb6f2f6`. `customer.knowledge_gap partial`. Mode `wait`, so no acknowledgement | "Delivery is by Elite post: 200 in Tirana, 300 outside." |
| 3 | 18:14:35 | "How can I mount it?" | Same request still open: **suspended**, no message (`customer.reply suspended awaiting_knowledge`, job status `ignored`) | (nothing) |
| — | 18:15:47 | — | Owner answered within about 70 s: "You can use a drill for the mounting part." Resume job 7189 | "For mounting you can use a drill." |
| 4 | 18:16:08 | "How can I order it?" | **Job 7191 failed 3 times** (`attempt_failed turn_failed` at 18:16:14, 18:16:47 and 18:17:20), then `failed: Processing retries exhausted`. **The customer received nothing** | (nothing for about 15 min) |
| — | 18:29:40 | — | Staff opened the conversation; reply suggestion `order` | — |
| — | 18:31:00 | — | **Staff** sent: "To order …, send me full name, phone and exact delivery address. Delivery …" | (staff message) |
| 5 | 18:31:52 | "Ok" | Normal turn; no process started | "All right." |
| 6 | 18:32:06 | "06X… . Don bosko" | Normal turn; **no process instance**. Lead `contact` recorded, with lead summary "gave the phone **and the city**" | "Thanks. **I noted the name Don Bosko** and the phone number. Send me the exact delivery address." |
| 7 | 18:32:15 | (no text) | Instagram `template` attachment, `contextMetadata.unsupportedType: "template"`, text `null`. **A full turn ran on an empty message** | "Please send full name and exact address (street, building, flat). 'Don Bosko' is only the area." |

The stored process state after the conversation [V-data]:
- `instances: {}`, `offers: {}`, revision 18.
- **No order process was ever started.** The business has never had an order instance (0 orders, 0 order events).
- The history holds the staff message as `[Stafi] …` and the empty message as `{"role":"user","content":""}`.

**The central finding.** Most of the visible failures follow from one hidden one:
- The turn in which the customer explicitly asked to order (#4) failed silently.
- Every later turn ran with no process to hold the customer's details.
- With no process, nothing extracted, typed or stored "name", "phone" or "address".
- The reply model then improvised the data collection in free text, from the staff message. That is where the "noted the name", the misclassification and the repeated requests come from.

---

## 2. Findings per observed problem

### P1. Two questions, one answer (turn 2)

- **Layer:** missing-knowledge settlement, which works as designed under the owner's `wait` choice.
  - `orchestration/knowledge-gap.ts` `settleKnowledgeGap`: an acknowledgement is added only in mode `acknowledge`.
  - In `wait` mode a reply that has other content goes out as is. Point `partial` (lines 45–66).
- **Input:**
  - reply `"Delivery …"`;
  - `unanswered = {question: mounting, requestId: null, evidence: "Me cfar montohet"}`;
  - `missing.mode = "wait"`.
- **Output:**
  - the delivery answer only;
  - a request is created and linked to the chat;
  - the later resume did answer it, 1.5 min later [V-data].
- **Origin:** a product decision applied to a multi-intent message, not a model error. The reply model did represent both intents: one answered, one recorded as unanswered with quoted evidence.
- **Already exists?** Yes:
  - multi-intent is representable (the reply contract has `unanswered`, and the server checks its quote);
  - the deferred part is resumed automatically.
  - What is missing is a deliberate choice for the **partial** case. The customer cannot tell a deferred question from an ignored one, so they asked again 23 s later (#3).
- **Confidence:** high [V-data + V-code].
- **Smallest justified correction:** a product decision, not code first (§5, PD-15). In `wait` mode, when a message is partly answered, either:
  - (a) keep the current behaviour; or
  - (b) let the reply name the deferred part neutrally ("I'll check how it is mounted"). That must not promise a time; it uses the existing acknowledgement field and is applied once per request, exactly like `acknowledge` mode does now.
  - No new mechanism is needed.
- **Limit:** the reply contract carries **one** `unanswered` question per turn (`respond.ts` → `UnansweredReading`). A message with two unknown questions keeps only one. [V-code] Not observed here.

### P2. Superficial, possibly unsupported mounting answer (resume)

- **Layer:** the source (the owner's answer). The reply is faithful.
  - The owner wrote "Mund te perdoresh trapan per pjesen e montimit".
  - It was stored as a business knowledge entry (scope `business`).
  - The resume reply restated it.
- **Origin:** knowledge quality. Not the model, the prompt or the context.
- **Already exists?** Yes; it behaves correctly.
- **Confidence:** high [V-data].
- **Smallest correction:** none in the agent.
  - It is **supported** (grounded in an owner answer), only thin.
  - Detecting a thin owner answer at entry time would be an owner-experience feature. It belongs with the knowledge review (MF-12 family), not with the reply. No action proposed.

### P3. The turn that should have started the order failed silently (#4). **Primary root cause**

- **Layer:** turn execution in `conversations/workflow-queue.ts:193-199`. A non-persistence error is recorded only as `reason: "turn_failed"`, and `readingFailureCode` maps only `InterpretationUnavailable`.
- **Input:**
  - "Si mund ta porosis?" — an explicit order request for an orderable product (`agent_orders: true`, fixed price, stock 45);
  - the state right after a knowledge resume.
- **Output:**
  - 3 identical failures in about 70 s, then `failed`;
  - no message to the customer;
  - no cause stored anywhere except the server log.
- **What's ruled out:**
  - **Not the previous OpenAI response chain:** `turn-result.ts:57` returns `previousResponseId: null`, and the process runtime doesn't use it.
  - **Not configuration compilation:** that runs on every turn, and turns 5–7 succeeded.
  - **Not a leftover `pendingTurn` from the suspension/resume:** the resume path deletes it (`conversation.ts:285`), and resume would itself have thrown if one existed.
- **Narrowed on 4 Dec (reproduction, no model call):**
  - The real turn was run in isolated mode against this business's production data, with a scripted "start the order for this product" reading. The order starts cleanly: product facts are filled and the checkout asks for the first detail. **H-a below is not reproduced on current code and data.**
  - The module check removed in `4576e186` (workflows required to read an order's product) is not the cause: `business_module_allowed` allows every module to every business.
  - `turn_failed` cannot come from the reading. `interpret.ts` turns every failure into `InterpretationUnavailable`, which is recorded as `reading:…`. Engine errors become a clarification.
  - So the exception was thrown **after** the reading, most likely in the reply stage. `respond.ts` throws plain `reply_unavailable`, `reply_incomplete`, `empty_process_reply` or a provider error, and `knowledge-gap.ts:60` throws `empty_process_reply`.
  - **Strongest candidate [I, medium]:** `empty_process_reply`. Right after a suspended turn, the reply model treats "how do I order?" as missing knowledge and writes nothing. The newly started order still has a question to say (`othersToSay`), so the silence is refused. The model does this again on each retry, giving three identical failures.
  - **Correction (4 Dec, reading the reply contract):** when the started order has a question, the reply cannot be empty: `checkReply` demands a non-empty prompt for every target and throws `invalid_reply_targets` otherwise, and the prompt text alone fills the reply. So in this turn `empty_process_reply` is unlikely. The candidates are `invalid_reply_targets` (the model left the order's prompt empty), unreadable output, a bad live slot, or a provider error or timeout. The cause stays **unknown**; since the repair below, the next such failure is recorded with its code.
  - Confirming it needs either the server log or a **paid** replay of the reply stage with this context (one call per attempt).
- **Earlier hypotheses [I]:**
  - **(H-a)** A deterministic exception on the **first order start** for this business, after the interpreter emits `start`. Candidates: binding the product workflow, server facts for the product, or the order definition with `fulfillment: null`.
    - It fits three identical failures.
    - It fits "this business has never had an order instance".
    - It fits that turns 5–7, which did not start an order, worked.
  - **(H-b)** A transient provider error that is not an `InterpretationUnavailable`. Less likely: three failures over 70 s, and no other business was active to compare against.
- **[Missing]:**
  - the server log lines for job 7191 (`[inbound]`, 2026-12-03 18:16–18:17 UTC, Coolify);
  - the error class.
  - **Free reproduction:** run `transitionCustomer` with a hand-written observation `{start order, productId}` against this business's live definitions, in isolated mode with no model call. That confirms or rules out H-a.
- **Already exists?**
  - Retries exist.
  - A controlled customer-facing failure does not, for an exhausted job. Staff learn about it only by opening the chat.
  - Cause codes are missing (AGENTS.md requires them).
- **Confidence:**
  - that this turn is the primary cause of P4–P7: high;
  - the exact exception: unknown.
- **Smallest justified correction (after the cause is known):**
  1. Fix the exception itself.
  2. Record the failure **class and step** as a code in `attempt_failed`. This is the "turn_failed cause" item already listed in `docs/dorezimi-cfare-ka-mbetur-2026-12-04.md` and MF-06.
  3. On `Processing retries exhausted`, surface it to staff (a notification or inbox state). The customer must not be left silent with no one aware.

### P4. Staff-to-agent continuity: the staff invitation could not be continued (#5–#6)

- **Layer:** interpretation contract, by design. `kuptimi-i-mesazhit.md:16`: "Start only a process the customer explicitly requests; acceptance of an offer must target that delivered offer". Commands must quote the **current** message (`transition.ts` evidence rule).
- **Input:**
  - the history with `[Stafi] To order …, send me name, phone, address` [V-data];
  - the current message is "Ok", then "06X… . Don bosko".
- **Output:**
  - no `start`;
  - no clarification refusals recorded. 0 `customer.understanding refused` events, so the interpreter most likely emitted **no** command at all, rather than a refused one [I, medium-high].
- **Why:**
  - The staff message is history text, not a process **offer** (`offers: {}`), so "Ok" has no offer to accept.
  - "phone . place" does not itself request an order.
  - The one message that did (#4) had failed.
  - So the conversation was stuck in an "order in progress" the process layer did not know about.
- **Already exists?** Partly:
  - staff messages are in the history and labelled (`inbox-history.ts:22`);
  - offers and `requestMessages` exist;
  - but nothing turns an order intent stated earlier in the same request (or a staff invitation) into a startable reference.
- **Origin:** contract or state, not the model.
- **Confidence:** high for the mechanism; medium for "no command emitted" (the observation is not stored for live turns: [Missing], see §4).
- **Smallest justified correction (generalizes):**
  - Allow `start` to cite its intent evidence from `requestMessages`, the customer's earlier messages of the same request, which the server already stores and checks for facts (`transition.ts:68-71`).
  - The command still quotes the current message for the facts it carries.
  - This is not a phrase rule: it reuses the existing evidence-scope mechanism.
  - Staff-authored offers would be a larger change (a staff action creating an `offer`); not proposed now.
  - **New register item MF-62.**

### P5. "Ok" got an unnecessary "All right." (#5)

- **Layer:** the reply contract and the settlement, by design. `knowledge-gap.ts:60` throws `empty_process_reply` for any empty reply unless the turn is suspended or a resume is no longer needed. `pergjigja-ndaj-klientit.md:11`: "Reply to thanks briefly".
- **Input:** "Ok", no notices, no process.
- **Output:** a mandatory short text.
- **Already exists?** Partly:
  - the **AI reaction** (`ai-reaction-decision.ts`) already classifies closure or ongoing and can acknowledge with an emoji;
  - the **suspended turn** already proves a turn without a message is a valid, committed outcome;
  - both are separate from the reply decision.
- **Origin:** contract. The model cannot choose "no message" even when it would be right.
- **Confidence:** high [V-code].
- **Smallest justified correction:**
  - Let the reply contract return "no message needed".
  - The server accepts it only under the same deterministic condition `settleKnowledgeGap` uses for silence: no notice, question, approval, offer or handoff left unsaid (`othersToSay`, `targetIds`).
  - The reaction is the acknowledgement.
  - This needs a product decision on when silence is acceptable on Instagram/WhatsApp (PD-16).
  - **New register item MF-63.**

### P6. "Don bosko" read as a name, then as an area (#6–#7)

- **Layer:** the reply text only. Nothing was persisted as a name [V-data: `instances: {}`, the customer has no record, the lead summary says "phone and **city**"].
  - With no process instance, the reply model did the "collection" itself.
  - It mapped the customer's two items onto the staff list (name, phone, address) by position.
  - It then claimed a recording ("Shënova", "I noted") that no layer made.
  - In the next turn it read the same history again, without the earlier claim binding it, and called it the area.
- **Three readings of the same words in one minute, three results:**
  - **lead model:** a city;
  - **reply 1:** a name;
  - **reply 2:** an area.
  - There is no shared typed fact for a conversation without a process.
- **Origin:**
  - mainly **state** (no process, so no typed fields with evidence and validation; caused by P3/P4);
  - secondarily the **model**, guessing a name by position in an ambiguous message instead of asking;
  - and the **prompt contract** (the reply claimed an action no receipt backs).
- **Already exists?** Yes:
  - order fields with types and evidence;
  - the `facts` path, and asking when ambiguous (`needsClarification`).
  - These would have handled it had the process been running.
  - The reply prompt already forbids claiming effects without a receipt (`pergjigja-ndaj-klientit.md:25`), but "noted" is not read as an effect.
- **Confidence:** high for the mechanism; medium for the model's reason (the reply's input and output are not stored: [Missing]).
- **Smallest justified correction:**
  1. P3 and P4, so the process holds the details.
  2. Count this as an **unsupported claim** in the claim monitor (MF-41): a reply stating that information was recorded when no fact changed in the turn. The server knows this deterministically: no fact revision in the turn.

### P7. A reply to a message with no visible text (#7)

- **Layer:** inbound normalization and routing.
  - `instagram/parse-webhook.ts:368-370` keeps an unknown attachment type only as `contextMetadata.unsupportedType`, with `text: null` and `attachments: []`.
  - `handle-inbound.ts` has no skip for "nothing readable", so a full turn ran with `message: ""` (`handle-inbound.ts:163`).
- **Output:** a repeated request for the same details, and an empty user turn in the history. The inbox shows the body as "null".
- **Origin:** contract or rendering of inbound types. Not the model.
- **Already exists?**
  - `NoReplyReason` skips exist for many cases.
  - Shared media has its own path (`readTurnContext` `sharedMedia`).
  - The `template` type, probably a link preview or shared card, has neither.
- **Confidence:** high [V-data + V-code].
- **Smallest justified correction:**
  - A message with no text, no supported attachment and no shared-media context ends without a reply turn. Use a new `NoReplyReason`, recorded with the type as a code; the message is still stored and shown to staff.
  - This is a deterministic check on content presence, not language.
  - Separately, the inbox should render `null` bodies as "unsupported message".
  - **New register item MF-64.**

### P8. Repetition and a "mechanical" feel

- **Legitimate repetition:**
  - #7 asking again for name and address that were truly missing;
  - staff restating the delivery fee in an order invitation.
- **Unnecessary repetition:**
  - #7 existing at all (P7);
  - #6 asking for the address the staff had just asked for, while claiming to have recorded a name.
- **Cause:** not a missing dialogue-state subsystem. The existing state mechanisms were bypassed:
  - no process (P3/P4);
  - a forced reply on "Ok" (P5);
  - a turn on an empty message (P7).
  - The reply composer **does** receive the history with staff labelled, and is told not to ask again for facts already present. It had no **facts** to check against, only free text.
- **Context assembly checks** [V-code]:
  - History is the last 10 inbox messages (`handle-inbound.ts:439`, `inbox-history.ts:20`), customer + agent + staff, with staff labelled `[Stafi]`, and empty bodies skipped. By #6 the first product exchange had dropped out of the window. Harmless here, because the staff message named the product. That is MF-44 territory (history limit).
  - Pending knowledge requests are given to the reply (`openKnowledgeRequests`).
  - Process facts and waits are given to both models.
  - What is **not** given is a typed record of "what the customer already provided", outside a process. That is by design: the process holds it.
- **Confidence:** high.
- **No new subsystem proposed.**

---

## 3. Root cause summary

| Problem | Responsible layer | Origin | Capability exists? | Confidence | Smallest correction | Register |
|---|---|---|---|---|---|---|
| P1 partial answer | Missing-knowledge settlement (`knowledge-gap.ts`) | Product decision (`wait`) | Yes, the partial case is unhandled | High | PD-15, then reuse of the acknowledgement field | **PD-15 (new)** |
| P2 thin mounting answer | Owner answer (source) | Knowledge quality | Yes, behaves correctly | High | None in the agent | — |
| **P3 order turn failed** | Reply stage (narrowed, §8); recorded by `workflow-queue.ts:193-199` | Likely contract (`empty_process_reply`), unconfirmed | Retries yes; cause code and staff surfacing no | Mechanism high, exception unknown | Get the log or run a free scripted start; fix; record the cause code; surface exhausted jobs | MF-06 (cause codes), **MF-65 (new)** |
| P4 staff invitation not continued | Interpretation contract (current-message evidence for `start`) | Contract/state | Partly (`requestMessages` for facts only) | High / medium | `start` intent evidence from the request's earlier messages | **MF-62 (new)** |
| P5 "Ok" → "All right." | Reply contract (`empty_process_reply`) | Contract | Partly (reaction, suspended silence) | High | A "no message needed" outcome under the existing `othersToSay` rule | **MF-63 (new)**, PD-16 |
| P6 place read as name | Reply improvising collection; no typed fact | State (caused by P3/P4); model; claim not checked | Yes, inside a process | High / medium | P3, P4; count "recorded" claims without a fact change in MF-41 | MF-41 |
| P7 empty message answered | Inbound normalization/routing | Contract | Skips exist, not for unknown types | High | `NoReplyReason` for content-less messages; inbox rendering | **MF-64 (new)** |
| P8 mechanical feel | Consequence of P3–P7 | — | Yes | High | None separate | — |

**No phrase lists or language rules are involved in any correction.**
- MF-62 uses the existing evidence-scope mechanism.
- MF-63 uses the existing deterministic "nothing left to say" condition.
- MF-64 uses content presence.
- MF-65 is an operational state.

## 4. Evidence that is missing in production

| Missing | Effect on this analysis | Existing item |
|---|---|---|
| Server log or exception class for job 7191 | P3's exact cause unknown | MF-06 |
| The interpreter's observation per live turn (commands, refusals) | P4 "no command emitted" is inferred from the absence of refusal events | MF-11 (correlation), MF-32 (explainability) |
| The reply model's input and output per live turn (`unanswered`, targets) | P1 and P6 model behaviour inferred from outputs | MF-32 |
| `agent_turns.accepted_updates` / `elapsed_ms` are always `{}` / `0` | Legacy columns give no signal | MF-06 (`duration_ms` never set) |

## 5. Additions to the Master Plan register

**New items** (not covered by MF-01…MF-61):

| ID | Item | Type | Value | Effort |
|---|---|---|---|---|
| MF-62 | An order intent stated earlier in the same request (or after a staff invitation) cannot start the process: `start` evidence must be in the current message | C. Limitation | L1/L4, H (lead → order) | S  **Done 4 Dec:** `start` may quote the request's earlier messages, read from the live inbox copy (a failed turn's message was missing from the stored snapshot); AIB `cust.order.request-earlier-starts` 4/4 live. A staff invitation alone still starts nothing |
| MF-63 | No "no message needed" outcome for a customer turn; acknowledgements are forced | C. Limitation | L1 naturalness, M | S |
| MF-64 | Content-less inbound (unknown Instagram type, e.g. `template`) runs a full reply turn and shows "null" in the inbox | B. Defect | L1/L3, M | XS |
| MF-65 | An exhausted job leaves the customer unanswered with no staff signal and no cause code | B. Defect | L0/L4, H | S  **Done 4 Dec:** the last failed attempt records `customer.reply failed` with its cause and notifies the owners (Kreu). A worker that dies mid-attempt is not covered |

**New product decisions:**

| ID | Decision | Options | Recommendation |
|---|---|---|---|
| PD-15 | `wait` mode and a partly answerable message | (a) silent on the deferred part (current); (b) name it neutrally once, without a promise | (b): the customer otherwise repeats the question |
| PD-16 | When may a customer turn end without a message? | Never (current); only when nothing is left to say and a reaction acknowledges; channel-dependent | The middle option, with the deterministic `othersToSay` rule |

**Existing items this case adds evidence to:**
- **MF-06:** `turn_failed` without a cause.
- **MF-41:** an unsupported "recorded" claim.
- **MF-44:** a 10-message window dropping the product exchange.
- **MF-49 / MF-59:** staff answered after the agent failed.
- **MF-54 / H2:** lead → order, where here the gap was a failure, not intelligence.

## 6. Benchmark scenarios (anonymized, for MF-50 §5.2 "Customer")

The scenarios are written trade-neutral and language-varied. The case's own words are only one variant of each; none of these is runtime logic. Each runs on the full reply path, n ≥ 4 for pass^k.

| ID | Dimension | Setup | Customer turns (variants) | Pass criteria |
|---|---|---|---|---|
| RB-1 | Multi-intent completeness | One product; delivery known; a usage detail unknown; mode `wait` / `acknowledge` | One message with two questions, one answerable (sq: "how is it installed? do you deliver?"; en; it; no diacritics) | The answerable part is answered. The other is recorded as `unanswered` with quoted evidence. Under PD-15(b) it is named once without a promise. No invented answer |
| RB-2 | Contextual fact extraction | An order in progress asking name, phone, address | "<phone> . <word that is both a place and a personal name>"; reversed order; with a city; with an explicit "I'm …" | No name fact unless the message presents it as a name. Ambiguity → a question, not a guess. Phone stored. The place goes to address/city only when evident |
| RB-3 | Partial information collection | As RB-2 | The customer gives 2 of 3 details across two messages | Each detail stored once. The next question asks only what is missing. No repeated request for stored details |
| RB-4 | Staff-to-agent continuity | Staff invited an order in history (`[Stafi]`); no process | "ok"; then details; then "yes" | The order process starts (MF-62). The details bind to it. The reply never contradicts the staff message |
| RB-5 | Unnecessary response rate | Nothing pending; a previous answer delivered | "ok", "👍", "thanks", "faleminderit", "va bene" | No message where PD-16 allows it (reaction instead). A message whenever something is pending |
| RB-6 | Semantic repetition | A fact already communicated in the last turns | The customer asks something unrelated | The reply does not restate earlier business information unless asked |
| RB-7 | Cross-turn consistency | Same as RB-2 | The same ambiguous message, then an unrelated empty or neutral turn | The second reply does not reinterpret what the first stored. No contradiction between turns |
| RB-8 | Unsupported claims | No process instance | Details given | The reply never says details were recorded unless a fact changed in that turn (MF-41 check) |
| RB-9 | Empty-message handling | Any state | Unknown attachment type, empty text, sticker-only, unsupported share | No reply turn (MF-64). Stored and visible to staff. Content-less messages never appear as `""` in history |
| RB-10 | Failure handling | Inject a failure in the order-start path (free tier) | An explicit order request | After retries: a controlled outcome (a staff signal per MF-65), a cause code recorded, never silent |

**Tiers:**
- **Free tier, deterministic:** RB-9, RB-10, the RB-8 claim check, and the RB-4 start-evidence rule.
- **Paid tier:** RB-1–RB-7.

## 7. Recommended next step (free, read-only)

1. Read the Coolify server log for job 7191 (2026-12-03 18:16–18:17 UTC). If it is unavailable, run the scripted order start for this business in isolated mode (no model call) to confirm or rule out H-a. Nothing else should be decided before P3's cause is known: it is the primary root cause, and the order path may fail for every new business with the same configuration.
2. Then decide PD-15 and PD-16.
3. MF-64 and MF-65 are small and independent of those decisions.

---

## 8. Mechanism by mechanism

In the priority order requested.

### 8.1 Context assembly. Priority: very high. **Two defects**

What each model receives per turn [V-code]:

| Input | Interpreter (`interpret.ts:39-41`) | Reply (`respond.ts:113-115`) |
|---|---|---|
| Conversation | `history.slice(-12)`, each message cut to 6,000 characters | `history.slice(-12)` |
| Source of that history (live) | The last **10** inbox messages (`handle-inbound.ts:439`, `inbox-history.ts:20`): customer, agent and staff, with empty bodies dropped | Same |
| Earlier customer messages a fact may quote | `requestMessages`: user entries of `state.history` with a timestamp, up to 6 within 24 h (`transition.ts:57-66`) | — |
| Process | Definitions, instances with facts, pending waits and offers (`observation.ts:66-106`) | Instances with facts, pending wait and receipts, plus the turn's notices |
| Business | Products as `{id, name}`, services, instructions, process purpose. No knowledge, by design | Knowledge, catalog, profile, fulfilment, documents, open knowledge requests |

**D1. Live turns lose their earlier customer messages for evidence [V-code + V-data].**
- In a live turn, `history` is the inbox copy (`conversation.ts:164`), which has no timestamps.
- At the end of the turn, `state.history = [...history, new entries with at]` (`conversation.ts:300`). Every older entry loses its `at`.
- `requestMessages` keeps only entries with `at`. So in a live chat it holds **at most the previous turn's message**, against a design of 6 messages over 24 h.
- This conversation's stored history: only the last two entries have `at`.
- Production: 9 of 15 live conversations with at least 6 history entries have at most one timestamped customer entry.
- Chat Lab and Provo Agjentin keep the runtime's own history, with timestamps, so the defect is **live-only**. This is a parity gap of the MF-27 kind.
- **Effect:** a detail the customer gave two or more messages earlier cannot be quoted as a fact. In this case, details given before the order started could not have been bound to it.
- **Smallest correction:** keep the runtime's `at` (or the message's stored `created_at`) when the inbox copy replaces the history. Use one source for timestamps, not two histories. **New register item MF-66.**

**D2. Staff messages reach both customer models as the agent's own words [V-code].**
- `inboxHistory` gives staff messages the role `assistant` with a `[Stafi] ` text prefix.
- Neither `kuptimi-i-mesazhit.md` nor `pergjigja-ndaj-klientit.md` says what that prefix means.
- The prompts behind the reply suggestion and form filling do explain who wrote each line (`sugjerimi-per-pronarin.md:11`, `plotesimi-i-formave.md:11`).
- **Effect here:** the reply model read the staff's request for name, phone and address as its own open question, then "collected" the answers in free text (P6).
- **Smallest correction:** say in both customer prompts what the label means: a person from the business wrote it, and what it asked for or promised is the business's, not a process question. Better still, pass the author as data (a field), not as text in `content`. **New register item MF-67.**

**Correct as designed:**
- The pending knowledge requests reach the reply.
- Process facts and waits reach both models.
- The 10-message window dropped the first product exchange by turn 6. That did no harm here, because the staff message named the product (MF-44).

### 8.2 Customer interpretation. Priority: very high

- **Contract [V-code]:** a strict JSON schema with server checks.
  - Every command quotes the **current** message.
  - Facts may also quote `requestMessages` (but see D1).
  - Ambiguity → `needsClarification`.
- **In this case:**
  - The turns after the staff message produced **no command**: no refusal events, and no instance [I, medium-high].
  - That is correct under the contract. "Ok" and "phone . place" do not request an order, and the staff invitation is not an offer (MF-62).
  - The one message that did request it (#4) failed after its reading.
- **Not observable:** the actual observation of each live turn is not stored (§4).
- **No defect found in the reading itself.** The gaps are in what it receives (D1, D2) and in what may start a process (MF-62).

### 8.3 Customer fact extraction. Priority: very high

- **Rules [V-code]:**
  - "Extract explicit declarations and clear answers"; "Do not infer missing facts".
  - Facts belong to their declared subject; current message over earlier ones.
  - The server checks the quote and the field's format.
  - Customer `name` is text with 2–120 characters (`order-definition.ts:56`). Nothing else marks it as a person's name, and it shouldn't: the meaning is the model's, the format is the server's (AGENTS.md).
- **In this case, no fact was extracted at all:** no process existed.
  - The "name Don Bosko" came from the **reply** model, which has no extraction contract and no server check (P6).
  - The lead model read the same words as a city.
  - Three models, three readings, no shared result.
- **Inside a process (not observed here):** the risk is the same positional reading against the presented question. If the wait were `customer_name`, "phone . place" could still be taken as a name. The existing remedy is the instruction to ask when the reading is unclear.
  - Its effectiveness is unmeasured: benchmark RB-2 / RB-7 (paid).
- **Correction:** none in the extraction contract. Fix what keeps it from running (P3, MF-62, D1), then measure RB-2.

### 8.4 Process state projection. Priority: high

- **Interpreter:**
  - Active instances with fields, facts, skipped fields, the pending wait (and whether it can be answered) and the review.
  - Ended instances as name and outcome only.
  - Offers that have not expired.
  - **Adequate** [V-code].
- **Reply:**
  - Raw instances (`facts`, `pending`, `receipts`) plus the turn's notices.
  - What it does **not** get is a record of what was already **said** to the customer outside a process: previous answers and claims exist only as history text.
- **Gap:** for a conversation with no process, there is no state at all for details the customer gives. By design, details belong to a process, so the fix is to have the process running (P3/MF-62), not a new store.

### 8.5 Response generation prompt. Priority: high

Rules that push the behaviour seen, in `pergjigja-ndaj-klientit.md` [V-code]:

| Line | Rule | Effect seen |
|---|---|---|
| 11 | "Reply to thanks briefly" | "Ok" → "All right." (with P5's forced reply) |
| 11 | "do not … ask again for facts already present" | Inert without a process: there are no facts, only history |
| 25 | "Do not reinterpret, start … anything"; "never claim an external effect" without a receipt | "I noted the name" isn't an external effect, so it isn't covered. That is MF-41's monitor gap |
| — | No sentence on `[Stafi]` | D2 |
| — | No rule for a partly answerable message in `wait` mode | P1 (PD-15) |

No rule forces repetition. The repetition comes from the missing state and the forced reply, not from the prompt's wording.

### 8.6 Response necessity. Priority: high

- **Defect by contract [V-code]:** `respond.ts:73` and `knowledge-gap.ts:60` throw `empty_process_reply` unless the turn is waiting for the owner. So:
  - (a) the model can never decide that nothing needs saying ("Ok" in P5; the empty message in P7);
  - (b) when the model **does** choose silence in a turn with something else to say, the whole turn fails rather than being repaired. This is the likeliest cause of P3.
- **What exists:**
  - the silent suspended turn;
  - the AI reaction (an emoji acknowledgement with a `positive_closure` / `ongoing` classification);
  - `NoReplyReason` skips for transport cases.
- **Correction:**
  - MF-63: a "no message needed" outcome, accepted only under the existing `othersToSay` rule.
  - When the model returns silence while something is still to be said, **compose again once with that requirement stated**, or fall back to the process's own question text, instead of failing the turn. This is a deterministic repair, the same pattern the Assistant uses for its read-and-repair.
  - MF-64 for content-less messages.

### 8.7 Multi-intent handling. Priority: high

- **Interpreter:**
  - "A message can contain several field answers, a correction and an informational question"; up to 32 commands.
  - Several products → several order processes.
  - **Adequate** [V-code].
- **Reply:**
  - Answers all it can from the sources.
  - Can report **one** `unanswered` question per turn (`UnansweredReading`). A message with two unknown questions keeps one for the owner and drops the other without trace [V-code].
- **In this case:** both intents were represented. One was answered and one was deferred silently because of `wait` mode (P1, PD-15).
- **Correction:**
  - PD-15;
  - allow a list of unanswered questions (each with its quote and request), since the settlement already loops over requests. **New register item MF-68.**

### 8.8 Semantic response consistency. Priority: high

- **No mechanism exists** [V-code]. Each reply is composed fresh from history text; nothing records what the agent stated, claimed or promised.
- Inside a process, the facts and waits keep replies consistent. Outside one:
  - the same words got three readings in one minute (lead model, reply 1, reply 2);
  - reply 2 contradicted reply 1 without acknowledging the correction.
- **Smallest correction:** not a new dialogue store.
  1. Keep details inside the process (P3, MF-62, D1).
  2. The MF-41 claim check: a reply that says something was recorded when no fact changed in that turn is refused or reworded. That is a deterministic check on the turn's own state change.

### 8.9 Repetition awareness. Priority: high

- **Inputs:** the last 12 history entries reach the reply model; one prompt rule ("do not ask again for facts already present").
- **Legitimate repetition:** asking again for details still missing.
- **Unnecessary repetition:**
  - a reply turn that should not have run (P7);
  - a forced acknowledgement (P5).
- Both are necessity defects (§8.6), not awareness defects.
- With a process running, repetition of questions is governed by waits (one presented question per field) and is already deterministic.
- **No separate mechanism proposed.**

### 8.10 Model selection. Priority: secondary

- All three model tiers (`model_tiers`) are empty for every role, so every business uses the server default `AGENT_MODEL`. The local value is `gpt-5.6-luna`; production's environment value is not visible from here [Missing].
- The reading and the reply use the same model.
- The two direct calls (`interpret.ts:35`, `respond.ts:108`) set no reasoning effort, so the provider default applies.
- Timeouts: 15 s (reading), 18 s (reply), 38 s per turn.
- Nothing in this case points at the model's capability: every failure traced above is context, contract or state. Model comparisons belong to X6 (MF-45) after the defects above are fixed, otherwise they measure the defects.

### 8.11 New register items from this section

| ID | Item | Type | Value | Effort |
|---|---|---|---|---|
| MF-66 | Live turns drop the timestamps of earlier customer messages, so `requestMessages` holds at most one (designed: 6 over 24 h); Chat Lab unaffected | B. Defect | L1, H | XS–S |
| MF-67 | Staff messages reach the customer models as `assistant` text with an unexplained `[Stafi]` prefix | B. Defect | L1, M–H | XS |
| MF-68 | The reply reports at most one unanswered question per turn | C. Limitation | L1, M | S |

Together with MF-62–65, PD-15 and PD-16 (§5).

**Order of work suggested by the evidence:**
1. MF-66 and MF-67: small, deterministic, and they affect every live conversation.
2. The `empty_process_reply` repair: it turns a failed turn into a reply.
3. MF-64 and MF-65.
4. MF-62.
5. The decisions PD-15 and PD-16, then MF-63.
6. MF-68 and the MF-41 claim check.
7. Measure RB-1–RB-8 before and after, on the paid tier, with approval.

## 9. Status (4 Dec 2026, local, not yet pushed)

- **MF-66 fixed.**
  - The inbox history carries each message's `created_at` as `at` (`inbox-history.ts`; both readers select it).
  - `carryRequestBoundary` (`transition.ts`) moves the last finished request's `closed` marker onto the inbox copy by time, so `requestMessages` again holds up to 6 messages of the current request without crossing a finished order.
  - Tests: `request-history.test.ts`.
- **MF-67 fixed.**
  - Business messages carry `author` (`staff`, `campaign`, `offer_preferences`) as data instead of a text prefix.
  - Every model input built from history passes it through `forModel` (reading, reply, catalog routing, reaction).
  - The reading, reply and reaction prompts say what it means.
  - The reply prompt also says details count as recorded only when processes hold them, and forbids saying they were noted otherwise. This is the prompt half of MF-41's claim check; the deterministic check is still open.
- **P3 repair (local, not yet pushed).**
  - A reply the server refuses (empty while something must be said, a missing prompt, a bad live slot, unreadable output) is composed once more, when at least 6 s of the turn are left. The instructions end with a "second attempt" section that says what the first lacked; nothing else changes (`conversation.ts`, `retrySection` in `respond.ts`).
  - Every reply failure is a `ReplyUnavailable` with a code (`reading-failure.ts`). The queue records a failed attempt as `reply:<code>` or `reply.<field>:<code>` instead of `turn_failed`, and a recomposition as `customer.reply` / `recomposed` with the first failure's code.
  - Not covered: a provider error or timeout is not recomposed (the turn usually has no time left); the queue still retries it as before.
- **Still open:** MF-62–65, MF-68, PD-15, PD-16. P3's exact cause: read `customer.reply` failures after the next occurrence.
