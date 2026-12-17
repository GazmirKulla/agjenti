# Progressive Tool Results (Stage 2a), F2 and P0-4: independent review handoff and status

**Branch:** `research/progressive-tool-results`. It was rebased on `main` `b7868833` (Desktop's approved P0-1, P0-2
and P0-6 integration). It is local only: not pushed, merged, deployed or enabled. The pre-rebase state is tagged
`backup/progressive-tool-results-pre-rebase`.

**Reviewer: inspect the committed code and run the tests yourself. Do not rely on the implementation report or on this
document's claims.**

## 1. Commits (the three reviewed by the owner, after the rebase, plus three added in this round)

| Before rebase | After | Subject | Files |
|---|---|---|---|
| `fd8c43c9` | `b06a40a7` | research, harnesses, S1/S2/S3/S7 characterization | spec, `progressive-correctness-handoff.md`, `e2e/progressive-data/h1-synthetic-stream.js`, `m2-arrival-render.js`, `progressive-correctness.characterization.test.ts`, `progressive-harness.test.ts` |
| `9b91bbed` | `22f7d905` | F2: provisional data outside the status live region | `waiting-bubble.tsx` (+test), `panel.tsx`, `globals.css`, `messages.ts`, `src/app/lab/progressive/*`, `e2e/progressive-data/lab-check.mjs`, spec |
| `9dd85015` | `d2f88415` | Stage 2a: follow-ups and order reads | `read-data.ts`, `stream-policy.ts`, `service.ts` (hook), `route.ts`, `read-data.stage2(.integration).test.ts`, `route.stream.test.ts`, `read-data.test.ts` (fixture `kind`), `tracking/capabilities.ts` (comment), `agent-report/capabilities.ts` (one line), M0 §15, spec, lab page |
| — | `3805f085` | P0-4: Sources of a five-block answer kept | `citations.ts` (`currencyPartsInSurface`), `service.ts` (`finish`), `five-block.integration.test.ts`, `currency-parts-surface.test.ts`, `assistant-five-block-reply-omission.md` |
| — | `9a9dcaea` | Stage 2a adversarial external text, dataset identity, identifiers | `read-data.stage2.integration.test.ts`, M0 §15.8, spec |
| — | `7652cbaf` | Stage 2a synthetic browser scenarios, in-tab timing | `src/app/lab/progressive/scenarios(.test).ts`, `lab.tsx`, `page.tsx`, `lab-check.mjs` |

The only rebase conflict was `agent-report/capabilities.ts`. Desktop's two P0-6 lines were kept, and the Stage 2a line
was added after them.

## 2. How to run

```
npx vitest run                                  # full suite
npx vitest run src/lib/business-assistant/read-data src/lib/business-assistant/five-block.integration.test.ts \
  src/lib/business-assistant/currency-parts-surface.test.ts src/app/api/business-assistant/route.stream.test.ts \
  src/components/business-assistant/waiting-bubble.test.ts src/app/lab/progressive \
  src/lib/business-assistant/progressive-*.test.ts            # focused
npx tsc --noEmit -p . && npx eslint . && npm run build
yarn e2e:streaming-runtime
# synthetic browser check (no .env.local in the worktree; placeholders so nothing can reach a database):
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:9 NEXT_PUBLIC_SUPABASE_ANON_KEY=lab SUPABASE_SERVICE_ROLE_KEY=lab npx next dev -p 3197
LAB_URL=http://localhost:3197 node e2e/progressive-data/lab-check.mjs
```

## 3. What to verify (owner's list), with where to look

