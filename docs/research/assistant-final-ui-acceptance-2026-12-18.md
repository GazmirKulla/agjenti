# Business Assistant: final production UI acceptance (18 Dec 2026, local time)

**Setup**
- Production `aa9bbc4f`.
- Owner's Chrome session, platform admin (not an owner-level account).
- Zana Store, two new conversations sent one after the other at 00:38 and 00:40 Tirana time (23:38 and 23:40 UTC on 17 Dec).
- No retries, no other model calls.
- Logs: `data/final-ui-acceptance-telemetry-2026-12-18.log`. Screenshots: `final-ui-acceptance-shots/`.

## Verdict per capability

| Capability | Result | Evidence |
|---|---|---|
| Immediate status | **PASS** | First status at 190 ms (Q1) and 179 ms (Q2); shot 03 |
| Real data streamed before the answer | **PASS** | Q1 showed the follow-up breakdown at 3.7 s; Q2 showed count (67) and value cards at 3.1 s; shots 04, 07, 08 |
| Change from provisional data to the final reply | **PASS** | Same values in the provisional and final views; no duplicate or stale data; 0 invalid or dropped items |
| Supplementary section opens for the reply just streamed | **PASS** | Q1: open after streaming |
| Manual collapse is kept | **PASS** | Q1 collapsed, switched away and back: still closed (shot 06) |
| Historical replies and reload stay closed | **PASS** | 17 Dec conversation and Q1 after reload: closed |
| Composed answer (metrics, distribution, period controls) | **PASS** | Q2 composed: count, ALL value, EUR value, follow-up distribution (shot 09) |
| Persistence after reload | **PASS** | Q1 and Q2 text, cards and Sources note unchanged after reload (shot 10) |
| Five blocks | **NOT EXERCISED** | Both replies stored 3 blocks (`rich_text`, `metrics`, `surface`); no reply needed a 5th |
| Sources complete; omissions named | **PASS** | Q1: 11 cited, 8 cards, «Pa vend si burime më vete: 9, 10, 11». Q2: 13 cited, 8 cards, 9–13 named. Log `citedUnique` 11 / 13, `sourcesOmitted` 3 / 5 |
| Citations match the evidence | **PASS** | Each [n] matches its card (clients, question, orders #1002/#1011/#1027/#1018/#1032) |
| Superseded readings | **NOT EXERCISED** | No reading was repeated |
| Currency, dates, totals | **PASS** | Checked against the database, see below |
| Partial coverage and uncertainty | **PASS, with a minor finding** | Q2 prose names the 46 items not shown and declines an unsupported monthly comparison. Q1 prose does not mention them (finding 1). |
| Unsupported claims | **PASS** | `fabricated` 0 in both |
| Titles off the critical path | **PASS** | Stored 1.6 s (Q1) and 2.4 s (Q2) after the reply; `conversation_title stored`; no failures, so no reason code arose |
| Line breaks and lists | **PASS** | 0 visible `\n` in either reply or in the historical conversations |
| Switching and reopening conversations | **PASS** | |
| Billing | **PASS** | Both replies `charged`; plan counter 444 → 446 (+1 per reply) |
| Phone layout | **PASS** (495 px viewport) | Attach, microphone and send are 44×44; overflow 0. Chrome would not go narrower; 375 px was checked earlier on the lab page |
| Desktop at 1280 px | **PASS** | Overflow 0 |
| Light theme | **NOT RE-CHECKED** | Covered by the earlier GenUI visual acceptance; not toggled in the owner's settings |

## Database cross-check (read-only)

| Reply claim | Database |
|---|---|
| 67 orders, 1–18 Dec | 67 (43 ALL + 24 EUR) |
| 132 100 ALL and 816 EUR, not added together | 132 100.00 ALL; 816.00 EUR |
| November complete only from 15 Nov: 17 orders, 46 800 ALL | First order 15 Nov 14:33; Nov 17 orders, 46 800.00 ALL |
| 5 stuck orders #1002, #1011, #1027, #1018, #1032 | All "submitted", unchanged for more than 2 days |
| The list of stuck orders is incomplete | 47 submitted orders unchanged for more than 2 days; the reader reported `more_items:46` |
| Historical: 67 orders to 17 Dec, 14 on 12 Dec, then 8, 6, 8 | Exact |

## Measurements, compared with the Task 2 baseline

Matched by scenario:
- **Q1** is the follow-up question, compared with **L2** (17 Dec, the follow-up scenario).
- **Q2** is the monthly orders, value and comparison question, compared with **L1**.

These are single runs and the contexts differ: L2 was the second turn of a conversation, while Q1 opened a new one. Treat
the numbers as indicative only.

| | Q1 (today) | L2 (17 Dec) | Q2 (today) | L1 (17 Dec) |
|---|---|---|---|---|
| First status | 190 ms | 157 ms | 179 ms | 232 ms |
| First data | 3.7 s | 3.0 s | 3.1 s | 4.3 s |
| Total | 11.4 s | 11.9 s | 15.0 s | 15.1 s |
| Planner calls / proposal repairs | 3 / 1 | 3 / 1 | 4 / 0 | 3 / 0 |
| Input / cached / output tokens | 73,882 / 10,248 / 825 | 73,856 / 20,126 / 1,017 | 99,720 / 9,960 / 1,332 | 73,137 / 0 / 1,012 |
| Cached share | 14% | 27% | 10% | 0% |
| Cost (list price) | $0.0139 + title | $0.0124 | $0.0198 + title | $0.0158 |
| Reads / repeated / invalid | 1 / 1 / 0 | 1 / 1 / 0 | 3 / 0 / 0 | n/a (planning line not captured) |
| Sources cited / shown / named as omitted | 11 / 8 / 3 | 8 / 8 / — | 13 / 8 / 5 | n/a |

**Cost:** Assistant $0.0337 + 2 title calls $0.0006 = **$0.0343** (cap $0.06). The attributed usage matches the logs
exactly: 7 calls; 173,602 input, 20,208 cached, 2,157 output tokens.

**Q2 and L1 figures differ: the data changed in between.**
- L1 reported 67 orders as 162,250 ALL and 486 EUR; Q2 reported 132,100 ALL and 816 EUR for the same 67 orders.
- 36 December orders were updated in the 30 hours before Q2, the last at 23:07 UTC, after L1 (22:28 UTC).
- L1 matched the database when it was checked on 17 Dec; Q2 matches the database now. This is not a defect.

**For the efficiency phase (observations, no changes):**
- Planner model time was 91% of the server time on both questions.
- Calls whose schema changed from the previous call cached 0 tokens (5 of 7). This matches the E2 observation.
- Q1 repeated the `follow_up` read once, as L2 did.
- Q1 cached less than L2: Q1 started a new conversation right after a deploy that changed the planner prompt (new hash
  `b79170fef741`), so its first call cached 0.

## Findings

1. **Minor, analytical completeness: Q1 prose does not say the follow-up list is partial.**
   - The reader returned 11 of 57 items (`more_items:46`).
   - The data card says «të paktën 11» and «Të dhëna të paplota», but the prose says «Kontrollo 5 porositë e ngecura» as
     though complete.
   - Q2, which read the same data, does say it (46 more).
   - Reproduce: Zana, new conversation, ask Q1. It depends on the model; Task 2 L2 (the same follow-up question) did name the rest.
   - Not a regression from this cycle.
2. **Docs inaccuracy (mine):** the consolidation register §7 says the migration was applied at "23:22:29 UTC on 18 Dec".
   It was 23:22 UTC on 17 Dec (00:22 on 18 Dec in Tirana).

No functional defect was found.

## Recorded for later (no new implementation cycle opened)

**Not exercised in production:**
- a natural five-block reply;
- a superseded reading;
- title failure reason codes;
- light theme and a true 375 px viewport in the authenticated session.

**Open minor finding:** the follow-up reply's prose may omit that the list is partial (finding 1).

**Unverified:** the Cloudflare backup.

None of these blocks the cycle. They are to be checked opportunistically in normal use or in a later, separately
approved cycle.

## Cycle status

The Business Assistant implementation and consolidation cycle is **completed** (owner decision, 18 Dec 2026), with the
validation limits above.

## Remaining (detail)

- **Five blocks:** not yet produced by a real reply. The database accepts them; the code path is covered by tests.
- **Superseded readings:** not exercised.
- **Title failure reason codes:** not exercised, because no title failed.
- **Light theme and a true 375 px viewport:** not re-checked in the authenticated session.
- **Backup:** unverified (see the register).

## Owner acceptance follow-up (18 Dec, signed in as the Zana owner)

**Defect found and fixed:** a Source «Porosia #1060» opened order #1097, the first row, with #1097's edit controls.
- **Cause:** the shared list (`record-browser.tsx`) fell back to the first visible row.
- **Fixed in `56671fe4`** (deployed, Coolify Success 3 min 28 s, build `eUP8clgPlMl-p9u0gbnxK`).

**Checked in production as the owner after the deploy** (no order was changed)

| Check | Result |
|---|---|
| Source #1060 clicked in its conversation opens #1060 | PASS |
| The direct `?order=` link opens #1060 | PASS |
| Reload keeps #1060 | PASS |
| An unknown id, a Filiz order's id and a malformed id each show «Regjistrimi nuk u gjet», with only the close button and no edit controls | PASS |
| The list without a link opens nothing | PASS |
| Desktop: a row on page 1 (#1095) and a row on page 2 (#1083) each open exactly that order | PASS |
| Phone width (375 px, owner session in a same-origin frame, since the Chrome window would not narrow) | **PASS**: 10 cards; tapping #1094 opens #1094 full screen with its own controls; «‹ Kthehu te lista» is 44 px and closes it; the #1060 link opens #1060; overflow 0 |

## Backlog (not scheduled)

- **Customer Sources lead to a missing page.**
  - The Assistant's customer citation links to `/b/<slug>/customers/<id>`, and no such route exists, so the page is not
    found.
  - This fails safely: no other customer is shown.
  - The fix needs a customer record page or deep link (a product decision); it was deliberately not built in this cycle.
  - Source: `src/lib/business-assistant/entity-readers.ts` (customer cite `href`).
