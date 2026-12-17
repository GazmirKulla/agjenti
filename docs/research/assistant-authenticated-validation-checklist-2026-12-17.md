# Task 2: authenticated Business Assistant validation checklist (17 December 2026)

**What this is.** A checklist for the owner to run by hand in the production Assistant panel, signed in as an admin.

**Reused criteria.** Nothing new is invented here. The criteria come from:
- the CP §3 and §8 gates;
- COR §7 and §8;
- `progressive-verified-data-stage1-production-validation.md` (G1 and G2);
- the M0 contract §3;
- R3 §5.

**Who does what.**
- The owner makes every paid call: **7 turns**, an estimated **< $0.20** at list price.
- The read-only checks after each run are done by Claude Desktop.

## 0. What production is running

| Evidence | Value |
|---|---|
| `origin/main` | `9a297c28` (docs only, `[skip ci]`). The last deployed code is the merge `19b28ed5` |
| Next build id | Changed from `X7PlqNKCGOWSqXJGUjTdx` to `d6gqnLR10rbywdL2ulx5q` at 21:49:52 UTC, the only code push since `f5b9d603` |
| Routes | `/` and `/login` return 200; the dashboard and admin pages redirect (307); the API returns GET 405 and POST 403 without a session |
| **Coolify (read-only, owner's session)** | Latest deployment: commit `19b28ed5c13a…`, webhook, Finished, 21:46:05–21:49:39 UTC (3 min 36 s). The application is running. No deployment for `9a297c28` |

**Confirmed: production runs `19b28ed5`.**

**Already observed in production.** Six Zana turns ran from 20:30 to 21:39 UTC, on `f5b9d603`. They show:
- `assistant.conversation_title stored` about 1.1 s *after* the reply was stored and the stream had completed (title
  off the critical path);
- `ai_usage_attributed` rows for `assistant.turn`: 14 assistant-role calls and 6 utility calls.

Their planner log lines were lost in the 21:49 redeploy (see the correction in the Round 3 report). Tests L1 and L3
below repeat these checks on the current code.

## 1. Before starting

- **Signed in as:** an admin. Stage 1 and Stage 2a only stream for admins.
- **Business:** **Zana Store** (composed answers on, ALL and EUR orders). Filiz Store is used only for L5.
- **Desktop:** before starting, save the Coolify container log (CP §9). Nothing should be redeployed during the run.
- **Note per turn:** the time (to the minute) and a screenshot of the waiting bubble while it shows data.

## 2. Live tests (7 paid turns)

### L1: new conversation. Stage 1, GenUI, currency, title

- **Ask:** «Sa porosi kemi pasur këtë muaj dhe sa është vlera e tyre? Krahasoje me muajin e kaluar.»
- **Expected:**
  - **Waiting bubble:** analytics values appear before the answer (Stage 1) and are not read aloud as status.
  - **Answer:**
    - a composed surface (metric or chart);
    - **ALL and EUR shown separately and never summed**;
    - a Sources block with links.
  - **Sidebar title:** appears *after* the reply, not before.
- **Desktop checks:**
  - `capability_events`: `assistant.read_data streamed`, `assistant.presentation composed`, `assistant.planning answered`;
  - `assistant.conversation_title stored` created after `assistant.stream completed`;
  - `assistant_messages`: one reply row with `billing='charged'`, and blocks ≤ 4 holding Sources;
  - `ai_usage_attributed`: new `assistant`/`assistant.turn`/`live` calls, plus `utility` for the title.

### L2: same conversation. Stage 2a follow-ups, reconciliation, Sources (the 09:59 case)

- **Ask:** «Cilat biseda presin ende përgjigje nga ne? Më jep tri veprime për sot.»
- **Expected:**
  - **Waiting bubble:** a follow-up card appears (Stage 2a `follow_up`).
  - **After the answer:** if the model writes the actions as text, the card's data is in a **closed** section titled
    «Të dhëna shtesë të lexuara». Nothing is lost.
  - **Sources:** the block is present, and the fragment links work (A5).
  - **Behaviour to record:** whether the card collapsing into the closed section confuses you. This decides R-a, the
    parked `feat/streamed-section-open`.
- **Desktop checks:**
  - `assistant.read_data sectioned` or `not_sectioned`, with a reason code;
  - the stored blocks include Sources, and every `[n]` in the text is an item or is named in the note (R3 §4).

### L3: same conversation. Stage 2a order detail, privacy, EUR

- **Ask:** «Më trego porosinë e fundit në euro: çfarë përmban dhe në çfarë gjendje është.»
- **Expected:**
  - **Waiting bubble:** only the **order total** shows. No items, timeline or customer text (R1).
  - **Answer:** the items and status, the amount in EUR (not converted), and a Source linking to the order.
- **Desktop checks:**
  - `assistant.read_data streamed`, `reader=order_detail`;
  - one `charged` row;
  - attribution has increased.

### L4: same conversation. AI-interpretation evidence class (S3, C2)

- **Ask:** «Cilat produkte nisën t'i porosisin klientët në bisedë këtë muaj, sipas numrit të klientëve?»
- **Expected:**
  - The chart or metric carries the badge **«Interpretim i AI-së»**.
  - The label **no longer** ends with « (interpretim i AI)».
  - **Copy** this reply: the pasted text carries «(interpretim i AI-së)» beside the values.
- **Desktop checks:**
  - the stored text of the surface has the class;
  - the analytics metric is `products.requested`.

### L5: Filiz Store, new conversation. Knowledge evidence classes (C1)

- **Ask:** «Çfarë dimë për ashensorin në studio, çmimin e konsulencës për fëmijë, porositjen dhe dorëzimin, dhe paketat sipas moshës? Për secilën thuaj nga vjen.»
- **Expected Sources labels, from stored metadata:**
  - lift and consultation (source owner) → «Deklaruar nga ti»;
  - ordering and delivery (website, edited by the owner) → «Nga një burim, ndryshuar nga ti»;
  - packages by age (Instagram) → «Nga një burim (jo nga ti), pa ndryshim nga ti».
- **Also expected:** Filiz has composed answers off, so there is no rich surface. That is correct.
- **Desktop checks:** the cited knowledge ids and their `source.kind`; `knowledge.ts` reads the class; no rich surface.

### L6: disconnect recovery (Zana, any conversation)

- **Ask:** «Sa porosi kemi pasur sot dhe dje?»
- **Action:** as soon as the waiting bubble shows data, **switch off the network** (DevTools → Offline) or close the tab.
  Wait about 30 s, go back online, then reload.
- **Expected:**
  - **Before reload:** the panel shows an interrupted state, never a partial answer (M0 §3).
  - **After reload:** the stored reply appears once, with no duplicate. No provisional card is left.
- **Desktop checks:**
  - `assistant.stream disconnected`, plus a stored reply for the request;
  - `billing='charged'` exactly once;
  - no second reply row for the `request_id`.

### L7: stop and resend idempotency (optional, 1 turn)

- **Ask:** in L6's conversation, resend the same question once the page is online.
- **Expected:** a new request with a new answer, charged once. The earlier reply is not charged again.
- **Desktop check:** each `request_id` has exactly one `charged` row.

## 3. No-cost checks (on the replies above, no new turns)

| # | Check | Expected | Gate |
|---|---|---|---|
| N1 | **Reload** the L1–L4 conversation | Blocks, Sources links and closed section are identical to the live view; no provisional cards; title kept | CP §8, COR §8 |
| N2 | **Copy** L1 and L3 | Values per currency, Sources numbered, no duplicated label text | COR §8 |
| N3 | **375 px**: DevTools device mode, reload the conversation | No horizontal scroll; surfaces wrap; the composer stays visible; section summary and copy button are ≥ 44 px | AGENTS.md UI, R3 §5 |
| N4 | **VoiceOver** (Cmd+F5) during L1 or L3 | Only status is announced while waiting, never the provisional values (F2); focus does not move when the answer arrives; the section summary is announced as a collapsed button | F2, CP §3 |
| N5 | **History list** | Each new conversation has a title; no «pa titull» remains after reload | title |
| N6 | **Plan counter** (account usage) | Increases by exactly the number of stored replies (6 or 7) | billing |

## 4. Rare paths: deterministic fixtures, already run (no model, `main` `9a297c28`)

**Results:** 13 files, 121 tests passed; streaming runtime harness 3/3.

| Path | Fixture |
|---|---|
| Partial reply from readings, with scalar values (P0-3, B) | `partial-recovery.test.ts` |
| Sources capped, omissions named; five-block fold (D, P0-4) | `sources-capped.test.ts`, `five-block.integration.test.ts` |
| Provider, restriction and refusal failures (P0-2) | `failure-kind.test.ts` |
| Stage 1 and Stage 2a dispositions, evidence budget cut, privacy | `read-data.integration.test.ts`, `read-data.stage2.integration.test.ts` |
| Disconnect, durability and one charge per reply | `stream-lifecycle.test.ts`, `streaming-durability.baseline.test.ts`, `streaming-metering.baseline.test.ts`, `e2e/streaming-runtime.mjs` |
| Title after the reply; failed or deferred title | `title-after-reply.test.ts` |
| Attribution of every metering entry point | `usage-attribution.test.ts` |
| A-B-A readings; `owner_declared` on old tabs | `reading-id.test.ts`, `owner-declared-compat.test.ts` |

**Not covered by any fixture or live test:** a real `partial_from_readings` or P0-2 exit in production. Watch for them
in Agent Health; they cannot be triggered on purpose without forcing failures.

## 5. Recording results

For each test, record pass, fail or unclear, the time, and a screenshot of any failure. Desktop then:
- correlates the times with `capability_events`, `assistant_messages` and `ai_usage_attributed` (read only);
- runs `planner-calls-report.mjs` on the saved log;
- writes one results table.

Defects are recorded first and fixed only after the owner decides.

**Decisions this run feeds:**
- R-a (ship or drop `feat/streamed-section-open`);
- widening Stage 2a beyond admins;
- the first planner telemetry sample for Task 3.