| # | Requirement | Where | Test |
|---|---|---|---|
| 1 | Tenant isolation, server-side authorization | Readers authorize before reading (`readers.ts readAuthorized`, untouched). Every unit passes `readSurface(S, businessId)` (`read-data.ts liveUnit`). The client checks again (`readStoredSurface`, one owner) | `read-data.stage2.test.ts` "another business"; integration "valid for this business" |
| 2 | Module entitlements, feature gates | Untouched: `reader-contracts.ts` modules; `planning.surfaces` gate in `readDataCollected`; `dataAdmitted` (ASSISTANT_STREAM_DATA) | route test "data switch off admits nothing" |
| 3 | Fail-closed reader configuration | `stream-policy.ts dataReaders` | `read-data.stage2.test.ts` allowlist cases; route test per request |
| 4 | Exact Stage 1 when unset or invalid | Analytics path: `eligibility` returns null for analytics; `unitsOf` gives one unit; `allowed` keeps Stage 1's shape rule (reader-provenance check only for Stage 2 readers) | Stage 1 suites unchanged (only the `kind` field added to one fixture); integration "Stage 1 reply identical to off"; "unknown or empty setting" |
| 5 | Currency parts atomic | Analytics unit = whole reading. P0-4 folds every missing part of a reading or none | `read-data.integration.test.ts` F1 cases; `five-block` asserts both currencies |
| 6 | Current standing, evidence fitting | `read-data.ts eligibility` (all fitted facts `current`, status `read`, no `evidence_budget:`) | `read-data.stage2.test.ts` (mixed standings; budget code pinned against the real `fit`); integration pending reconciliation |
| 7 | No extra DB queries, model calls, model context | The hook uses the reader's returned result and the turn's datasets only | Integration: model inputs and call counts equal across off / Stage 1 / 2a; `m.writes` empty. **Reviewer: confirm no new `from(`/`rpc(` in the diff** |
| 8 | Stored content, billing, execution, Customer Agent unchanged | No change in `persistence.ts`, `request.ts`, `src/lib/ai/**`, actions, agents | Route test "one charge"; integration "message identical" |
| 9 | JSON/SSE parity, old clients | Section decided in `finish` for both transports; units validated as the Stage 1 panel validates | Integration "JSON = stream"; every unit through `encodeEvent` → decoder → `readStoredSurface` |
| 10 | Disconnect, duplicate, recovery | Untouched (route/stream-response/persistence) | Stage 1 route tests (disconnect, failed turn); `streaming-runtime` |
| 11 | No provisional action controls or model output | `liveUnit`: `defaultComponent` only; §14.3 exclusions | Integration regex for prose/queries/adjust/calculator/form/choices/token/preview/actionPlan |
| 12 | Block and byte limits | Unchanged constants. P0-4 folds only when over `MAX_BLOCKS` and the surface still validates | `five-block` "four blocks or fewer: exactly today's"; `currency-parts-surface` decline cases |
| 13 | Section yields before any answer block | `withReadData` F1 and F4 | `five-block` "Stage 1 on: the answer's four blocks are kept"; Stage 1 F1–F4 tests |

