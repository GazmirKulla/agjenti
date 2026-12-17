# Task 2: authenticated Business Assistant validation, results (17 December 2026)

**Context**
- Checklist: `assistant-authenticated-validation-checklist-2026-12-17.md`.
- Production: `19b28ed5`, confirmed in Coolify (deployment Finished 21:46:05–21:49:39 UTC).
- Inspection of the database and infrastructure was read-only: Coolify log, `capability_events`, `assistant_messages`,
  `assistant_conversations`, `ai_usage_attributed`, `account_usage`, `business_usage` and `orders`.

**How the turns were run**
- **Turns 1–6:** the six checklist questions were asked in the owner's panel (account `315ac42c…`) between 22:28 and
  22:33 UTC, before this session started. They were reused rather than repeated. Their container log is saved, reconciled
  6 of 6 by `planner-calls-report.mjs`: `/private/tmp/claude-501/s/658133479882/scratchpad/prod-logs/pre-task2-20261217.log`.
- **Turns 7–8,** owner-approved: Desktop ran **L5 at Filiz Store** and **L6 with a real disconnect** in the owner's own
  Chrome session, at 22:44 and 22:45 UTC.
- **UI checks** were made in the same Chrome session, on the owner's existing conversations.
- **Not used:** the built-in pane is signed in as gazmir (`5d5889d6…`). Its conversations were not opened.

## 1. Executive verdict

**Works in production, on real data**
- Stage 1 and Stage 2a streaming: 5 turns with data.
- Composition, and the separation of ALL and EUR.
- Coverage honesty, and the AI-interpretation class (also in copied text).
- Knowledge provenance at Filiz: it matches the stored metadata.
- Reconciliation into the closed section: data preserved, keyboard-operable.
- Disconnect recovery: the server finishes, the reply is stored once, charged once, and shown once after reopening.
- Billing: 8 of 8 replies charged once.
- Attribution reconciles.
- Title off the critical path.

**Every number checked against `orders` is correct.**

**Defects confirmed:** two medium and three low (§3). None is a data-correctness or billing error.

**Task 2's Definition of Done is substantially met.** Still open:
- VoiceOver (manual);
- 375 px on a conversation with a surface;
- the "interrupted" state as rendered;
- the owner's judgement on the L2 transition.

## 2. Per-test results

The business is Zana Store (`f18c5462…`) unless stated. Server times come from `[assistant.timing]`.

