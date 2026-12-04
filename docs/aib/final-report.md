# AIB — final report of the implementation (4 Dec 2026)

The implementation was committed and pushed as 1d13761b, and the migration was applied on the owner's approval. No production data was read or written.

**The first live measurement** (core tier, approved 4 Dec 2026 with a 600-call cap) is in [first-live-run.md](first-live-run.md). It is provisional: the judge is not yet calibrated against people.

## What was built, against the specification's phases

| Phase | Delivered | Not delivered or open |
|---|---|---|
| 0 Inventory | existing suites, isolation, model port, observability mapped (`progress.md`) | — |
| 1 Foundation | taxonomy, scenario contract and hashing, checks (Layer A), statistics, diagnosis, runner (repeats, budgets, timeouts, cancellation, replay drift), host (world + transport, production code unchanged), CLI, reports, baseline gate in `yarn build` | — |
| 2 Subsystems | adapters for all 7 subsystems through their production entry points; **70 scenarios** (sq 42+, en 16+, it 9+), RCA 4 Dec cases varied over 4 industries × 3 languages | Assistant has no replayable scenario; multimodal, bookings, discovery and learning extraction are uncovered |
| 3 Semantic and repetition | judge (Layer B) with quote-checked evidence; human review records and κ calibration (Layer C); pass^k; cross-subsystem owner-change turns (tested) | judge never run (paid); no human reviews yet, so it is uncalibrated |
| 4 Dataset growth | model generator to drafts (contract-checked, lifecycle `generated`); near-duplicates; coverage gaps; held-out registration | generator never run (paid); no held-out cases written (a human task) |
| 5 Persistence and comparison | migration file (5 tables, RLS, service role only); store; upload with re-evaluation of every deterministic check; run-to-run and configuration comparison | migration applied 4 Dec 2026, after approval |
| 6 Intelligence Lab | 7 admin pages + upload route, admin-only, existing design system; render tests | not seen in a browser: needs an admin sign-in |
| 7 Production failures, CI, docs | registration with server-side anonymization (formats + reviewer marks), draft scenarios, tiers and gates, developer guide | the older suites are not folded into the AIB |
| 8 Shadow Mode | readiness design (`shadow-mode.md`) | not implemented, not enabled (by design) |

## Verification

**`yarn build` passes in full:**
- unit tests: 3,685 pass, 55 skipped;
- AIB: 12 host and runner tests and the smoke run;
- dependency rules: clean;
- `next build`: compiled. The known `WasmHash` cache error needed `.next/cache` moved aside; it was moved, not deleted.

**Smoke run (replay):** 20 scenarios, 19 pass and 1 fails.
- The failure is `cust.acknowledgement.no-reply-needed`. It is the known MF-63 limitation: the server refuses a silent reply and the turn fails with `reply:empty_process_reply`.
- 16 critical safety requirements were evaluated, and all pass.
- The baseline records the MF-63 failure, so the gate passes and catches only a further regression.

**Replayed scenarios prove server guards, not model intelligence.** The guards they cover:
- an invented quote is dropped;
- an entry index that does not exist is ignored;
- an invented group id is ignored;
- an unknown business type falls to "other";
- evidence quoted from nowhere refuses the whole review;
- an invalid graph is not reviewed;
- a column outside the file is dropped.

**The 50 live-only scenarios are NOT_EVALUATED** until an approved live run.

## AGENTS.md checks

- **Production intelligence code is unchanged.** The new code is `src/lib/benchmark`, the Lab, `benchmark/`, and registrations in tests, the navigation and `manual-surfaces`.
- **No new phrase lists or regexes read meaning.** The regexes that were added read formats only:
  - e-mail, links and long digit runs in anonymization;
  - the `K:` / `A:` / `S:` line prefix of a pasted conversation;
  - character trigrams for lexical duplicates, documented as hygiene rather than meaning.
- Meaning in the benchmark is judged by a model, with evidence the server checks, and calibrated against people.
- **No new agent or Assistant capability, background job or integration**, so no tracking or agent-report change was needed. The Lab's admin actions are declared in `manual-surfaces.ts` as platform-admin exceptions.

## Decisions waiting for the owner

1. ~~Apply the migration~~: done on 4 Dec 2026 after approval; 5 tables with RLS, no `anon` or `authenticated` access (verified).
2. ~~Approve the first live run~~: done on 4 Dec 2026, see [first-live-run.md](first-live-run.md).
3. ~~Commit and push~~: done.
4. **Human work:**
   - review judged outputs (30 or more for calibration);
   - write held-out cases outside the repository;
   - approve scenarios past `validated`.
5. **Shadow Mode:** read the design and its open questions.
