# Progressive Rendering: Stage 1 closure, Stage 2 (Progressive Tool Results), and the road to full progressive rendering

**Date:** 2026-12-17. **Baseline:** `main` `25b08e47` (= production code `c70e8be2` plus docs). **Worktree:**
`.claude/worktrees/progressive-tool-results`, branch `research/progressive-tool-results` (local, uncommitted, not pushed).
**Scope:** research and deterministic validation preparation only. No application file was changed. No model call, no
production write, no migration, no switch change, no merge, push or deploy.

**Status (updated 2026-12-17, after the owner's decisions):** the research is committed with permanent artifacts. The F2
fix and Stage 2a (`follow_up`, `order_detail`) are **implemented locally** on this branch, in separate commits, and are
awaiting independent review. Nothing is deployed or enabled, and no switch was changed. Stage 1 G1/G2 are **not**
marked passed (see "Owner decisions and gate status" below).

## Owner decisions and gate status (recorded 2026-12-17)

| Decision | Owner answer | Effect here |
|---|---|---|
| O-A1 deterministic proof instead of the switch-off A/B | **Accepted** | M5/M7 rest on the integration tests (planner inputs and call counts identical on/off) |
| O-A2 paid session P1–P3 | **Not approved (deferred)** | The real-transport items (browser arrival, live disconnect) stay **open** |
| O-A3 F2 fix | **Approved** | Implemented: provisional surfaces are outside the status live region (§A.7) |
| O-S2-1 reader switch | **(a)** `ASSISTANT_STREAM_DATA_READERS`, fail closed | Implemented in `stream-policy.ts` |
| O-S2-2 Stage 2a | **Approved, local only** | Implemented; not deployed |
| O-S2-3 unbound non-analytics units | **Enter the existing section** | Implemented |
| O-S2-4 amendment 3 | **Signed for Stage 2a scope only**; discovery separately gated | §15 of the M0 contract, 2a scope |

**Gate status.**
- **Stage 1 G1:** deterministic parts are done. The synthetic browser checks (H1 at 375 px, structure of the live
  region) were run locally against the lab only.
- **Stage 1 G2:** **open.** The remaining items need real transport and a real browser session: browser arrival vs
  render (M2) and one live disconnect. VoiceOver on a real device is also outstanding.
- **S2-C0:** partly met. F2 is fixed; Desktop's overlap is reviewed (handoff §7), but their branch is not on `main`.
  This spec must be re-verified after it lands.
- **S2-G0 (local, 2026-12-17): passed.** `vitest` 630 files / 5,079 tests passed, 0 failed; `tsc --noEmit` clean;
  eslint 0 errors (17 pre-existing warnings in untouched files); `npm run build` passed, with the lab routes 404 in
  production; `yarn e2e:streaming-runtime` 3/3; lab Chromium check passed at 375 and 1280 px.
- **S2-G1 onward:** not started.

**Implemented vs deployed vs enabled (2026-12-17).**

| Capability | Implemented | Deployed | Enabled |
|---|---|---|---|
| Stage 1 analytics data (`ASSISTANT_STREAM_DATA`) | yes | yes (`c70e8be2`) | admins only |
| F2 live-region fix | this branch | no | n/a (display) |
| Stage 2a `follow_up`, `order_detail` (`ASSISTANT_STREAM_DATA_READERS`) | this branch | no | no (variable unset anywhere) |
| Stage 2b discovery | no | no | no |
| Evidence badge on metric and chart (S3) | prepared only (handoff §8.1) | no | no |

**Unresolved risks.**
- R1: VoiceOver/TalkBack behaviour of the F2 structure is not verified on a device. `aria-live="off"` inside a
  `role="log"` is standard, but screen readers differ.
- R2: Browser arrival vs render (M2) and a live disconnect are not measured (P1–P3 deferred). G2 stays open.
- R3: A provisional unit is visible on turns that then fail. That is accepted Stage 1 semantics, now covering orders
  and follow-ups too (§B.14).
- R4: `service.ts` will conflict textually with Desktop's branch: imports adjacent to `:46`, and `finish` if their
  P0-4 lands. Resolve by rebasing this branch after theirs, then rerunning both integration tests (handoff §7).
- R5: E-FIT depends on the `evidence_budget:` code. If Desktop renames it, `read-data.stage2.test.ts` fails on
  purpose.
- R6: S1/S2/S3/S7 remain in production, independent of this branch.

**Owner decisions still open.**
- O-1: Approve this branch for independent review, then merge order relative to Desktop's branch (recommended:
  Desktop's `service.ts` work first).
- O-2: P1–P3, or another real-transport session, to close G2 (needs paid turns).
- O-3: When to set `ASSISTANT_STREAM_DATA_READERS` (admins first) after deploy.
- O-4: Evidence badge (handoff §8.1): ship with the analytics repetition (a), or wait for Desktop's label change (b).

**Permanent artifacts (replacing the scratchpad copies cited below):**
- `e2e/progressive-data/h1-synthetic-stream.js` (installs on a local host only) and `m2-arrival-render.js`;
- `src/lib/business-assistant/progressive-harness.test.ts` (H1 against the real decoder, validator and reader);
- `src/lib/business-assistant/progressive-correctness.characterization.test.ts` (S1, S2, S3, S7);
- `docs/research/progressive-correctness-handoff.md` (Workstreams C and D).

**Evidence labels** (same as the Stage 1 spec):
- **VERIFIED**: read in code at `25b08e47`, or run in this session (scratch tests, §B.0; one read-only aggregate query, §B.0).
- **INFERRED**: follows from verified facts, not executed.
- **PROPOSAL**: what to build.
- **UNTESTED**: an assumption that nothing in this session checked.

**Related records:** `full-progressive-response-rendering-feasibility.md` (Parts 1–3), `progressive-verified-data-stage1-spec.md`,
`progressive-verified-data-stage1-review.md`, `progressive-verified-data-stage1-production-validation.md`,
`assistant-routing-correctness-review-handoff.md` §11 (coordination requirements 1–3).

> **Independence disclosure.** One agent did this in one session. No second reviewer checked it.

---

## Summary for approval (AGENTS.md: at most five points)

1. **Stage 1 can close G2 with at most 3 paid turns.** Reload parity, copy, the 375 px final layout and VoiceOver on the stored section need **no
   model call**: they use the two sectioned replies already in production. The live waiting bubble at 375 px, VoiceOver
   for F2, and client render cost use a **synthetic in-tab stream** (H1, validated against the real decoder). Only
   browser delivery timing and one live disconnect need real turns. The live switch-off A/B is **not needed**: equal
   planner inputs are proven by construction (§A.3).
2. **F2 is very likely real** (INFERRED from ARIA semantics: `role="status"` is atomic, so each unit re-announces the
   whole region, tables included). Fix it before G3, whatever VoiceOver shows. **F3 cannot happen for analytics**
   (VERIFIED structurally). It **does happen for Stage 2 readers** (VERIFIED, S2).
3. **Stage 2 is feasible for three of the nine requested sources, in two phases.** **2a:** follow-ups and full order
   reads. **2b:** discoveries, after a small renderer fix (the evidence badge) and two structural guards. Experience,
   lessons, proposed actions and measured outcomes, and individual case evidence are **NO-GO** for Stage 2. They have
   no server-built display data. Building it would change the model's offer (context), and the protocol cannot express
   their evidence classes.
4. **The constraints hold except one.** Zero extra model calls, database queries and model context, no new persistence,
   no shared AI change and no Customer Agent change all hold (VERIFIED or by construction). **"Reuse Stage 1 without
   modification" does not hold.** The wire protocol is unchanged. But Stage 2 needs:
   - a per-reader allowlist and eligibility checks in `read-data.ts`;
   - one changed hook signature in `service.ts`;
   - the evidence badge in `Metric`/`Chart` (2b);
   - the F2 move in `panel.tsx`;
   - contract amendment 3 (text).
5. **Two pre-existing correctness defects were found**, and they belong to the Desktop correctness work:
   - **S1:** a dataset is built for a finding whose fact the evidence budget kept from the model;
   - **S2:** discovery dataset keys are positional, so a second discovery read is shadowed by the first.

   Stage 2 guards against both on its own side, without touching their files. They are reported here, not fixed.

---

# Part A · Stage 1: completing G1/G2 validation

## A.1 Remaining requirements, classified

| # | Requirement | What decides it | Can it be done without a model call? | How |
|---|---|---|---|---|
| A1 | Reload and persistence parity | The live final view is `archive.accept(data.persistence)` (`panel.tsx:364`), and `persistence` is `readConversation` **after** the `finish` write (`persistence.ts:210–211`). A reload calls the same `readConversation`. The final reply on screen and after reload are the same rows, drawn by the same components (VERIFIED). Only the provisional cards differ, and they are never stored, by design | **Yes** | Z1 (§A.4): open the two stored sectioned replies (`2741ac3d`, `b0a15e74`), reload, compare, copy |
| A2 | Disconnect recovery | Deterministic: route test "client leaves after one unit; reply stored `b:1:s:1:nr:0`; one charge" (Stage 1 spec §13.2 B, §13.3). The live check is transport behaviour through Traefik | **No** for the live interruption (one paid turn). **Yes** for the recovered resend | P2 (§A.5). Resend: **zero model calls** (VERIFIED: `begin` returns `duplicate` before the revision check, migration `20261125160000`, and every model call is inside `run`, after `begin`, `request.ts:211–225`) |
| A3 | Idempotent billing | `consumeAssistantReply(business, conversation, request)` counts a request once, also on a recovered resend (`request.ts:118–126`). Tested on the route | Live confirmation needs P2's turn; the resend part is free | `business_usage` before and after (§A.6) |
| A4 | Mobile, 375 px | Final reply and section: stored blocks. Waiting bubble: needs units on screen | **Yes** for both | Z1 for the final reply; H1 synthetic stream for the bubble |
| A5 | VoiceOver (review F2) | `panel.tsx:831–836`: the provisional cards render inside `<div role="status">`. In ARIA, `role="status"` implies `aria-live="polite"` and `aria-atomic="true"`. So each change (a new unit) is announced as the **whole** region: step label and every table (INFERRED; the actual VoiceOver output is the open question) | **Yes** | H1 (units at fixed times) with VoiceOver on. Z1 for the stored section |
| A6 | Browser arrival vs. visible rendering | Server enqueue is measured (median 4,751 ms). Arrival adds network and Traefik. Rendering adds `readStoredSurface` and React | **Render cost: yes** (H1 + M2 measure arrival→paint inside the tab). **Arrival after enqueue: no** (needs real turns) | M2 snippet on P1–P3 |
| A7 | Comparable switch-off baseline (M5, M7) | M5: integration test proves **identical planner inputs and call count**, off vs on, including the last-attempt read (Stage 1 spec §13.3). M7: the section is outside `content`, and `modelHistory` reads `content` only (`persistence-model.ts`), tested over six reply shapes | **Yes, by construction.** A live A/B would compare two different runs of a non-deterministic planner and measure noise, not Stage 1 | Recommend accepting the deterministic proof. Optional observational check (§A.6 Q4): non-admin owners are switch-off today. If the owner still wants a live A/B, use a **non-admin member account** (no switch change) |
| A8 | Provisional-to-final reconciliation | Integration test: two reads → `bound` + `sectioned`; the section holds exactly the unbound reading. Production: 5 turns, dispositions recorded (`b:…:s:…:nr:0`) | **Yes** (done). The live visual transition is judged in P1 | Visual: P1 |
| A9 | F2 | See A5 | — | Fix before G3 regardless (§A.7) |
| A10 | F3 | Analytics ids are `an_` + sha256 of `[business, parsed args, period from, period to, currency]` (`analytics/result.ts:98`, `:239`). A search with the same parsed args is refused as `repeated` before the read (`service.ts` `runSearch`, `searchIdentity`). So no analytics reading can return an id the turn already holds (VERIFIED by reading; INFERRED that no other path exists) | **Yes** | Close F3 for Stage 1 as *unreachable*. It **is** reachable for Stage 2 readers (S2, §B.0), and Stage 2 handles it there |
| A11 | F7 (cards fold into a closed section, or vanish for non-answers) | Owner judgment | Needs a real turn to judge the live feel | P1, with the questions in §A.5 |

## A.2 What is already verified and should not be repeated
- Switch-off parity, unchanged planner inputs, JSON = stream, old-client compatibility (7/7), tenant refusal, block and
  byte fallbacks, non-answers, one charge (Stage 1 spec §13.3; review §3).
- Five production turns: every stream `completed`, 9 units enqueued, 0 invalid, 0 dropped, 5 charges for 5 requests
  (validation record §2).
- F1 holds in production (`2741ac3d`).

## A.3 Why the switch-off A/B is not needed for G2 (recommendation; owner decision O-A1)
- **M5 (calls and tokens).** Stage 1 adds no input to any model call. The integration test compares every planner input
  (`now` excluded) and the call count with the switch off and on: identical.
- **What varies.** A live comparison would put the same question to a planner that chooses different reads on different
  runs. The smoke test shows how much: 2–5 planner calls and 48k–133k input tokens across five turns. A difference
  between two such runs says nothing about Stage 1.
- **M7 (next-turn context).** It is 0 by construction: the section is not in `content`.
- **The useful baseline is observational and free.** Every non-admin owner runs with the data switch off today. The
  read-only query Q4 (§A.6) compares their distribution of planner calls and input tokens per turn with the admins'
  over the same days, using persisted codes only. It is a sanity check, not proof.
- **If the owner wants a strict live A/B anyway:**
  - a **non-admin member** of Zana asks the P1 question twice and an admin asks it twice;
  - no switch changes;
  - cost is about 4 more turns (~400k input tokens at the smoke-test median).

## A.4 Zero-cost checks (no model call, no write)

### Z1 · Stored replies (production panel, platform admin, Zana Store)
Open the conversations holding requests `2741ac3d` and `b0a15e74`. To find them, run SQL Q1 (§A.6) for the
conversation id, or use the history drawer for 17 Dec, 01:21–01:23 UTC.

| Step | Expected |
|---|---|
| 1. Open the reply of `2741ac3d` | Order: caption, "Vlerat sipas monedhës" (ALL 147 850, EUR 363), Sources, then **"Të dhëna shtesë të lexuara"**, closed, last |
| 2. Open the section | One metric: the order count, with its period label. Values equal the stored block (Q1) |
| 3. Hard reload (Cmd+Shift+R), reopen | Identical to steps 1–2; section closed again (`<details>` state is not stored, by design) |
| 4. Copy the reply (the panel's copy control) and paste into a text editor | The message text only: no section heading, no order-count line |
| 5. Same for `b0a15e74` | caption, Sources, section (closed, last) |
| 6. DevTools device mode, 375 × 812, reload | No horizontal scroll on the page or inside the reply. The section row fits; opened, its card fits. Record a screenshot |
| 7. VoiceOver (Cmd+F5), navigate to the section with VO+→ | The heading is read as a collapsed disclosure ("Të dhëna shtesë të lexuara, collapsed"); opening it reads the card. The section is **not** announced on its own when the page loads |

**Pass:** all seven. If step 2 differs from Q1, the renderer misreads a stored block: stop and report.

### H1 · Synthetic stream in the tab (live bubble without a model call)
File: `/private/tmp/claude-501/s/814975590907/scratchpad/h1-synthetic-stream.js` (copied in Appendix 1).
- **Validated deterministically:** its frames decode with the real `createStreamDecoder`, all four surfaces pass
  `readStoredSurface`, and `readAnswer` delivers 4 units and then ends as `error`. Scratch test:
  `/private/tmp/claude-501/s/814975590907/scratchpad/zz-scratch-h1.test.ts`, run and removed.
- **What it does:** while installed, **every POST to `/api/business-assistant` is answered inside the tab and never
  sent**. GET requests (history) pass through.
- **The stream it plays:** statuses, then 4 units about 2 s apart. They are a scalar, a 6-row table, a follow-up
  distribution, and a discovery scalar marked AI interpretation. All are labelled "SINTETIKE" and carry
  `provenance.synthetic`, so the renderer adds "Të dhëna sintetike". Then the bubble stays open for 60 s, and a
  terminal `error` clears it.
- **Zero writes:** the server never sees the request, so `begin` never runs.

| Step | Expected |
|---|---|
| 1. Open an **existing** conversation (not "new": a new conversation may be created on the server before sending). Paste H1 in the Console | `[H1] installed …` |
| 2. Network tab open. Send any short text | Only `[H1] intercepted, not sent: POST …` in the console. **No** POST row with a server response. If one appears, stop |
| 3. Watch the waiting bubble | The steps change. "Të dhënat e lexuara deri tani" appears with 1, 2, 3, then 4 cards. No duplicate card |
| 4. Device mode 375 px during the 60 s hold | No horizontal overflow in the bubble. The 6-row table wraps or scrolls inside its card. The long product name wraps. Screenshot |
| 5. **VoiceOver (F2)**, before step 2 | Listen to what is announced as each card arrives. **F2 confirmed** if table cells or card contents are read on arrival, or if earlier cards are re-read with each new one. **F2 not present** if only the step label is read |
| 6. Discovery card | Today it shows **no** "Interpretim i AI-së" badge (VERIFIED S3; the label text carries "të paktën"). This previews the Stage 2b renderer gap (§B.3) |
| 7. After the hold | An error line ("Provë sintetike …"). The bubble and cards are gone. Reload: the conversation is unchanged |
| 8. Optional: install M2 **after** H1, send again | `unit_painted` minus the matching `data` row = client validation + render cost (no network). Record the 4 values |

## A.5 Minimal paid session: 3 turns (P1–P3)

**Pre-conditions:**
- The owner authorises 3 model turns at Zana as platform admin.
- `ASSISTANT_STREAM_DATA=admins` stays as it is; no switch change.
- **Before starting**, save the container log (Coolify → app → Logs → download). The log is lost at the next restart.
- **Expected cost:** about 3 × 100k input tokens (smoke-test median 99,688). 3 replies are charged to Zana's allowance
  (`business_usage.used` +3).
- **Browser:** Chrome, normal profile, DevTools open with Network ("Preserve log", "Disable cache") and Console. Paste
  M2 (Appendix 2) **before each turn**, because a reload removes it.
- **Use a new conversation** for P1 and P3, so the first-turn title call is measured as today (it runs after the
  planner and before `finish`).

| Turn | Exact question (Albanian; same wording as the smoke test where possible) | Why this one | Browser steps | Expected |
|---|---|---|---|---|
| **P1** | "Sa porosi kam këtë muaj, sa është vlera e tyre dhe cilat janë produktet më të porositura?" | Smoke `d82a9b7a`: 3 analytics reads, 3 units. Gives arrival and paint for 3 units | M2 installed. Send. Do not touch the page until the answer arrives. Then `console.table(window.__pvd)`. Screenshot of the bubble with cards (F7) and of the final answer | `data` rows at about 4–8 s, each followed by `unit_painted` within a frame or two; `done` later; `answer_painted` right after. Final: the answer; any unbound reading in the closed section |
| **P2** | "Krahaso këtë muaj me muajin e kaluar për numrin e porosive dhe vlerën e tyre." | Smoke `2741ac3d`: 2 reads, one sectioned. Used for the **disconnect** | M2 installed. Send. **As soon as the first `data` row prints** (or the first card appears), set DevTools Network to **Offline**. Wait about 30 s, set it back to **No throttling**. Wait for the panel's recovery notice, then reload. Then the **recovered resend**: in Network, right-click the original POST → *Copy as fetch*, paste it in the Console and run it. Keep the body unchanged: same conversationId, revision and requestId | Offline: the panel shows "interrupted" (`begun: true`) and clears the cards. Back online: the history re-read shows the stored reply with its section. Resend: JSON or `done` with `recovered: true` and "Kjo kërkesë është trajtuar …". **No** new `[assistant.timing]` planner phases for that request. **No** second charge |
| **P3** | "Çfarë duhet të bëj këtë javë?" | Smoke `b0a15e74`: analytics, follow-up and discovery reads; one sectioned; the longest turn (26 s). Third arrival sample, and the turn Stage 2 would change most (it shows today which reads stay invisible) | DevTools device mode **375 px** before sending (real live bubble on a narrow width); M2 installed | As P1. At 375 px no overflow. Only the analytics unit appears live (Stage 1); the follow-up and discovery reads show only as status steps |

**Questions for the owner during P1–P3 (F7 and Stage 1 UX):**
1. When the answer arrived, was it clear that the cards in the waiting bubble were "read so far" and not the answer?
2. Did the cards folding into the closed "Të dhëna shtesë të lexuara" section (or disappearing) feel like losing
   information?
3. Should the section stay closed by default? Today it is closed live and after reload.
4. In P3, would you have wanted to see the follow-up and discovery data while waiting (Stage 2)?

## A.6 Telemetry collection (read-only)
**SQL** goes through `POST $NEXT_PUBLIC_SUPABASE_URL/pg/query` with the service key (AGENTS.md). Every query is a read.
`<R>` stands for the request ids of P1–P3. Request ids appear in `[assistant.timing]`, or in the panel's POST body
(`requestId`).

```sql
-- Q1 · the stored reply of a request: conversation, kind, text length, block types and roots, section bytes
select m.conversation_id, m.request_id, m.kind, char_length(m.content) as chars,
       (select jsonb_agg(coalesce(b->>'root', b->>'type')) from jsonb_array_elements(coalesce(m.blocks,'[]')) b) as blocks,
       (select octet_length(b::text) from jsonb_array_elements(coalesce(m.blocks,'[]')) b where b->>'root' = 'read_data') as section_bytes
from assistant_messages m where m.request_id in (<R>) and m.role = 'assistant';

-- Q2 · Stage 1 and stream events for the session (codes only)
select created_at, capability, point, outcome, reason, duration_ms, ref from capability_events
where capability in ('assistant.read_data','assistant.stream','assistant.presentation','assistant.turn')
  and business_id = 'f18c5462-2fbd-4052-91ec-499d71c37207' and created_at > '<session start>' order by created_at;

-- Q3 · billing, before and after the session (expected +3; the P2 resend adds 0)
select used, updated_at from business_usage where business_id = 'f18c5462-2fbd-4052-91ec-499d71c37207';

-- Q4 · optional observational baseline: assistant replies per business per day, switch-on admins vs everyone else
-- (planner token totals are in ai_usage_daily by business and day; compare per-reply averages, not single turns)
select day, business_id, calls, input_tokens, output_tokens from ai_usage_daily where day >= '2026-12-10' order by day, business_id;
```

**Container log:** copy every `[assistant.timing]` and `[assistant.planning]` line for P1–P3 into the validation record
verbatim, as done in §3 of the production validation record.

**Table to fill (one row per turn):**

| Request | firstStatusMs | data.firstEnqueuedMs | browser first `data` (M2) | first `unit_painted` (M2) | totalMs | browser `done` | `answer_painted` | units att/enq/drop | b/s/nr | section bytes | charged |
|---|---|---|---|---|---|---|---|---|---|---|---|

**Derived:**
- delivery lag = browser first `data` − `firstEnqueuedMs`. The two clocks differ: the browser t0 is the fetch call, the
  server t0 is the handler start, so this includes request upload and routing. Report it as an upper bound.
- paint lag = `unit_painted` − `data` (same clock);
- perceived gain = browser `done` − first `unit_painted`.

**G2 pass:**
- **A1 and A4:** Z1 and H1 pass.
- **A2 and A3:** P2 recovers with its section, the resend is free, and there is one charge.
- **A5:** H1 VoiceOver recorded (F2 confirmed or not).
- **A6:** delivery lag and paint lag recorded on 3 turns. Each first `unit_painted` comes before `done`.
- **A7:** accepted by the deterministic proof (O-A1).
- **A8:** P1 dispositions match the screen.
- **A11:** owner answers recorded.

## A.7 F2 fix (IMPLEMENTED locally, Stage 1.1; owner decision O-A3)
- **Change:** the waiting bubble is a component, `src/components/business-assistant/waiting-bubble.tsx`, used by
  `panel.tsx`.
  - The `role="status"` element holds only the dots, the step label, and a visually hidden count
    ("Të dhëna të lexuara deri tani: N"). That text is short and changes once per unit.
  - The provisional surfaces are its **sibling**: a `role="group"`, labelled by the visible "Të dhënat e lexuara deri
    tani", with `aria-live="off"`. The conversation is a `role="log"` (polite by default), so without `off` each added
    table would be announced by the log instead.
  - With no data, the markup is exactly the previous indicator.
- **CSS:** `.chat-provisional` is no longer laid out inside the bubble. It uses `--ui-gap` and the bubble's existing
  12px rhythm, and the `.chat-typing:has(.chat-provisional)` rule is removed.
- **Tests:**
  - `waiting-bubble.test.ts`: no surface, table or synthetic data inside the status element; the group is labelled
    and has announcements off; the count is in Albanian and English; with no data the markup is today's.
  - `e2e/progressive-data/lab-check.mjs`: a real Chromium on the isolated lab `/lab/progressive` (H1 units through the
    real `readAnswer`), at 375 and 1280 px.
- **Lab check results (2026-12-17, local `next dev`, no `.env.local`, placeholder Supabase settings).**
  - A MutationObserver over the whole replay saw **0** surfaces inside a status region.
  - The status text was at most 50 characters and counted 1→4.
  - Horizontal overflow was 0 while waiting and in the final reply.
  - **0** requests left the lab.
  - The final reply: the bound reading was in the answer, the other three were `sectioned`, and the stored text
    (history, copy) was unchanged.
- **Not verified:** VoiceOver (or any screen reader) on a real device. The checks above prove the structure that
  causes F2 is gone; they do not prove how a given screen reader speaks it. This remains a G2 item.
---

# Part B · Stage 2: Progressive Tool Results (implementation-ready specification, PROPOSAL)

## B.0 New verified facts (this session)

**Scratch tests** were written in the worktree and run with the repository's vitest. S1, S2, S3 and S7 are now
permanent characterization tests (`progressive-correctness.characterization.test.ts`); S4 and S5 are covered by the
Stage 2a tests (`read-data.stage2.test.ts`). They used the real `runReader`,
`collectDatasets`, `liveUnit`, `readSurface` and `PresentationSurface`, with the services stubbed as
`readers.test.ts` does.

| # | Claim | Result |
|---|---|---|
| **S1** | A dataset is built from the reader's **whole output**, not only from the facts the evidence budget let reach the model. `runReader` checks only `fitted.facts.length > 0`, then calls `collectDatasets(kind, output, …)` (`readers.ts:466–469`) | **VERIFIED.** With 460 tokens of budget left, discovery's finding 2 fact was dropped (`fit`, `readers.ts:525`), yet `finding2_support` entered the offer. Its label, including the finding statement, is then sent to the planner by `describeOffer` (`reader-datasets.ts:273`), but its value never reaches the model as evidence |
| **S2** | Non-analytics dataset keys are positional or fixed (`finding{1..4}_support`, `follow_ups`, `readiness`, `order{N}_*`), and `collectDatasets` keeps the first holder of a key (`reader-datasets.ts:259`) | **VERIFIED.** A second discovery read (`status: observed`) added nothing, and `finding1_support` still held the **first** read's finding. The planner's evidence for the second read lists other findings, so a composition binding `finding1_support` would show a finding it may not mean |
| **S3** | `defaultComponent` maps a scalar to `metric`, and `Metric` renders no evidence badge (`presentation-surface.tsx:30–43`; `Chart` neither, `:52–57`; `Status` does, `:69`) | **VERIFIED.** A discovery scalar (`provenance.evidence = ai_interpretation`) renders with "të paktën" in its label and the partial footer, but **without** "Interpretim i AI-së". Analytics AI metrics are not affected: their label already ends "(interpretim i AI)" (`analytics/result.ts:231`) |
| **S4** | The follow-up distribution is a valid live unit; registry labels keep customer names out | **VERIFIED.** Items titled with customer names produced parts labelled by kind only. `partial: true` when `more` > 0; the total shows "të paktën" |
| **S5** | `steps`, `checklist` and `graph` datasets validate through `defaultComponent` + `readSurface` | **VERIFIED** (timeline, checklist, diagram) |
| **S6** | Production reader usage and evidence-budget drops, 45 days to 2026-12-17 (one aggregate read-only query of `capability_events`; codes only) | **VERIFIED:** analytics 167 reads, discovery 16, order_detail 15, follow_up 14, product_detail 9, customer_detail 7, experience 4, workflow 4, understanding 1, action_outcome 1, readiness 1, lesson 0 (2 empty). **No read had an `evidence_budget:` reason.** Mostly admin and evaluation traffic, so this is not a distribution of owner use |
| **S7** | Discovery's note is cut at 160 characters (`reader-datasets.ts:127`) with the stale marker ("Nuk u pa në leximin e fundit.") last | **VERIFIED by arithmetic:** with 3-digit customers read and 2-digit contradicting quotes, the note is 159 characters. With larger counts, the end of the stale marker is cut. Rare; low severity; pre-existing |
| **S8** | Live final view = stored rows | **VERIFIED** (§A.1 A1) |

**S1, S2 and S7 are pre-existing**: they affect composed answers today, without Stage 2. They belong to the Desktop
correctness work (§B.11) and are not fixed here.

## B.1 Reader-by-reader feasibility matrix

Reader kinds as registered (`readers.ts:375`). "Individual case evidence" is read here as the `understanding` reader
(stored AI readings of follow-up cases and the customer quotes they rest on). If the owner meant `customer_detail`, see
the last rows. Production reads (45 days) are from S6.

| Source (reader) | Reads (45 d) | Server-built display data today | 1 · Displayable directly | 2 · Needs model interpretation | 3 · Evidence and provenance | 4 · Stale, partial, superseded | 5 · Sensitive or internal fields | 6 · Tenant and permissions | 7 · Live → final | 8 · Duplicates, contradictions | 9 · Disconnect, non-answer, clarify, proposal, error | 10 · Stage 1 reuse | **Verdict** |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Follow-ups and waiting conversations** (`follow_up`) | 14 | `follow_ups` distribution by kind (`reader-datasets.ts:77–90`) | Counts of items per kind (registry labels) | Which ones matter, what to do | Count of items is verified; the parts are labelled by the server registry. The per-item `customer_declared` class is not in the dataset (it counts items, not their content) | `partial` when more items exist or detectors were unavailable; the renderer shows "të paktën" on the total (S4). Snapshot is "now", no staleness | Item titles and details (customer and conversation names) **never** enter the dataset (S4) | `owner` authorization (`ownerAccess` slug, same person; `readers.ts:498–502`), `inbox` module; `readSurface` tenant | Bound if the answer binds `follow_ups`, else sectioned (Stage 1 rule) | One read per turn (no args, a second is `repeated`). The answer may state a number "of follow-ups" computed differently: the card's label says "sipas llojit" | As Stage 1: cleared; sectioned only in a `clarify` answer; nothing stored otherwise | Protocol, `liveUnit`, `withReadData` unchanged; allowlist + shape `distribution` (already allowed) | **GO (2a)** |
| **Full order reads** (`order_detail`) | 15 | `order{N}_items` records, `order{N}_total` scalar (money, one currency), `order{N}_timeline` steps (`reader-datasets.ts:31–75`) | Items and quantities, total, the order's path (created, changes, courier events, website status) | Whether anything is wrong, what to do | All `verified` records. Labels from server fields (order number, dates, registry); courier and website status labels are external system text, cut to 50/40 characters | `partial` when more than 10 changes or the shipment was unavailable. **Gap:** an order in `pending_reconciliation` has standing `incomplete` on its fact (`readers.ts:296`), but its datasets are not marked partial (`reader-datasets.ts:36`). Guard E-STANDING (§B.5) | Address and phone are never read into the facts or the datasets (only city and country go to the model, `readers.ts:291–295`; no dataset carries them). Item names are line names; that they are always catalog names is **UNTESTED** (shown today on the Orders page and in composed answers) | `operation` authorization (`operationActor`), `orders` module, `.eq("business_id", …)`; another business's id reads as `not_found` | Each dataset its own unit (§B.5): items bound, timeline sectioned, etc. | Re-reading the same order by id after by number: keys collide, so nothing new is shown (S2 pattern); harmless | As above. An order read before a **proposal** (e.g. a status change) ends as a non-answer: cards cleared, nothing stored (handoff requirement 2) | Allowlist + shapes `records`, `scalar`, **`steps`** (S5) | **GO (2a)** with E-STANDING |
| **Discoveries** (`discovery`) | 16 | `finding{1..4}_support` scalars (`reader-datasets.ts:113–130`) | Each finding's supporting customers as one count, with its window note, contradicting quotes and staleness | What the findings mean together; any share; whether to act | `ai_interpretation` in provenance; "Zbulim"/"Hipotezë" in the label; "të paktën" + `partial` for a lower bound. **Gap S3:** the metric shows no AI badge | `standing: stale` → note "Nuk u pa në leximin e fundit." (S7 edge). Failed latest run → `complete: false` → partial | The label carries the AI-written finding statement. It is the same text the owner sees on Home (Zbulimet), never a customer quote (the quote facts are not used by the builder) | `owner` authorization, `inbox` module, `attention_findings` switch | As follow-ups | **S1** (finding left out by the budget) and **S2** (positional keys): guards E-FIT and E-FIRST (§B.5). The prose may say something the AI count does not (e.g. "most customers"): the card states its own bound | As above | Allowlist + renderer badge (S3) + contract amendment 3 (stored AI interpretations) | **CONDITIONAL GO (2b)** |
| **Business experience** (`experience`) | 4 | **None** (facts only, no builder) | — | Counts labelled worked / did_not_help / mixed: interpretive labels by arithmetic, correlation only | `measured_outcome`, `verified`, `ai_interpretation` mixed. The protocol knows only `verified`, `declared`, `ai_interpretation` (`protocol.ts:41`): `measured_outcome` has no display class | 90-day aggregate | Subjects can name steps and detectors (registry text) | `owner` | — | — | — | Would need a new builder → the dataset enters the planner's offer (`describeOffer`) → **model context grows** and the 8-dataset cap is shared with analytics. Display-only datasets kept off the offer could never be bound, so they would always be "additional", next to prose that discusses them | **NO-GO** |
| **Lessons** (`lesson`) | 0 (2 empty) | None | Only the reflection run's status and counts | The lessons themselves are AI statements with uncertainty | `lesson` class: no protocol class | `dismissed` → superseded | AI text (statement, uncertainty) | `owner` | — | — | — | As experience | **NO-GO** |
| **Proposed actions and measured outcomes** (`action_outcome`) | 1 | None | States and dates of past steps | Rationale (AI); verdict meaning; causality (always false) | `verified` + `ai_interpretation` + `measured_outcome` (no protocol class) | Lapsed proposals → `stale` | Rationale is AI text | `owner`, `proactive_actions` switch | — | A list of "proposed steps" in a waiting bubble reads like a **new proposal**. Amendment 2 keeps actions and their controls terminal-only | — | As experience | **NO-GO** |
| **Individual case evidence** (`understanding`) | 1 | None | Outcome codes per case | The reading's reason, need, missing (AI text) | `ai_interpretation` + `customer_declared` **quotes** | TTL → stale | **Customer quotes.** Quotes are shown only through quote markers that the server expands inside the final answer, under the shown-length check (`service.ts` `shownWithinLimit`). Pre-terminal display would bypass that | `owner`; another person's readings excluded (`readers.ts:164`) | — | — | — | — | **NO-GO** |
| Fulfillment configuration (`fulfillment`) | 2 | None | — | — | — | — | Payment instructions; base revision for proposals | `operation` | — | Read before `fulfillment.manage` proposals (non-answers) | — | — | **NO-GO** (not requested; proposal input) |
| Calculation (`calculation`) | 6 | `calculation` shape (interactive, signed at `finish`) | — | — | — | — | — | — | — | — | — | Excluded by amendment 2 | **NO-GO** |
| Operational search tables (`resultBlocks`) | — | Tables, **overwritten** by the next search (`service.ts:996`) | — | — | — | Not final within the turn | — | — | — | — | — | — | **NO-GO** |
| Product, customer detail; workflow; readiness | 9 / 7 / 4 / 1 | records, distribution (overlapping), graph, checklist | Technically yes (S5) | — | Mixed classes per field (customer: `declared` group) | — | Customer: name, channels; contact values excluded (`entity-readers.ts:105`) | `operation` | — | — | — | Allowlist + shapes | **Not requested; deferred** (not evaluated for UX) |

## B.2 Constraints, verified

| Constraint | Result | Evidence |
|---|---|---|
| Zero additional model calls | **Holds** | Units and the section come from `planning.readers.datasets` in memory. No `askModel` or other model call is added. The pin is the existing integration pattern (call count off vs on), extended to 2a/2b readers |
| Zero additional database queries | **Holds** | The guards (§B.5) read the reader's in-memory result (`reason`, fact `standing`) and `planning.readers.kinds`. No builder is added, so no reader reads more. **Would not hold** if facts-only readers were given new builders that need more rows |
| Zero additional model context | **Holds for 2a/2b. Fails** for any new builder (it enters `describeOffer`) and for fixing S1/S2 at their root (both change the offer) | The guards and allowlist live in `read-data.ts` and the `runSearch` hook; `askModel` and `describeOffer` are untouched. The pin is the planner characterization snapshot and the "identical model inputs" integration test, with the switch on and Stage 2 readers |
| No new persistence infrastructure | **Holds** | Same section block, `storableBlocks`, the same `finish` write; limits unchanged (`MAX_BLOCKS` 4, 64 KiB) |
| No new shared AI dependencies | **Holds** | No file under `src/lib/ai/**`; no import of it in `read-data.ts` (the Stage 1 test rule) |
| No change to Customer Agent behaviour | **Holds** | Changed files are Assistant-only. `PresentationSurface` is used only by the Assistant panel, its stored message blocks and the lab page (VERIFIED by search) |
| Stage 1 protocol reusable without modification | **Wire: holds** (`v:1`, event `data`, the unit grammar `stream-protocol.ts:32` accepts every Stage 2 key, 64 KiB, 8 units). **Contract text: no**, amendment 3 needed (§B.6) | — |
| Stage 1 components reusable without modification | **No.** Allowlist and per-reader eligibility (`read-data.ts`); hook signature (`service.ts`); evidence badge in `Metric`/`Chart` (2b); F2 move (`panel.tsx`) | §B.8 |

## B.3 Reused components and contracts
- **Without change:**
  - `stream-protocol.ts` (event, writer, decoder, unit grammar, size bound), `stream-response.ts`, `stream-reader.ts`;
  - `stream-policy.ts` `dataAdmitted`;
  - `defaultComponent`, `readSurface`, `readStoredSurface`;
  - `withReadData` (its bound/sectioned/not-retained rules and fallback ladder F1–F4);
  - `storableBlocks`, `parseBlocks`, `blockCaption` (its second form);
  - `persistedTurn`, `counted`, `consume_assistant_reply`;
  - `assistant.read_data` events;
  - the panel's provisional state (dedupe by unit, cap 8, validation, clearing).
- **Contracts unchanged:**
  - M0 §3 and §13 (D1, one terminal event, `done` = JSON body, disconnect only stops writing, history is the truth, one
    charge, R1–R7);
  - amendment 2 §14.4–14.7, except the clarifications in amendment 3.

## B.4 Security, privacy, provenance and coverage guarantees

| # | Guarantee | How |
|---|---|---|
| G-T | **Tenant.** Every dataset names the request's business; the server checks it before sending, before storing, and again when stored | Reader authorization (`owner` / `operation`), module and switch gates (unchanged); `readSurface(…, businessId)` in `liveUnit` and `withReadData`; `storableBlocks(…, businessId)`. The browser checks one owning business (F5, accepted) |
| G-P | **No customer contact data, no quotes, no internal ids before the terminal event** | Only server builders' datasets. They exclude phone, address, email and quote facts (§B.1, S4). Internal fields (`base_revision`, payment ids, rationale, prompts, reader args) are not in any allowlisted dataset. A test fixes the allowed dataset keys per reader |
| G-E | **Evidence class is always visible** | 2a: verified data only. 2b: the `ai_interpretation` badge in `Metric` (renderer change) plus the label's own "Zbulim"/"Hipotezë" and "të paktën" (handoff requirement 1) |
| G-C | **Coverage is never overstated** | `provenance.partial` and notes unchanged. E-FIT (§B.5): a non-analytics unit is sent only when **every** fact of that read reached the model, so a live card never shows a record the planner did not receive (closes S1 on the Stage 2 side). E-STANDING: no order card while the order awaits reconciliation |
| G-I | **Identity** | Unit = what **this** read added (no shadowed key; S2). Discovery only on the first discovery read of the turn (E-FIRST) |
| G-N | **No model output of this turn, no actions** | Allowlist of readers and shapes. No `calculation`, `form`, `queries`, `adjust` or controls (amendment 2, unchanged) |
| G-S | **Stored AI interpretations are labelled as such** | A finding statement is the discovery run's stored, verified-against-quotes output (`attention-findings.ts` verifier), shown on Home today. It is allowed only with `provenance.evidence = ai_interpretation` and the badge (amendment 3) |
| G-H | **No linguistic heuristics** (AGENTS.md) | Every guard is structural: reader kind, shape, dataset id, fact `standing` code, reason **code** prefix, model-request counter. No text is read for meaning |

## B.5 Event and display contracts (PROPOSAL)

**Unit (changed granularity).**
- **analytics:** one reading, all its currency parts (unchanged).
- **any other allowlisted reader:** **one dataset.** A finding, an order's items, an order's timeline are independent
  views. Today's per-reading rule would make a discovery read with an answer binding one finding `partial_unit`, and
  drop all of them.
- Key: the sorted ids joined by "," (unchanged grammar). For a single dataset, its id.

**Allowlist (server, `read-data.ts`).**

| Reader | Shapes | Phase |
|---|---|---|
| `analytics` | scalar, series, distribution, records | Stage 1 |
| `follow_up` | distribution | 2a |
| `order_detail` | records, scalar, **steps** | 2a |
| `discovery` | scalar | 2b |

**Eligibility, evaluated in the `runSearch` hook** on the reader's returned result (`searched`) and the turn's state.
No new reads.

| Guard | Rule | Applies to | Not met → |
|---|---|---|---|
| E-SURFACES | `planning.surfaces` (unchanged) | all | nothing collected |
| E-FRESH | only ids this read added (`collectedBefore`, unchanged) | all | none |
| E-FIT | `searched.reason` does not start with the server code `evidence_budget:` (`readers.ts:531`) | non-analytics | skip the read's units; count `skipped:fit` |
| E-FIRST | no earlier `discovery` in `planning.readers.kinds` for this turn | discovery | skip; `skipped:repeat_kind` |
| E-STANDING | the read's status is `read` and **every** fitted fact's `standing === "current"` (owner: not the first fact alone; §B.14) | order_detail | skip; `skipped:standing` |

**A skipped unit is not collected.** It is neither live nor sectioned, and it stays bindable by the answer exactly as
today. The reason is counted in the timing line (`data.skipped`) and in the `streamed` reason.

**Wire.** Unchanged: `event: data`, `{"v":1,"unit":U,"surface":S}`. `S` = root `read_unit` (vertical stack) +
`defaultComponent` per dataset.

**Display (client):**
- **F2 move** (§A.7). The label "Të dhënat e lexuara deri tani" is unchanged.
- **2b:** `Metric` and `Chart` render `EVIDENCE_LABEL[provenance.evidence]` with the existing `.presentation-evidence`
  style, as `Status` does at `:69`.
  - This **also changes composed answers** that bind a discovery metric. That is the intended correction of S3.
  - Analytics AI metrics would show both the badge and their "(interpretim i AI)" label suffix. Accept that, or hide the
    badge when the label already says it (a code check on the provenance, not on the text).

**Section.** Unchanged rule and heading. Units of non-analytics readers are single datasets, so `partial_unit` cannot
occur for them.

## B.6 Contract amendment 3 (text to sign; appended to `progressive-streaming-m0-contract.md` as §15)

> ## 15. Amendment 3: progressive tool results (signed: ____ date: ____)
>
> **15.1 Unchanged.** Protocol v1, the `data` event, its payload grammar, its size bounds, §14.4–14.7, and every §3/§13
> guarantee. The version is never raised.
>
> **15.2 Readers and shapes.** The server's allowlist (§14.4 E5) may include, in addition to `analytics`: `follow_up`
> (distribution), `order_detail` (records, scalar, steps) and, after its own gate, `discovery` (scalar). Any other
> reader needs a new amendment.
>
> **15.3 Units.** A unit is one analytics reading with every currency part, or one dataset of another allowlisted
> reader. A unit holds only datasets its read added to the turn.
>
> **15.4 Eligibility.** A non-analytics unit is sent only when every fact of its read reached the model's evidence
> (no evidence-budget omission); a `discovery` unit only for the turn's first discovery read; an `order_detail` unit only
> for an order whose record stands current. Eligibility is decided from codes and identities only.
>
> **15.5 Stored AI interpretations.** §14.2's "model output" means output of this turn's model calls. A dataset may
> carry text that an earlier, stored AI process produced (a discovery finding's statement), only with
> `provenance.evidence = ai_interpretation`, which the client must display. Customer quotes are never sent before the
> terminal event.
>
> **15.6 Client duties.** As §14.7, plus: show the evidence class of every component before and after `done`; never
> render provisional data inside a live region that announces whole tables.

## B.7 Reconciliation and persistence
- **Unchanged Stage 1 mechanics.** Dispositions `bound`, `sectioned`, `not_retained:*` per unit in `finish`, for a
  `clarify` reply only. Non-answers store nothing and the route counts their units as not retained. Disconnect is a
  transport outcome only.
- **New counts:** `skipped:<fit|repeat_kind|standing>`, transport-side, codes only. The `assistant.read_data` reason
  stays within 80 characters: per-kind detail is **not** added to the reason. Optionally the `ref` (≤ 200) carries the
  allowlisted kinds read, e.g. `analytics,follow_up` (codes).
- **Stored text, history, copy:** unchanged (I1, I7). The section is outside `content`.
- **Block budget:** unchanged. More units raise the chance that the section is used, not the block count: still one
  section block, F1 still omits it at 4 blocks.

## B.8 Exact changes (PROPOSAL; nothing implemented)

| File | Change | Overlaps Desktop? |
|---|---|---|
| `src/lib/business-assistant/read-data.ts` | `READ_DATA_SHAPES` per reader (map); `unitsOf(kind, ids)` (analytics: one unit; others: one per id); `eligible(kind, searched, kinds)` → `ok` or `skipped:<code>`; `skipped` counts on `ReadDataSession` | No |
| `src/lib/business-assistant/service.ts` `readDataCollected` (`:739`) and its call (`:995`) | Pass `searched` and the kinds before this read; apply `eligible`; push one or more units | **Same file** (Desktop may change `askModel`/context). Land last, as Stage 1's C0 |
| `src/app/api/business-assistant/route.ts` | `data.skipped` on the timing line; `streamed` reason unchanged in shape | No |
| `src/components/business-assistant/panel.tsx` | F2 move (§A.7) | No |
| `src/components/business-assistant/presentation-surface.tsx` | 2b only: evidence badge in `Metric`, `Chart` | Indirectly (S3 affects composed answers) |
| `src/lib/tracking/capabilities.ts` + snapshot | Document the `skipped` codes on `assistant.read_data` | No |
| `src/lib/agent-report/capabilities.ts` | Describe Stage 2 (AGENTS.md); textual merge | Textual |
| `docs/research/progressive-streaming-m0-contract.md` | Amendment 3 when signed | No |
| **Not touched** | `readers.ts`, `reader-datasets.ts`, `reader-contracts.ts`, `describeOffer`, `composition.ts`, prompts, schemas, `src/lib/ai/**`, persistence, billing, migrations, the native app | S1/S2/S7 fixes belong to Desktop |

**Switch.** Two options for the owner (O-S2-1):
- **(a)** `ASSISTANT_STREAM_DATA_READERS` (comma list; unknown kinds ignored; unset = `analytics`; fails closed to
  Stage 1), so each reader can be rolled back with a restart. This is **recommended**.
- **(b)** A code constant. Rollback then needs a deploy, or `ASSISTANT_STREAM_DATA=off`, which also turns Stage 1 off.

## B.9 Backward compatibility and rollback
- **Old browser tabs (Stage 1 client).** They validate and render any valid surface, timeline included, deduplicate by
  unit and cap at 8. No client change is needed for 2a (INFERRED from the shared renderer; pinned by a test that feeds
  Stage 2 units to the Stage 1 `addProvisional` path).
- **Pre-Stage-1 clients.** They ignore `data` (verified 7/7 in Stage 1).
- **JSON path.** Units are never sent there. The section is the same for JSON and stream (I8).
- **Stored sections with Stage 2 data.** These are ordinary surface blocks, readable after rollback.
- **Rollback:**
  1. remove a reader from `ASSISTANT_STREAM_DATA_READERS` and restart;
  2. or set `ASSISTANT_STREAM_DATA=off`;
  3. revert the badge (2b) by deploy only. It is a display correction worth keeping.

## B.10 Expected UX benefit (estimated, not measured)

| Source | What changes | Evidence |
|---|---|---|
| Turns whose **first** read is follow_up (2a) | First verified content moves from the answer (~100%) to about 30–38% of the turn | Feasibility A6.1: `09766660` 7.6 s of 25.3 s, `8ac089f9` 5.9 s of 15.3 s (estimates: pre-planner + one average planner call) |
| Turns whose first read is discovery (2b) | ~22–39% | `1b411e67` 6.8/17.2 s, `606458fd` 9.7/43.0 s, `1e1ce4b5` 5.9/19.1 s (estimates) |
| Turns with analytics first (all 5 smoke turns) | First-data time unchanged; **more** live units (e.g. `b0a15e74`: follow-up and discovery cards between 7.5 s and 26.5 s) | Smoke `[assistant.planning]` reads |
| Order questions | The order card arrives after the first planner call (~4–5 s) instead of at the answer | INFERRED from the smoke turns' first-enqueue times. No order-detail turn timed |
| E-FIT suppression | Expected rare: 0 of 316 reads in 45 days had an evidence-budget omission | S6 (not representative of owner traffic) |

- 5 of the 9 sampled evaluation turns began with a non-analytics read: 3 discovery, 2 follow-up. One business, one
  session.
- **No improvement is claimed until measured** with `data.firstEnqueuedMs` and M2 on real turns.

## B.11 Overlap with Claude Desktop's correctness and context work

| Area | Their scope (as recorded) | Stage 2 dependency | Rule |
|---|---|---|---|
| S1 (dataset beyond the fitted evidence) | Evidence fitting and the offer: context optimization | E-FIT depends on today's `fit` and its reason code. If Desktop changes the budget or the code, E-FIT must be rechecked | **Report S1 to Desktop.** Do not fix it in Stage 2. The guard stays hook-side |
| S2 (positional discovery keys) | Discovery datasets and labels (handoff §11 "`discoveryDatasets`, `findingLabel`") | E-FIRST compensates | **Report S2.** A content-derived key (finding id) is the root fix and changes the offer |
| S3 (no badge on metric) | Handoff requirement 1 ("shown with its label, note and evidence class") | 2b gate | Renderer fix proposed here (display only; no model input). Confirm with Desktop that composed answers should gain the badge |
| S7 (note cut) | Discovery labels | — | Report |
| Context size (48k–133k input tokens per turn) | "Excessive context consumption" | `describeOffer` sends every dataset label, finding statements included (≤ 200 characters each) | Stage 2 adds **nothing** to it; any offer trimming by Desktop changes which datasets exist and so which units exist (benign) |
| `service.ts` | `askModel` input and context | One hook (`readDataCollected` and its call) | Land last, after Desktop's branch is integrated; re-run the characterization snapshot and the analytical-completeness fixtures |
| `agent-report/capabilities.ts` | Edited by both | — | Textual merge |

**No file of the Desktop worktree was read for changes:** it was clean at `25b08e47` when checked. Nothing there was
modified.

## B.12 Deterministic tests and acceptance criteria

**`read-data.test.ts` (extended):**
1. Per-reader shapes: `follow_up` distribution, and `order_detail` records, scalar and steps, are accepted.
   `experience`, `lesson`, `action_outcome`, `understanding`, `fulfillment` and `calculation` are never units, whatever
   their datasets.
2. Unit granularity: analytics one per reading (parts together); others one per dataset; keys match the grammar.
3. A non-analytics unit is never `partial_unit`. A discovery answer binding finding 1 gives `bound` + `sectioned`
   for finding 2.

**Hook tests (integration, `read-data.integration.test.ts` pattern):**
4. **E-FIT:** a discovery read whose result has `evidence_budget:1_facts_left_out` sends no unit and sections nothing;
   the answer is identical to switch-off (S1 reproduced as the fixture).
5. **E-FIRST:** a second discovery read in the same turn sends no unit (S2 fixture).
6. **E-STANDING:** an order in `pending_reconciliation` sends no unit; a current order sends items, total and timeline.
7. **Privacy:** follow-up fixtures with customer names in titles never put a name in any unit (S4). Order fixtures with
   an address and phone in `payload.customer` never put either in any unit. A discovery fixture never puts a quote in
   any unit.
8. **Evidence:** every discovery unit has `provenance.evidence = ai_interpretation`. Its label includes "të paktën"
   exactly when `exact` is false, and its `partial` follows suit (handoff requirement 1, unchanged builder).

**Invariants:**
9. With the switch on and every 2a/2b reader allowlisted, the **planner inputs** (all calls) are identical to the switch
   off, and so are the call count and the stored `content`. The characterization snapshot and the analytical-completeness
   fixtures are unchanged.
10. JSON = stream; `done` = JSON body; one charge; non-answers (an order read before a status-change proposal; a
    discovery read before an automation plan) store no section.

**Renderer (2b):**
11. A `Metric` and a `Chart` whose provenance is `ai_interpretation` render "Interpretim i AI-së"; `verified` renders
    no badge (static markup test, as S3).

**Panel:**
12. No `.presentation-surface` inside `[role=status]` (F2). Stage 2 units (timeline included) are accepted by
    `addProvisional`. Dedupe and the cap of 8 are unchanged.

**Acceptance gates:**

| Gate | Pass when |
|---|---|
| S2-C0 | Stage 1 G2 closed (Part A); F2 fixed; Desktop's correctness branch integrated or its overlap reviewed; this spec re-verified against that `main` (line numbers, `fit` reason code, builders) |
| S2-G0 | Tests 1–12, full suite, `tsc`, eslint, `next build` |
| S2-G1 | H1 extended with an order timeline and a follow-up unit: 375 px and VoiceOver pass; the owner signs amendment 3 |
| S2-G2 (`ASSISTANT_STREAM_DATA_READERS=analytics,follow_up,order_detail`, admins) | ≥ 3 real turns with a follow-up or order read: units before `done` (M2), `skipped` rare and explained, dispositions consistent, one charge, input tokens per call within the same range as Stage 1 turns |
| S2-G2b (add `discovery`) | Renderer badge deployed; requirement 1 verified on screen; ≥ 2 discovery turns |
| S2-G3 (`on`) | Two weeks: no rise in `assistant.presentation` rejected/declined; sectioned share per kind reviewed by the owner (does the section repeat what the prose says?) |

## B.13 Phases and GO / NO-GO

| Phase | Verdict | Depends on |
|---|---|---|
| A0 · Stage 1 zero-cost checks (Z1, H1) | **GO now** (owner time only) | — |
| A1 · Paid session P1–P3 | **GO on the owner's authorization** (3 turns) | A0 |
| A2 · F2 fix (Stage 1.1) | **GO after approval** (small, display-only) | — |
| 2a · follow_up + order_detail | **CONDITIONAL GO** | S2-C0, amendment 3 signed, O-S2-1 |
| 2b · discovery | **CONDITIONAL GO** | 2a in production ≥ 1 week; renderer badge; Desktop's view on S1/S2; S2-G2b |
| Experience, lessons, proposed actions and outcomes, case evidence | **NO-GO** for Stage 2 | Would need offer/context and protocol evidence-class changes: revisit only within F4 (Part C) or an owner-approved offer redesign with Desktop |
| Product/customer detail, workflow, readiness | **Deferred** (not requested) | Same pattern as 2a; owner decision |
| Operational tables, calculation, fulfillment | **NO-GO** | Mutable or interactive |

**Owner decisions:**
- **O-A1:** accept the deterministic proof for M5/M7 instead of a live switch-off A/B.
- **O-A2:** authorise P1–P3.
- **O-A3:** approve the F2 fix.
- **O-S2-1:** reader switch (a) or (b).
- **O-S2-2:** approve 2a.
- **O-S2-3:** non-analytics unbound units go to the section (recommended, for refresh parity) or are live-only.
- **O-S2-4:** sign amendment 3.

---

## B.14 Stage 2a as implemented (local; not deployed; not enabled)

> **Superseded in part by owner decision R1 (2026-12-17, M0 §15.8).** `order_detail` now sends **only the order's
> total** (`READ_DATA_SHAPES.order_detail = ["scalar"]`). Its items and timeline are never sent before the answer. They
> remain in the planner's offer and the final answer, unchanged. The tables below describe the datasets as built; the
> "on the wire" statements now hold only for `order<N>_total` and `follow_ups`. The order UUID is no longer on the wire.

**Code.**
- `read-data.ts`:
  - `READ_DATA_SHAPES` is a per-reader map (analytics as in Stage 1, `follow_up` distribution, `order_detail` records,
    scalar, steps).
  - `ReadUnit.kind`.
  - `unitsOf` gives analytics one unit per reading, and other readers one unit per dataset.
  - `eligibility` covers E-FIT and E-STANDING (status `read`, every fitted fact `current`).
  - `allowed(kind, …)` also requires a Stage 2 dataset's `provenance.reader` to be that reader. The analytics rule is
    unchanged.
  - `ReadDataSession.readers` and `.skipped`.
- `stream-policy.ts` `dataReaders`: the `ASSISTANT_STREAM_DATA_READERS` parser. Analytics is always included; it
  adds only `follow_up` and `order_detail`; unknown, empty, cased differently or discovery all mean Stage 1.
- `service.ts` `readDataCollected` receives the read result. One call site changed. No `Planning` field was added.
- `route.ts`:
  - passes the readers;
  - `data.skipped` on the timing line;
  - `:sk:<n>` in the `streamed` reason, only when there are skipped reads.

**Not touched:** readers, builders, `describeOffer`, composition, prompts, schemas, `src/lib/ai/**`, persistence,
billing, migrations, the Customer Agent.

**E-STANDING on the real order reader (VERIFIED in code, `readers.ts:296–304`).**
- Facts are, in order:
  - the order's record: `incomplete` when the status is `pending_reconciliation`, else `current`;
  - up to 10 recorded changes;
  - up to 6 courier events;
  - the conversation link.

  All but the first are always `current` today.
- The guard nevertheless checks **every** fitted fact, so a future reader change that marks any of them stale or
  superseded holds the whole order back. Pinned in `read-data.stage2.test.ts` with mixed-standing fixtures.
- `complete: false` (shipment unread, or more than 10 changes) is not a standing: the datasets carry `partial`, and the
  card says "Të dhëna të paplota".

**What an order unit carries (VERIFIED, `read-data.stage2.integration.test.ts` "what an order unit carries").**

| On the wire | Source | Same viewer sees it in the orders module? |
|---|---|---|
| Product line names | the business's catalog (`products.name`) or the business website's product name (`options.website_product`) | Yes (`/b/[slug]/orders`, same membership + `orders` module as `order_detail`) |
| Quantities, total, currency | order row | Yes |
| "Në faqen e biznesit: <label>" (cut to 40) | `external_status_label`, written by the business's own website integration | Yes |
| "Korrieri: <label>" (cut to 50) | courier status label (`order_shipment_events.label`) | Yes, with the courier's notes too, which the unit does **not** carry |
| "Ndryshim nga ti / Agjenti / faqja e biznesit" | `order_changes.source` → fixed label | Yes; the unit carries who, never the changed values |
| Dates | order, changes, events, in the business's timezone | Yes |

**Never on the wire** (asserted by fixture):
- customer name, phone, address and city;
- the conversation id, the external order id, the changed values and the courier's notes.

**Follow-ups** carry registry labels per kind and counts only. The item titles and details, which can name customers,
are not sent (also S4).

**Identifiers on the wire, stated exactly.** An order unit **does** carry:
- the business id (`provenance.businessId`, required by the validator for tenant checks);
- the order's own UUID (`rows[].id` of the items table: the presentation protocol requires a record id so a row can
  link to its order; the same id is in the orders page's links);
- the order number (in the unit key `order<N>_*` and in labels).

It carries no other record identifier. Follow-up units carry only the business id. These identifiers are the same as
those in the stored section and the composed answer for the same turn.

**Remaining exposure difference (accepted, stated).**
- A unit is shown **before** the answer, including on a turn that then fails or ends without an answer (nothing is
  stored then).
- What can be shown is never more than the stored section would hold, to the same authorized viewer.
- What changes is timing, and that a turn ending in error has briefly shown the data it read.
- **External text (owner decision R1).** Website product names and statuses and courier event labels can hold anything
  a business system wrote (verified adversarially: markup, phone, e-mail, URL). Escaping prevents execution, not
  disclosure. The units that carry this text (items, timeline) are therefore **never sent before the answer**. This is
  enforced by shape, with no text classification. The final answer is unchanged and draws the text escaped (tested).
- **Order UUID:** carried before only by the items table (required by the records schema, unused by the table
  renderer). It is no longer sent. R2 is an accepted limitation (M0 §15.8).

**S2 for Stage 2a (VERIFIED, `read-data.stage2.integration.test.ts` "dataset identity").**
- **Follow-ups:** they take no arguments, so a second follow-up read is a repeated search: repaired, never read twice.
- **The same order number again:** also a repeated search.
- **The same order by id after by number:** the read runs, its keys exist, and nothing new is collected or sent.
- **Two different orders:** distinct keys, so each gets its own units. Reconciliation is per dataset (bound /
  sectioned).
- **Partial order (parcel unread):** sent, marked partial.
- **Pending reconciliation:** skipped.
- **Collisions:** a dataset of another reader is refused by the reader-provenance check.

**E-FRESH does not fix dataset identity.** It sends only ids that a read added. When a key is taken, the later read's
own data is neither sent nor offered. That is S2's root cause, and Desktop owns the content-derived keys. E-FRESH only
keeps Stage 2a from sending a unit under a key the read did not fill.

**Tests (all deterministic; zero model calls).**
- `read-data.stage2.test.ts` (11):
  - the allowlist: unset, empty, unknown, mixed, cased, discovery, rollback;
  - eligibility: all-facts standing, budget code pinned against the real `fit`;
  - units, shapes and reader-provenance;
  - per-dataset dispositions.
- `read-data.stage2.integration.test.ts` (9, the real planner path with the real `order_detail` and `follow_up`
  readers):
  - planner inputs and call counts identical off / Stage 1 / Stage 2a;
  - Stage 1 reply identical to off;
  - the 2a reply = off + section;
  - units through the real encoder and decoder;
  - JSON = stream;
  - pending reconciliation skipped;
  - rollback of one reader;
  - unknown settings;
  - non-answers store nothing;
  - not found → no unit.
- `route.stream.test.ts` (+4):
  - the variable reaches the session at each request;
  - data switch off admits nothing;
  - the `sk:` reason and timing line;
  - one charge.
- **Old clients.**
  - Every Stage 2a unit passes `readStoredSurface`, the Stage 1 panel's check, and the unit grammar.
  - The Stage 1 panel dedupes by unit and caps at 8, and the offer is capped at 8 datasets, so per-dataset units fit.
  - Pre-Stage-1 clients ignore `data` (Stage 1 evidence).

**Gates.**
- S2-G0 (local): see the final report.
- S2-G1 needs the owner to look at the lab with an order timeline and a follow-up unit, and a VoiceOver check.
- S2-G2 needs real turns under `ASSISTANT_STREAM_DATA_READERS`, which is not set anywhere.

# Part C · Dependency sequence to full progressive rendering (research; nothing to implement now)

Each step lists what it needs **before** it starts and the invariant it must never break: no unvalidated planner
tokens, rejected attempts, internal reasoning, speculative actions or raw tool payloads reach the owner.

```mermaid
flowchart TD
  S1["Stage 1 · verified analytics (prod, admins)"] --> S1c["Stage 1 closure · G2 + F2"]
  S1c --> S2a["Stage 2a · follow-ups, orders"]
  S2a --> S2b["Stage 2b · discoveries"]
  D["Desktop correctness and context work"] -.-> S2b
  D -.-> SH
  M["F1 · shared streamed usage metering (src/lib/ai, platform-wide)"] --> SH["F2 · silent planner streaming (shadow; nothing shown)"]
  T["Stage T · title off the critical path"] --> VT
  SH --> VT["F3 · validated visible text, no-offer answers only"]
  S1c --> VT
  R["R-F4.1–5 · replay research (no model calls)"] --> F4["F4 · response contract v2: ordered semantic blocks"]
  D -.-> F4
  VT --> F4
  S2b --> F4
  F4 --> GUI["Full Progressive Generative UI (display blocks progressive; actions still terminal-only)"]
```

| Step | Needs first | What it shows early | How the invariant holds | Status |
|---|---|---|---|---|
| **Progressive Tool Results** (Stage 2) | Stage 1 closure | Server-built datasets of completed reads | Datasets, not reader payloads (facts, args, quotes never sent); allowlist; eligibility; `readSurface` | This document |
| **Shared streaming usage metering** (F1) | Owner approval of a platform-wide change to `usage.ts`; parity tests over every consumer, the Customer Agent included | Nothing | It is metering only. Without it, a streamed call records 0 tokens (`usage.ts:72–77`) | Not started (Part 3 decision 7). **Independent of Stage 2**; can run in parallel |
| **Silent planner streaming** (F2) | F1 | Nothing: the stream is accumulated server-side into the unchanged `JSON.parse` + `readProposal` | Nothing leaves the server before validation. It measures time-to-first-output and per-call durations (Q6) | Best measured after Desktop's context changes land, or its baseline is stale |
| **Validated visible text streaming** (F3) | F1; F2 data showing a p50 gain ≥ 1.5 s on no-offer turns; Stage 1 ≥ 2 weeks; Stage T | The final attempt's `message`, only when `action = clarify`, `automation = null` and no presentation was offered. All three are known before `message` by schema order | `draft` carries the attempt; `draft_reset` on any repair, refusal, incomplete or error; `done.message` is authoritative; drafts are never stored. Non-final attempts are suppressed before their first byte. Reasoning items are never forwarded | NO-GO now (feasibility §8.4 criteria) |
| **Ordered progressive semantic blocks** (F4) | R-F4.1–5 (replay over stored proposals, no model calls); Desktop's planner work settled (F4 changes the prompt and schema); paid evaluation | Each answer block once its JSON object closes **and** validates against the contract fixed before the call (offer ids, markers, running limits) | A block that fails is dropped, never shown. Citation numbers by stream order equal reading order. Currency parts are appended by the server. One text channel, so there is no narrative replacement | Research only |
| **Full Progressive Generative UI** | F4 | Model-composed display blocks, progressively | Interactive controls, forms, calculators, confirmations and proposals stay **terminal-only**: they need signing and durable `finish` first. "Full" never includes speculative actions | Target, not scheduled |

**Order of work:**
1. Stage 1 closure.
2. In parallel: Stage 2a and the F1 owner decision.
3. Stage 2b with Desktop.
4. F2 (shadow) after Desktop's context work, to get a clean baseline.
5. F3 only if F2's data clears the bar.
6. F4 replay research. It can start any time because it needs no model calls.
7. F4 itself after Desktop's planner changes settle.

---

## Distinguishing facts, proposals and assumptions (index)
- **Verified in this session:** S1–S8; the A1 reload structure; the resend path (duplicate before revision; model calls
  after `begin`); billing idempotency by request; the unit grammar; the renderer's badge gap; `PresentationSurface`
  consumers; H1 bytes against the real decoder and validator; production reader usage (S6).
- **Inferred:**
  - F2 announcement behaviour (ARIA `role=status` is atomic);
  - F3 unreachable for analytics;
  - the Stage 1 client renders Stage 2 units without change;
  - the UX benefit estimates;
  - E-FIT rarely suppressing (S6 is admin and evaluation traffic).
- **Untested:**
  - order line names are always catalog names;
  - VoiceOver's actual output;
  - Traefik delivery lag for `data` events;
  - owner perception of folding cards (F7);
  - whether non-analytics sections repeat what the prose says, and how often.
- **Proposals:** §A.7, §B.5–B.9, amendment 3, Part C ordering.

---

## Appendix 1 · H1 synthetic stream (DevTools Console)
Canonical copy: `/private/tmp/claude-501/s/814975590907/scratchpad/h1-synthetic-stream.js`, validated by
`/private/tmp/claude-501/s/814975590907/scratchpad/zz-scratch-h1.test.ts`. The copy below is the same file.

```js
// H1 · Synthetic data-event harness (DevTools Console). Zero model calls, zero server writes: while installed, every
// POST to /api/business-assistant is answered inside this tab and never leaves the browser. A reload removes it.
(() => {
  const HOLD_MS = 60000; // how long the waiting bubble stays open after the last unit (inspect layout, VoiceOver)
  const B = "00000000-0000-4000-8000-000000000000";
  const prov = (reader, extra = {}) => ({ reader, businessId: B, generatedAt: new Date().toISOString(), partial: false, synthetic: true, ...extra });
  const unit = (id, dataset, component) => ({ unit: id, surface: { type: "surface", version: 2, root: "read_unit",
    components: [{ id: "read_unit", type: "stack", direction: "vertical", children: ["ru_1"] }, { id: "ru_1", data: id, ...component }], data: { [id]: dataset } } });
  const units = [
    unit("syn_orders_count", { shape: "scalar", provenance: prov("assistant.reader.analytics"), label: "SINTETIKE · Porositë, këtë muaj deri tani", unit: "count", value: 128 },
      { type: "metric", delta: false }),
    unit("syn_top_products", { shape: "records", provenance: prov("assistant.reader.analytics"), label: "SINTETIKE · Produktet më të porositura, këtë muaj", entity: "product", total: 6,
      fields: [{ key: "product", label: "Produkti", type: "text" }, { key: "units", label: "Njësi", type: "count" }],
      rows: ["Fustan liri me mëngë të gjata, ngjyrë ulliri", "Këmishë pambuku", "Xhaketë dimri e gjatë me kapuç", "Shall leshi", "Çantë lëkure", "Rrip"]
        .map((p, i) => ({ handle: `r${i + 1}`, id: `00000000-0000-4000-8000-00000000000${i + 1}`, values: { product: p, units: 40 - i * 5 } })) },
      { type: "table", fields: ["product", "units"] }),
    unit("syn_follow_ups", { shape: "distribution", provenance: prov("assistant.reader.follow_up", { partial: true }), label: "SINTETIKE · Punët për t’u ndjekur sipas llojit",
      parts: [{ key: "k1", label: "Propozim i pambyllur", tone: "accent", value: 5 }, { key: "k2", label: "Pyetje të klientëve", tone: "warning", value: 3 }] },
      { type: "status" }),
    unit("syn_finding_support", { shape: "scalar", provenance: prov("assistant.reader.discovery", { partial: true, evidence: "ai_interpretation" }),
      label: "SINTETIKE · Zbulim nga bisedat · 9 dhjetor 2026: Klientët pyesin për kohën e dorëzimit. · klientë që e mbështesin, të paktën", unit: "count", value: 4,
      note: "Klientë që shkruan në atë lexim: 30. Citime kundër: 1. Disa citime nuk kanë klient të identifikuar, ndaj mund të jenë më shumë." },
      { type: "metric", delta: false }),
  ];
  let seq = 0;
  const frame = (type, payload) => `event: ${type}\nid: ${++seq}\ndata: ${JSON.stringify({ v: 1, ...payload })}\n\n`;
  // [delay ms, frame]: statuses, then a unit every ~2 s, then the hold, then a terminal error (clears the bubble).
  const script = () => { seq = 0; return [
    [0, frame("ready", { protocol: 1 })], [100, frame("status", { stage: "begun" })], [100, frame("status", { stage: "model" })],
    [1500, frame("status", { stage: "search", reader: "analytics" })], [300, frame("data", units[0])], [100, frame("status", { stage: "model" })],
    [2000, frame("status", { stage: "search", reader: "analytics" })], [300, frame("data", units[1])], [100, frame("status", { stage: "model" })],
    [2000, frame("status", { stage: "search", reader: "follow_up" })], [300, frame("data", units[2])],
    [1500, frame("status", { stage: "search", reader: "discovery" })], [300, frame("data", units[3])], [100, frame("status", { stage: "model" })],
    [HOLD_MS, frame("error", { status: 503, body: { error: "Provë sintetike në shfletues: asnjë kërkesë nuk u dërgua te serveri." } })],
  ]; };
  window.__h1 = { units, script, frame };
  if (typeof window.fetch !== "function" || window.__h1Installed) return;
  window.__h1Installed = true;
  const real = window.fetch;
  window.fetch = async (input, init = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    const method = (init.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (!url.includes("/api/business-assistant") || method === "GET") return real(input, init);
    const accept = new Headers(init.headers ?? {}).get("Accept") ?? "";
    console.info("[H1] intercepted, not sent:", method, url);
    if (!accept.includes("text/event-stream"))
      return new Response(JSON.stringify({ error: "Provë sintetike: kjo kërkesë nuk u dërgua." }), { status: 503, headers: { "Content-Type": "application/json" } });
    const enc = new TextEncoder();
    const body = new ReadableStream({ async start(c) {
      for (const [wait, f] of script()) { await new Promise(r => setTimeout(r, wait)); c.enqueue(enc.encode(f)); }
      c.close();
    } });
    return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream; charset=utf-8" } });
  };
  console.info("[H1] installed: the next message you send is answered by a synthetic stream in this tab only.");
})();
```

## Appendix 2 · M2 arrival and render timing (DevTools Console)
Canonical copy: `/private/tmp/claude-501/s/814975590907/scratchpad/m2-arrival-render.js` (syntax-checked). It extends
the review's snippet (§5) with `unit_painted` (first frame after a provisional card is in the DOM) and `answer_painted`
(first frame after the waiting bubble is removed).

```js
// M2 · Arrival and render timing (DevTools Console, before sending; a reload removes it). Reads only; changes nothing.
(() => {
  if (window.__pvdInstalled) return; window.__pvdInstalled = true;
  const log = (window.__pvd = []); let t0 = null, units = 0, typing = false; const real = window.fetch;
  const mark = (type, extra = {}) => { if (t0 !== null) log.push({ type, ms: Math.round(performance.now() - t0), ...extra }); };
  new MutationObserver(() => {
    const n = document.querySelectorAll(".chat-provisional .presentation-surface").length;
    if (n > units) { units = n; requestAnimationFrame(() => mark("unit_painted", { n })); }
    const now = !!document.querySelector(".chat-typing");
    if (typing && !now) requestAnimationFrame(() => mark("answer_painted"));
    typing = now;
  }).observe(document.body, { childList: true, subtree: true });
  window.fetch = async (input, init = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    const plan = url.includes("/api/business-assistant") && (init.method ?? "GET").toUpperCase() === "POST";
    if (plan) { t0 = performance.now(); units = 0; log.length = 0; }
    const r = await real(input, init);
    if (!plan || !(r.headers.get("content-type") || "").startsWith("text/event-stream")) return r;
    mark("headers");
    const [mine, theirs] = r.body.tee();
    (async () => {
      const rd = mine.getReader(), dec = new TextDecoder(); let buf = "";
      for (;;) {
        let chunk; try { chunk = await rd.read(); } catch { mark("stream_broken"); break; }
        if (chunk.done) { mark("stream_end"); break; }
        buf += dec.decode(chunk.value, { stream: true }); let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const ev = buf.slice(0, i); buf = buf.slice(i + 2);
          const type = (ev.match(/^event: (.*)$/m) || [])[1];
          if (type) mark(type, { bytes: ev.length });
        }
      }
      setTimeout(() => console.table(window.__pvd), 800);
    })();
    return new Response(theirs, { status: r.status, statusText: r.statusText, headers: r.headers });
  };
  console.info("[M2] installed: send one message, then read console.table(window.__pvd).");
})();
```
