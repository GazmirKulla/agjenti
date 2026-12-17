# Progressive Verified Data, Stage 1: independent review

**Reviewed:** 2026-12-17. Branch `feat/progressive-verified-data` at `d8409bab`, rebased onto `b4dbf070` (code baseline `a72e2604`).
**Method:** I read the implementation directly (`read-data.ts`, `service.ts`, `route.ts`, `stream-protocol.ts`, `stream-response.ts`,
`stream-reader.ts`, `panel.tsx`, `blocks.ts`, `validate.ts`, `reader-datasets.ts`, `readers.ts`, `citations.ts`) and wrote two temporary
reproduction tests, which I ran and then deleted. I made no model calls, no production reads or writes, no merge, push or deploy, and
changed no switches.

---

## 1. Findings, by severity

### F1 · Medium · Stage 1 · CONFIRMED by reproduction: the section repeats a reading the answer already shows
- **Where:** `read-data.ts:122`. `bound` counts only the dataset keys of the answer's **surface** blocks. The answer's currency
  block "Vlerat sipas monedhës" (`service.ts:773` `currencyParts` → `citations.ts:72` `currencyPartsBlock`) is a `metrics` block that
  shows the totals of every multi-currency reading the surface does not bind. Its ids never enter `bound`.
- **Effect:** the same reading appears twice: once in the answer, as "363 EUR / 56 950 ALL", and again in the closed section
  "Të dhëna shtesë të lexuara", as two cards. The heading says the data is *additional*, which is false for this reading.
- **Reproduction:** the real planner path from `read-data.integration.test.ts`, with one `orders.value` read (totals EUR 363 and
  ALL 56 950) and a plain `clarify` answer with no presentation:
  - off: `[metrics "Vlerat sipas monedhës" (363 EUR, 56 950 ALL), metrics "Burimet e lexuara"]`
  - on: `[metrics "Vlerat sipas monedhës", metrics "Burimet e lexuara", surface {an_bac8…: 56950 ALL, an_f322…: 363 EUR}]`,
    disposition `sectioned`.
- **When it happens:** on every multi-currency money reading that the composed surface does not bind. That includes turns where
  the model declines or the server rejects the presentation. Zana and Filiz both have EUR and ALL.
- **The spec contradicts itself here:** I4 says "a dataset appears at most once … in the answer or in the section", and §12.4
  (spec line 565) says "`currencyParts` sees the section's ids as shown". The implementation record (line 714, "Restated totals")
  accepts the repetition as the price of I1. No currency is summed and no value is wrong, so this is a presentation defect, not a
  data error.