**Identical stored content vs identical stored blocks.**
- With Stage 2a on, the stored **message text** (history, copy, the model's next turns) is identical to off.
- The stored **blocks** are the off blocks plus at most one trailing supplementary block (`root: read_data`), when
  there is room.
- P0-4 changes both text and blocks, but only for replies that would have assembled five blocks. There, the currency
  values move from their own block into the surface, and the Sources are no longer cut.

## 4. Review status in this round (self-review; not independent)

| Finding | Severity | Status |
|---|---|---|
| R-1 Business-system labels (website status, courier status, website product name) are forwarded as text before the answer. A contact detail that a business system writes into them is sent early. Same viewer, same text as the orders page, composed answer and section | Medium (contract clarity) | Verified adversarially; **owner decision** §15.8 (a) confirm, (b) hold the timeline unit until the terminal, (c) fixed codes (Desktop) |
| R-2 The order UUID is in the items table rows: the records schema requires it, but the table renderer does not use it | Low | Stated in §15.8. Removing it needs a protocol/builder change |
| R-3 E-FRESH does not fix dataset identity: a later read under a taken key is neither sent nor offered | Low for 2a (orders keyed by number; follow-ups take no filter) | Tested; root fix is Desktop's S2 |
| R-4 P0-4 residual: parts not in the offer, or a surface that would not validate, still lose the Sources | Low (rare combination) | **Blocker**, options in `assistant-five-block-reply-omission.md` |
| R-5 F2 structure verified in Chromium, not with a screen reader | Medium until checked | Checklist §6 |

## 5. Zero-cost validation evidence (2026-12-17)

**Synthetic browser (`lab-check.mjs`, local `next dev`, placeholder Supabase settings): passed at 375 and 1280 px.**
- **H1 (Stage 1):** reconciliation (bound + 3 sectioned), stored text unchanged.
- **Stage 2a `stage2`** (built by the real builders, eligibility, live units, encoder and `withReadData`):
  - order #123 items, value and timeline, plus a partial order #124 (items and value marked "Të dhëna të paplota");
  - the pending order #125 is never shown (skipped `standing`);
  - the follow-ups card shows "të paktën";
  - final reply: 1 bound, 5 sectioned.
- **`error` and `interrupted`:** the same six cards, then none left and no reply.
- **In every run:**
  - 0 surfaces inside a status region;
  - status text at most 50 characters;
  - 0 horizontal overflow;
  - 0 requests leaving the tab or to `/api/`.
- **Synthetic in-tab enqueue→paint** (36 cards): median 6 ms, p95 15 ms, max 16 ms. This is browser-only time from the
  lab's own stream to the painted card. **It is not server-to-browser transport timing**, which stays unmeasured
  (M2, needs real turns).

**Stored production replies (read-only `select`, no turn created; the 2 replies with a section, both from 17 Dec, admin
smoke test), checked against this branch's code:**
- both parse whole (4 and 3 blocks);
- the section is last and validates;
- neither the heading nor any section line is in the stored text, so history and copy are unchanged;
- the caption hides only the blocks' text form;
- the Sources and the section render.

The local copy of the rows was deleted after the check. **Not done:** opening those replies in the real panel (reload,
the copy button, the 375 px panel). That needs the owner's session.

**Not executed (not passed):** VoiceOver or any screen reader; any real-transport check; the real panel at 375 px with
live data.

## 6. VoiceOver checklist (zero cost: the lab on the local network; no model, no production)

Run `next dev` as in §2. A phone on the same network opens the "Network" address it prints, at
`/lab/progressive?scenario=stage2&pace=3000`. Development only; the lab is a 404 in production.

1. **macOS Safari + VoiceOver (⌘F5):** while waiting, the status is read as "Po lexoj të dhënat", then "Të dhëna të
   lexuara deri tani: N" once per new card. **No table, number or label from a card is read automatically.**
2. **The group:** VO+→ (or the rotor, "Groups") reaches the group "Të dhënat e lexuara deri tani". Its cards are
   readable one by one, and the table reads row and column headers.
3. **The pending order:** nothing about #125 is ever read.
4. **The end:** for `stage2`, the reply is read once. For `?scenario=error` and `?scenario=interrupted`, the cards
   disappear and nothing stale remains in the rotor.
5. **iOS Safari + VoiceOver:** repeat 1–4. Then swipe through the group; at 375 px nothing is cut and no horizontal
   scroll appears.
6. **Record per step:** device, OS, browser, pass/fail, and what was spoken that should not have been.

## 7. Coordination with Desktop

**Desktop owns:** P0-3, S1, S2, S7, evidence text and history semantics, intent and coverage contracts, and planner
telemetry and context. **CLI owns:** the S3 renderer change, coordinated with Desktop (Desktop §18).

**S3 / evidence badge (owner: one coherent implementation, no duplicate analytics label, no linguistic matching).**
The renderer badge comes from `provenance.evidence`. The duplicate exists because analytics AI metrics also say it in
their label (`analytics/result.ts:231`). The coherent change is therefore one commit pair, landing together:
- the CLI renderer badge in `Metric`/`Chart`;
- Desktop removing the label suffix (which changes the planner offer and history text, so it needs the path diff).

Not implemented in this round.

**P0-3 impact (Desktop §19, plan only; nothing of P0-3 is on any branch reviewed here).**
- **Section and dispositions.** A recovery passes a server-composed `clarify` through `finish`, so
  `withSupplementaryData` would run. Units would become `bound`/`sectioned`, and the `streamed` reason would end
  `completed`, which reads like a normal answer.
- **Required.** The recovery marks itself on `planning`. `withSupplementaryData` either keeps the section and adds a
  code (e.g. reason suffix `:recovered`), or leaves it out. The telemetry keeps the original failure (Desktop already
  plans `failure` unchanged and `recovered: partial_from_readings`).
- **Provisional units** are unaffected: they were sent before the failure and are cleared at the terminal event.
- **P0-4 fold** applies to a recovered reply like any other (same `finish` path). No second presentation path.
- **E-FIRST** is shared: P0-3 uses at most the first read of a positional-key reader kind until S2 is fixed.

**Exact overlap.**

| File / function | This branch | Desktop next | Risk |
|---|---|---|---|
| `service.ts finish` | P0-4 fold (before `formatOwnerReply`) | P0-3 recovery enters `finish` | Medium: review together; rerun `five-block` and Stage 1/2a integration tests |
| `service.ts readDataCollected` / `runSearch` call | Stage 2a hook | batched reads (§22, design) | Medium when batched reads start: per-item emission order |
| `readers.ts fit` / `runReader` | read only (E-FIT pins the `evidence_budget:` code) | S1 fix | Planned: E-FIT test fails first if the code changes |
| `reader-datasets.ts` keys, notes | read only | S2, S7 | Planned: S2/S7 characterization tests invert in Desktop's commit |
| `presentation-surface.tsx` | none yet | none | S3 renderer: CLI, coordinated |
| `text.ts` | none | S3 text form | — |
| `agent-report/capabilities.ts`, `tracking/capabilities.ts` | one line, one comment | P0-6 lines | Textual |

**Integration order (proposal).**
1. This branch, after independent review: it already sits on Desktop's integration.
2. Desktop P0-3, rebased on it (it enters `finish` after the P0-4 fold).
3. S1 → S3 renderer + label (paired) → S2 → S3 text → S7, as in Desktop §18.

After each step: Stage 1 and 2a integration tests, `five-block`, the characterization tests (invert only the test of the
defect that step fixes), full suite, tsc, eslint, build, streaming runtime. Characterization tests are never updated
just to pass.

## 8. Gates

| Gate | Status |
|---|---|
| Stage 1 G1 | Deterministic and synthetic parts done; owner use not evaluated |
| Stage 1 G2 | **Open.** Browser arrival vs render (real transport) and a live disconnect are not measured (paid turns deferred); VoiceOver is not run; the real panel is not checked with stored replies |
| S2-C0 | Met for code: rebased on Desktop's integration, overlap reviewed. Desktop's P0-3/S1/S2 are not landed |
| S2-G0 (local) | **Passed on the rebased branch (2026-12-17):** vitest 635 files / 5,123 tests, 0 failed; tsc clean; eslint 0 errors (17 pre-existing warnings in untouched files); `npm run build` passed (lab routes 404 in production); `yarn e2e:streaming-runtime` 3/3; lab check passed |
| S2-G1 | Synthetic part done (lab scenarios, 375/1280). VoiceOver and the owner's look at the lab are outstanding |
| S2-G2 | Not started (needs deploy, activation for admins, real turns) |

## 9. GO / NO-GO

| Step | Verdict | Conditions |
|---|---|---|
| Local integration (merge to `main` after review) | **GO, conditional** | Independent review with no unresolved high-severity finding; the owner accepts the P0-4 residual as documented |
| Deployment with Stage 2a disabled | **GO, conditional** | The variable stays unset (Stage 2a inert, Stage 1 identical by test). It ships: F2 for every streamed panel (display only), and P0-4 for every owner (only five-block replies change). §15.8 not needed while disabled |
| Admin activation of Stage 2a | **NO-GO now** | Needs: deployment; the owner's §15.8 decision; VoiceOver checklist passed; at least a few real admin turns with order and follow-up reads (paid turns, currently not authorized); a separate approval |