| Test | Conversation · request | Status | Evidence |
|---|---|---|---|
| L1 | `53db8f7f` · `d49f8e8f` | **PASS**; title **FAIL** (defect 1) | 67 orders, 162,250 ALL and 486 EUR, kept separate (DB: 53 ALL + 14 EUR orders, same sums). November correctly marked partial: data starts 15 Nov, 17 orders, 46,800 ALL, no EUR. The comparison is refused with the reason. Composed surface. Sources link to Reports. After reload the title is still «Bisedë e re» (`generation:unavailable_or_invalid`). |
| L2 | `89bce38d` · `a5a3b812` | **PASS**; transition **UNCLEAR** (owner's judgement) | `follow_up` streamed at 2.98 s, then `sectioned`. After reload the section «Të dhëna shtesë të lexuara» is closed, focusable, and opens and closes from the keyboard. It holds all 4 counts (5 unanswered, 5 unchanged orders, 2 open proposals, 1 question). 7 linked Sources return 200. The actions match the data: the 5 orders are `submitted` and unchanged for 10–32 days. Defect 5. |
| L3 | `1d7b05f8` · `f1751381` | **PASS** (provisional card not seen; telemetry: 1 unit, the total) | #1097, 1 × «Puzzle me Personazhe», 36 EUR, 18:03 Tirana time, submitted, all matching the DB. The Source links to that order. Defect 3. |
| L4 | `7c8e06ec` · `0e933601` | **PASS**; chart badge **NOT EXERCISED** (result 0, no dataset) | Metric `products.requested`. Sources say «Interpretim i AI-së», with no « (interpretim i AI)» suffix and no repeated label. **Copied text** (captured in the page) ends «…: Interpretim i AI-së». Coverage gap disclosed (data starts 12 Dec). |
| L5 (Filiz) | `fa049ad2` · `428164c5` | **PASS** on provenance; Sources class labels **NOT EXERCISED**; defect 2 | The reply's provenance matches the stored metadata for every topic: lift «nga pronari» (owner); consultation «deklaruar nga pronari» (owner, edited; correctly still owner-declared); ordering and delivery «e redaktuar nga pronari» (website, owner-edited); packages «vjen nga Instagrami» (Instagram, unedited). Nothing invented; inactive material labelled as not active. The knowledge came from the planner's context (no reader, 0 citations), so no Sources block was built and the «Deklaruar nga ti» labels could not appear. Composed answers are off for Filiz, so there is no surface, which is correct. |
| L6 (disconnect) | `f619e41f` · `f4dbc709` | **PASS**; interrupted UI **NOT OBSERVED** | Provisional card shown («Porosi të bëra, 17 dhjetor 2026: 8, +33,3%»; screenshot), then the tab was closed mid-stream. Server: `assistant.stream disconnected status_200`; `read_data ... enq:1 drop:1 ... disconnected` (the second unit had no client); the reply was stored at 22:45:08 and `billing='charged'` once; plan counter 443 → 444; title stored. After reopening: the question and answer appear once, no provisional leftovers, Sources present, title «Numri i porosive sot dhe dje». 8 today and 6 yesterday, matching the DB. Closing the tab removes the page, so the "interrupted" state itself was not seen. |
| L6a (earlier run) | `73bc9977` · `7e3ca732` | **PASS** (no disconnect) | Same question in L5's first conversation; answered and charged once. |

## 3. Confirmed defects, by severity

1. **Medium, pre-existing: the conversation title fails and stays «Bisedë e re».**
   - L1: `generation:unavailable_or_invalid`. After reload `title_generated` is still false.
   - Over 7 days: 45 failed, 128 stored, 13 deferred, so about 24% fail.
   - This is a failure, not a delay. The title operation did not cause it: 60 failures were recorded in the 30 days
     before the change.
   - Not verified: the underlying cause, and whether a later turn retries the title.
2. **Medium, new and rare: line breaks shown as literal `\n`.**
   - L5's stored text and blocks contain the two characters `\n\n` instead of line breaks, so the panel shows
     «…secila:\n\n- Ashensori…».
   - Bold formatting was parsed correctly; only the line breaks are wrong. The model escaped its own line breaks, and the
     reply formatter kept them.
   - Frequency: 1 of 745 Assistant replies in 30 days (this one).
3. **Low, efficiency: wasted planner calls on an invalid reader.**
   - L3: the planner searched `order` twice (not a reader kind; one reader failure, one repair) before `order_detail`.
   - Cost: 2 of 4 calls, about 4.8 s and about $0.009. E7 evidence for Task 5.
4. **Low, mobile touch target.**
   - At 375 px on the start screen, the microphone and send buttons measure 44 × 34 px. AGENTS.md requires 44 px on
     mobile; the attach button is 44 × 44.
5. **Low, Sources completeness.**
   - L2's action 3 names orders #1011, #1027, #1018 and #1032 without a Source; only #1002 is cited.
   - The text says the conversations cannot be identified, although Sources 1–5 link to each one.
   - Source 6 has no link.
   - Every [n] still resolves, so this is a gap in completeness, not a broken citation.

## 4. Evidence

- **Screenshots** (Chrome, saved by the extension):
  - L5 waiting state («Po lexoj biznesin dhe bisedat»);
  - L5 final answer, showing defect 2;
  - L6 provisional card before disconnect;
  - L6 after reopening.
- **Persisted:**
  - 8 replies, each `billing='charged'` once, none repeated per `request_id`;
  - stored text and blocks in the scratchpad: `task2-replies.json`, `task2-l5.json`.
- **Attribution:**
  - Zana: 14 → 29 Assistant calls for turns 1–6 (= 15 planner calls in the log), → 32 after L6 (3 planner calls);
    utility 6 → 12 → 13.
  - Filiz: 1 Assistant call and 3 utility calls for L5 (title, plus the two pre-planning intents of a business with
    composed answers off).
- **Plan counter:** Zana 443 → 444 for L6. Filiz `business_usage` = 238; it had no baseline.

## 5. Latency, planner calls, tokens, cache, cost

Server timings; L5 and L6 measured from attribution deltas. Cost at list price (`prices.json`), excluding cache writes.

| Test | First status | First data | Total | Planner calls | Repairs | Input / cached / output | Cache | Cost |
|---|---|---|---|---|---|---|---|---|
| L1 | 232 ms | 4,265 ms | 15.1 s | 3 | 0 | 73,137 / 0 / 1,012 | 0% | $0.0158 |
| L2 | 157 ms | 2,983 ms | 11.9 s | 3 | 1 | 73,856 / 20,126 / 1,017 | 27% | $0.0124 |
| L3 | 158 ms | 7,652 ms | 13.5 s | 4 | 1 | 106,125 / 19,838 / 1,104 | 19% | $0.0190 |
| L4 | 201 ms | — | 7.1 s | 2 | 0 | 46,932 / 19,838 / 450 | 42% | $0.0064 |
| L5a (Zana) | 273 ms | — | 7.0 s | 1 | 0 | 23,312 / 9,919 / 672 | 43% | $0.0037 |
| L6a | 119 ms | 4,729 ms | 8.4 s | 2 | 0 | 48,935 / 9,919 / 534 | 20% | $0.0086 |
| L5 (Filiz) | n/a (log not captured) | — | 8.5 s (request to store) | 1 | n/a | 25,838 / 9,919 / 638 | 38% | $0.0048 incl. 3 utility calls |
| L6 (disconnect) | n/a | under 5 s (seen) | 8.4 s (request to store) | 3 | n/a | 72,466 / 9,919 / 638 | 14% | $0.0136 incl. title |

**Totals for turns 1–6:** 15 planner calls (2.5 per turn), 21.4% cached; planner model time about 94% of server time.

**E2 mechanism (Task 3 input; observational):**
- Every call whose schema had changed from the previous call cached 0 (5 of 5).
- Calls that repeated the previous call's schema cached about 9.9–10.2k tokens.

## 6. Progressive-to-final reconciliation

**Behaviour per turn**
- **Bound** (L1, L3, L6, L6a): the streamed data became part of the answer's surface.
- **L2, sectioned:** the data is preserved in the closed section. After reload it is closed, labelled, focusable and
  keyboard-operable, with all values.
- **L6, disconnect:** the unit the client never received was dropped (`drop:1`). The stored reply still carries both
  values, so nothing was lost.

**Not established:** whether the L2 change from card to closed section *looks* like lost data. That is the owner's
judgement.

## 7. Streamed-section auto-open (`feat/streamed-section-open`)

**Recommendation: defer**; keep the branch parked.
- The case it addresses happened in 1 of 5 streamed turns.
- The data is not lost; the section works by keyboard.
- Decide by the owner's L2 judgement:
  - if the closed section felt like lost data, **ship** it after its browser check;
  - otherwise **drop** it.

## 8. Widening Stage 2a beyond admins

**Recommendation: not yet.**

The server side is clean: 5 streamed turns, 0 invalid. The only drop was the client-gone unit in L6, which is
correct. Before widening, close:
- VoiceOver;
- 375 px on a conversation with a surface and a section;
- defect 2, because non-admin owners would see it the same way.

## 9. Remaining manual verification

1. **VoiceOver**, by the owner. Not claimed.
2. **375 px on a conversation:** Chrome cannot be resized below its minimum window width, and the 375 px pane is a
   different account. Only the start screen was checked: no overflow, composer visible, defect 4.
3. **The "interrupted" UI state:** needs an offline toggle in DevTools rather than closing the tab.
4. **The owner's L2 judgement.**

## 10. Total API expenditure

| Turns | Cost |
|---|---|
| Turns 1–6 (owner) | $0.0659 planner + ≤ $0.0024 utility |
| Turns 7–8 (Desktop) | about $0.0184 |
| **Total** | **about $0.087**, under the $0.20 cap |

- 8 turns in all. The owner approved the 2 beyond the 6-turn cap.
- Cache-write charges are not included.

## 11. Definition of Done

**Substantially met.**

**Met:**
- all six live paths were exercised;
- the server-side gates;
- reload and history;
- the closed section and keyboard;
- Sources links;
- copy, including the class;
- disconnect recovery;
- billing;
- attribution.

**Open:** the four items in §9.

Defects 1–5 are recorded and not fixed. No code, flag, migration, configuration or proposed action was changed or
confirmed.