- **Possible fix inside Stage 1, with I1 kept (owner's decision, not implemented):** in `withReadData`, count as bound the
  readings that the currency block already shows (the `turn.readings` ids that `currencyPartsBlock` lists). The answer would stay
  byte-identical, and the reading would get disposition `bound` instead of `sectioned`.

### F2 · Low · a11y: the provisional data sits inside a `role="status"` live region
- **Where:** `panel.tsx:831–833`. The `.chat-provisional` cards, including tables and charts, render inside
  `<div className="chat-typing" role="status" aria-label={step ? undefined : "Po shkruan"}>`.
- **Risk (not verified with a screen reader):** a screen reader may read whole tables aloud each time a unit arrives. And when no
  step label is set, `aria-label="Po shkruan"` replaces the content's accessible name.
- **Check at G1:** VoiceOver. **Likely fix:** render the provisional block as a sibling of the status element, not inside it.

### F3 · Low · Theoretical: a unit is "the ids new to this turn", not the reader's own output
- **Where:** `service.ts:741`. `ids = Object.keys(readers.datasets).filter(id => !before.has(id))`.
- **Risk:** suppose a reading returns one currency part whose id the turn already holds together with a new part (same args,
  period and currency, `analytics/result.ts:239`). The unit would then hold only the new part: atomicity would break, both live
  and in the section. This needs the same query to return a different set of currencies within one turn. I found no realistic
  path. `turn.readings` (`readers.ts:479`) already keys on `Object.keys(output.datasets)`, which would be the safer identity.

### F4 · Low · Changed with the switch off: the second caption form in `blockCaption`
- **Where:** `blocks.ts:227`. This runs whatever the switch says.
- **Analysis:** it is tried only after today's form fails, and only when the last block is a non-narrative surface. It removes
  text only when that text is exactly the text form of the blocks displayed above. Existing stored replies match the first form,
  so I found no way to misread a historical reply. Nothing is lost: any text it hides is still shown by the blocks.

### F5 · Info · Client validation checks for one consistent business, not the expected one
- **Where:** `validate.ts:165` `readStoredSurface`. It checks that all datasets name **one** business, not **which** business.
- **Why this is acceptable:** the real control is on the server. `readSurface(…, membership.business.id)` runs before enqueue
  (`liveUnit`), when the section is built (`withReadData`), and again in persistence (`storableBlocks(…, businessId)`). The event
  arrives on the authenticated same-origin response. Every stored surface is handled the same way today, and the spec records it
  (§12.4).

### F6 · Info · Spec and implementation use different measurement names
- The spec (M2, M6, §5 line 302) says `stream.firstDataMs`, `assistant.read_data shown`, and reason `units:<n>:bytes:<b>`.
- The code uses `[assistant.timing]` `data.firstEnqueuedMs` and `firstStatusMs`, `assistant.read_data` point `streamed`
  (`durationMs` = first enqueue), and reason `b:…:s:…:nr:…:bytes:…` for `sectioned` and `not_sectioned`.
- The G1/G2 walkthrough below uses the code's names. Update the spec to match.

### F7 · Info · UX: provisional data disappears (by design; judge at G1)
- For configuration proposals, exhausted attempts, a read on the last attempt, and errors, the live cards disappear with nothing
  in their place.
- For answers, the cards reappear only inside a **closed** `<details>`. The owner sees data, and then it seems to fold away.

### Pre-existing, separate from Stage 1 · the five-block Sources omission is reproducible
- I reproduced it on my own: `storableBlocks` and `formatOwnerReply` given five blocks
  `[table, table, surface, Vlerat sipas monedhës, Burimet e lexuara]` keep four. Sources is cut from the blocks, and also from
  the text (`textHasSources: false`).
- Stage 1 does not make it worse: the section is added only when the answer has at most 3 blocks (`read-data.ts:140`). It does
  not fix it either. It stays in `assistant-five-block-reply-omission.md`.

---

## 2. Invariants verified (by reading the code, and pinned by tests unless noted)

| Invariant | Result | Evidence |
|---|---|---|
| No added model calls, readers, queries, prompts, schemas or model context | ✅ | `readDataCollected` and `withSupplementaryData` are pure over datasets already in memory. `askModel` is unchanged. No prompt or schema file in the diff. Integration test: identical model inputs, off vs on |
| Switch off unchanged | ✅ with F4 | `access.session.data` is set only when admitted (`route.ts`). What still differs with the switch off: the `readUnits: []` field, `blockCaption`'s second form (F4), and the writer no longer spends a sequence number on an event that fails to encode |
| Status streaming unaffected | ✅ | `data` is additive and never terminal. The reader handles it before `done`. Unknown events are still ignored |
| JSON ≡ SSE final reply | ✅ | The section is decided in `finish`, from `access.session.data`, before the transport branch. Test I8 |
| Customer Agent, metering, billing, persistence semantics | ✅ | Untouched. Still `meteredRoute`. Persistence uses the same `storableBlocks` and the same write |
| Reuse | ✅ | `defaultComponent`, `readSurface`, `storableBlocks`, `PresentationSurface`, and the `section` component's `collapsed` |
| Tenant | ✅ server / F5 client | See F5 |
| Currency atomicity | ✅ (F3 theoretical) | `collectDatasets` adds a multi-part analytics reading all together or not at all. `partial_unit` keeps a reading's parts from being split between the answer and the section |
| Coverage and provenance | ✅ | The datasets pass through unchanged and are drawn by the same renderer |
| No model text or controls before the terminal event | ✅ | Only `defaultComponent`. Allowlisted shapes are scalar, series, distribution and records. No `queries`, so no `AdjustableView`, no view report, no signed query |
| A reading that no model request carried | ✅ | `modelStarted` is incremented only in `askModel`, which sends the whole planning context. `at >= modelStarted` → `not_retained:unsent`. Tested |
| Enqueued, delivered, bound, sectioned and not-retained kept apart | ✅ | `transport.enqueued` is the writer's return value. Delivery is never claimed. Dispositions are counted only for a 200 reply (`route.ts`) |
| Late, duplicate, malformed and oversized events | ✅ | `!settled` guard and the terminal latch. 64 KiB check before the sequence number. The decoder refuses a bad unit or a non-object surface. The panel deduplicates and caps at 8. The client has no 64 KiB check of its own (it relies on the 8 MiB cap) |
| Disconnect, provider failure, exhausted attempts, non-answers | ✅ | Tests: no section, no dispositions, live units not retained, one charge |
| Supplementary blocks kept out of history and copy | ✅ | `content` is unchanged. Model history reads `content`. Copy uses `message.content` |

---

## 3. Verification results (local, worktree)

| Check | Result |
|---|---|
| Focused tests (read-data, integration, stream-data, route.stream, stream-client, blocks, stream-protocol) | 7 files, 112 passed, 16 todo |
| Full suite, two runs | both: 625 files passed (19 skipped); 5,038 passed, 165 skipped, 16 todo. Matches the implementation record |
| `tsc --noEmit` | 0 errors |
| `eslint` | 0 errors, 17 warnings, none in changed files |
| `next build` | compiled successfully |
| `yarn e2e:streaming-runtime` | 3/3 pass. It is a generic Next standalone probe and does **not** send data events |
| `deps:check` | depcruise: 1 error, a worktree artifact. `node_modules` is a symlink, so the baseline path for `transcription.ts → openai` no longer matches. The same check on the `main` checkout is clean, and the branch does not touch that file. module-pairs: `integrations ↔ products`, known and pre-existing |
| `aib:smoke` | not run (known failing since `f4e20eba`) |

What each kind of check covers:
- **Deterministically verified:** everything in §2, through unit and integration tests on the real planner path (model and
  database stubbed).
- **Static component rendering:** the record's 375 px and 1280 px renders of the real components and stylesheets. I did not
  repeat them.
- **Real app or browser:** **not done.** No running build has shown a live unit.
- **Production:** not done. Needs G2.

---

## 4. Verdicts
- **Local integration: GO.** The default is off, the switch-off path is verified, and the suite, types and build are green. Record the F1 and F6 decisions with the merge.
- **Production deployment (code with the switch off): GO** after the usual `yarn build` before push. Only F4 runs with the switch off, and it is low risk.
- **Admin-only activation (`ASSISTANT_STREAM_DATA=admins`): NOT YET (CONDITIONAL).** It needs:
  1. the owner's decision on F1 (accept the repetition, or the in-Stage-1 fix);
  2. the G1 walkthrough below passed, including the VoiceOver check for F2;
  3. explicit authorization for the switch change.

---

## 5. G1 / G2 walkthrough

> **G1 caveat:** `.env.local` points to production Supabase (`db.agjenti.app`). A local panel walkthrough therefore reads
> production data, **writes assistant messages to production**, and makes paid model calls. The local Docker stack is deferred
> (Docker 29). G1 needs the owner's explicit approval to run against production data.

### Measurement snippet (paste in the DevTools Console before sending; a reload removes it)
It records times client-side only, relative to the request start, and changes nothing on the server:
```js
(() => { const f = window.fetch; window.__pvd = []; window.fetch = async (...a) => { const t0 = performance.now(); const r = await f(...a);
  if (!String(a[0]).includes('/api/business-assistant') || !(r.headers.get('content-type') || '').startsWith('text/event-stream')) return r;
  const [x, y] = r.body.tee(); (async () => { const rd = x.getReader(), dec = new TextDecoder(); let buf = '';
    for (;;) { const { done, value } = await rd.read(); if (done) break; buf += dec.decode(value, { stream: true }); let i;
      while ((i = buf.indexOf('\n\n')) >= 0) { const ev = buf.slice(0, i); buf = buf.slice(i + 2); const type = (ev.match(/^event: (.*)$/m) || [])[1];
        if (type) window.__pvd.push({ type, ms: Math.round(performance.now() - t0), bytes: ev.length }); } }
    console.table(window.__pvd); })();
  return new Response(y, { status: r.status, statusText: r.statusText, headers: r.headers }); }; })();
```
- **M1, first status:** the first `status` row. Server: `firstStatusMs` in `[assistant.timing]`.
- **M2, first verified data:** the first `data` row. Server: `data.firstEnqueuedMs` in `[assistant.timing]`, and the
  `assistant.read_data` `streamed` event's `durationMs`.
- **M3, first meaningful content:** `min(first data, done)`.
- **M4, total completion:** the `done` row. Server: `totalMs`. Also compare with DevTools Network → the request → Timing (total)
  and the EventStream tab.

### G1, local build (only after approval)
1. In the worktree, start the build with `ASSISTANT_STREAM=admins ASSISTANT_STREAM_DATA=admins` set for that process only:
   `yarn build && ASSISTANT_STREAM=admins ASSISTANT_STREAM_DATA=admins yarn start`.
2. Sign in as platform admin and open a business with "Raporti i përbërë" on. Open DevTools Network with Preserve log and
   Disable cache, and paste the snippet.
3. **Multi-read:** ask something that needs 2–3 analytics reads (count, value and top products this month).
   - Expect the "Të dhënat e lexuara deri tani" cards in the waiting bubble.
   - On `done`: the answer, then Sources, then the closed "Të dhëna shtesë të lexuara".
   - Opening the section shows the same values as the live cards.
4. **F1 case:** ask only for the value of orders this month (EUR and ALL). Judge the repetition between "Vlerat sipas monedhës"
   and the section.
5. **Refresh** gives the same reply as live. **Copy** gives the message text only, without the section.
6. **375 px:** no horizontal overflow, in the live bubble or in the final reply.
7. **Interrupt after the first `data` row:** turn DevTools offline or press Stop. The history should show the stored reply with
   its section. A recovered resend should return the same reply.
8. **Non-answer:** a configuration request that triggers a read. The live cards should disappear, and nothing should be stored.
9. **VoiceOver (F2):** listen to what is announced when a unit arrives.
10. **Server log:** `[assistant.timing]` should have `firstStatusMs` and `data:{attempted, invalid, enqueued, dropped,
    firstEnqueuedMs, collected}`. Check Platform Admin → Shëndeti i Agjentit for `assistant.read_data`.

### G2, production with `admins` (only after explicit authorization)
1. Set `ASSISTANT_STREAM_DATA=admins` in Coolify and restart. Rollback: `off` and restart.
2. Run at least 5 real multi-read analytics turns, and record M1–M4 from both the snippet and the server.
   `firstEnqueuedMs < totalMs` should hold. Report the gain as measured.
3. **M5:** `[assistant.planning]` `modelStarted` and tokens, compared with similar turns with the switch off.
4. **M6:** the bytes in the `sectioned` reason.
5. **M7:** the next turn's input tokens are unchanged.
6. Reload equals live. One interrupted turn recovers with its section.
7. One `consume_assistant_reply` per requestId.
8. The `not_retained` reasons are rare and explained.
