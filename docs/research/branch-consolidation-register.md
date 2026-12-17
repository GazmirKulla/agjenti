# Branch consolidation register (18 December 2026)

This is the permanent record of where every piece of completed work lives.

**Baseline**
- `main` = `f8605635`. Production runs `19b28ed5`; the later commits are `[skip ci]` docs only.
- Consolidation branch: `integration/consolidation-20261218` (worktree `.claude/worktrees/consolidation`).
- Migration-dependent package: `package/five-blocks-20261218` (worktree `.claude/worktrees/five-blocks-pkg`). It is
  stacked on the consolidation branch.

**Method:** `git cherry` (patch-id equivalence) for every branch ahead of `main`, `range-diff` for replayed commits, and
a file comparison for docs, stashes and uncommitted worktree files. Nothing was deleted, force-pushed, merged or
deployed.

Classes: **fully integrated** · **partially integrated** · **ready** · **blocked** · **incomplete** · **superseded** ·
**experimental**.

## 1. Branches with work not in `main`

| Branch @ commit | Purpose | Already in main | Remaining unique | Status | Dependencies / blockers | Validation | Disposition |
|---|---|---|---|---|---|---|---|
| `fix/task2-corrective` @ `b7bc76b5` (pushed) | Task 2 corrective package: titles, escaped line breaks, 44 px, Sources omission; streamed-section auto-open | — | All 10 commits | **ready**, in consolidation | None | Full gates 18 Dec (see §4); lab browser checks at 375/1280 px | Merge via the consolidation branch |
| `feat/streamed-section-open` @ `33bb9e05` | Streamed section starts open for the turn just streamed | Its 12 Round 3 commits (patch-equivalent) | `50df6002`, `810c18f5`, `33bb9e05` | **superseded**: the same 3 commits are in `fix/task2-corrective` (`a9a80869`, `21176cc0`, `4ecb4c60`) | — | — | Keep the branch; do not integrate again |
| `wip-e-original` @ `33c9d559` | First version of the streamed-section commit | 6 Round 3 commits | `33c9d559` | **superseded**: `range-diff` shows it identical to `a9a80869` | — | — | Keep; nothing to integrate |
| `feat/s2-supersession-marker` @ `731c367a` | Server labels a superseded reading; the offer marks it for the planner | 12 Round 3 commits | `96aabf3b`, `914e25db`, `731c367a` | **ready**, in consolidation (`c3667b3c`, `0aed267f`, `4cb017b0`) | Conflicted with main's A-B-A fix (`07ec63f6`) in `readingId`. Resolved by keeping compare-with-latest and adding the marker; `914e25db` already carried the same A-B-A logic, plus a `previous` pointer. Adds one planner sentence, so the prompt cache resets once. | Supersession, reading-id, Stage 2, Sources and readers tests: 104 pass; full gates (§4) | Merge via consolidation |
| `feat/assistant-five-blocks` @ `8d62453e` | A 5th stored block keeps Sources whole | 12 Round 3 commits | `0b733ebb` (migration and rollback), `9246bbcb` (app), `8d62453e` (report) | **blocked** on migration `20261231220000` (not applied). Prepared as `package/five-blocks-20261218` (`9fdf20cc`, `ea27c85a`, `aa56d577`) | Production DB migration first; the app code needs it | Compatible with the new Sources omission: 52 tests pass, tsc clean. Migration validated earlier on local Postgres 17 only. | Hold; integrate only after the migration is applied |
| `feat/evidence-integrity-round3` @ `7811290c` | Round 3 A–D | All 13, patch-equivalent (replayed in `19b28ed5`) | None | **fully integrated** | — | Task 1 gates | Keep as history |
| `review/analytical-completeness` @ `61dff108` | Independent review (GO) of narrative persistence and analytical completeness | — | The review doc | **ready**, in consolidation (`23807be8`) | Docs only | — | Merge via consolidation |
| `review/combined-integration` @ `03ef28df` | Combined review of P0 and billing, with benchmark artifacts | A later version of the review doc is in main | `docs/research/context-benchmark/*`, `docs/research/combined-review/order-summary.postgrest.test.ts` | **partially integrated** | Supporting artifacts only; the conclusions are already in main | — | Keep the branch; import the artifacts only if wanted |
| `zod-pilot` @ `0598da1e` | Zod observation-contract pilot ("not for main") | The Zod migration was completed differently on main (`10341cd6`) | 2 pilot commits | **superseded** / **experimental** | — | — | Keep; do not integrate |
| `origin/claude/order-change-requests-wip` @ `ebf1ebe0` (GazmirKulla, 7 Dec) | Agent proposes order changes for staff | — | 1 WIP commit, migration `20261208140000` | **incomplete** ("does not compile yet") | Customer Agent group 2 (Actions), not open; needs a migration | — | Leave with its author |

## 2. Branches fully integrated (patch-equivalent or ancestors of `main`)

- **70 local branches are ancestors of `main`.** Among them are `feat/title-off-critical-path` @ `bd99e4d8` and
  `feat/usage-attribution` @ `c4a74505`.
- **Ahead of `main` but patch-equivalent:**
  - `backup/assistant-streaming-m0-67a42aab`, `backup/assistant-streaming-m0-7f9396fd`;
  - `claude/p2-5-routes-pages-efd089`;
  - `docs/owner-answer-decisions-design`;
  - `fix/assistant-narrative-persistence`;
  - `integration/final`;
  - `research/assistant-response-contract`, `research/full-progressive-rendering`;
  - `origin/hostinger-mode`.
- `backup/main-before-round3-20261217` @ `f5b9d603` is a safety snapshot; keep it.

## 3. Work outside branches

| Where | What | Compared with main | Status | Disposition |
|---|---|---|---|---|
| `stash@{0}` (`a0b077c2`, 6 Dec, "Codex conversational intelligence before origin/main fast-forward") | 40 files of Customer Agent and benchmark work by Codex, based 513 commits behind main | 10 files identical to main, 30 diverged | **partially integrated** / **experimental** | Keep the stash. Customer Agent group, not current scope; any reuse needs its own review |
| `~/.codex/worktrees/semantic-first-replacement` (`codex/semantic-first-replacement` @ `06586ab3`, 25 Oct) | Uncommitted "semantic-first replacement" of customer-turn interpretation (13 modified, 10 new files) | 1,149 commits behind main | **experimental** | Keep; not integrable as is |
| `step1c-phase3-integration` worktree (uncommitted) | GenUI visual acceptance plan and report (11–12 Dec), 24 screenshots | Its summary is in main (`assistant-generative-ui-audit.md` §19.23); the documents were not | **ready** (docs) | Both `.md` files are in consolidation (`57f2ac9b`); the screenshots stay uncommitted, as the report asks |
| `assistant-rich-generative-ui` worktree (uncommitted) | 11 GenUI Phase 4a screenshots | — | Evidence only | Keep in place |
| `proactive-2a` worktree (uncommitted) | e2e execution plan, revision 2 (9 Dec) | main holds revision 1 | **ready** (docs) | Added as `e2e-execution-plan-rev2-2026-12-09.md` (`57f2ac9b`); main's file unchanged |
| `gallant-chatterjee-233fcb` worktree (untracked) | Dependency-cruiser config | Both files are in main | **fully integrated** | — |

## 4. Validation evidence

Earlier evidence:
- **Task 1** (round 3 and A-B-A): full gates on `3c7ed15c`.
- **Task 2 package:** full gates on `b7bc76b5`:
  - vitest 650 files / 5,282 tests;
  - tsc, eslint, `next build`: pass;
  - streaming runtime 3/3;
  - lab checks: streamed section 8 runs; composer 44 px at 375 px.
- **Five-block migration:** local Postgres 17 (`e2e/supabase/five-blocks-local.sh`).

Consolidation gates: see §6, filled after the run.

**Known failures on `main`, not regressions:**
- `aib:smoke`: 3 stale Customer Agent replays since `f4e20eba`;
- `deps:check`: `service-client-in-lib` on the mobile notification-preferences route;
- in worktrees, `transcription.ts → openai`, an artifact of the symlinked path.

**Telemetry preserved:**
- `docs/research/data/task2-planner-telemetry-2026-12-17.log` (on main);
- `docs/research/data/pre-corrective-planner-telemetry-2026-12-18.log` (in consolidation).

## 5. Prerequisites before deployment

- **Backup:** Gazmir confirmed on 18 Dec that he made a backup on Cloudflare. Its scope, recency and a restore test are
  **not verified** by this session.
- **Production telemetry:** container log lines are lost on redeploy. Save the Coolify log again right before the merge.
  L5 at Filiz has its planning line saved; L5's timing line and L6's lines were not visible in the viewer.
- **No migration is needed** for the consolidation branch. The five-block package needs `20261231220000` and stays out.

## 6. Consolidation gates (run once on `integration/consolidation-20261218` @ `57f2ac9b`, 18 Dec)

| Gate | Result |
|---|---|
| Full vitest suite | **Pass**: 651 files, 5,292 tests, 0 failures. This includes the planner replays, evidence integrity (Round 3, supersession, Sources omission), Generative UI, billing and attribution, and title suites. |
| TypeScript | **Pass** |
| Changed-file lint | **Pass** |
| `next build` | **Pass** |
| Streaming runtime | **Pass**: 3 of 3 |
| Browser: streamed-section lab check (375 and 1280 px) | **Pass**: 8 of 8 runs |
| `aib:smoke` | Fails: the same 3 stale `cust.*` replays as on main (existing failure) |
| `deps:check` | 2 findings, the same as on main and in worktrees (existing) |

New regressions: **none**.

The five-block package (`package/five-blocks-20261218` @ `aa56d577`) was checked separately:
- tsc clean;
- Sources-capped, Sources-omitted, five-block integration, blocks, readers and report tests: 52 pass.

## 7. Final integration (18 Dec, owner GO including the five-block package)

**Five-block migration `20261231220000`**
- Applied in production at **23:22:29 UTC on 17 Dec** (00:22 on 18 Dec, Tirana time). The earlier text said 18 Dec UTC, which was wrong. The owner explicitly accepted the risk, with the platform in testing.
- **Preflight:**
  - exactly one check, `assistant_messages_check1`, bounded blocks to 1–4;
  - 379 of 1,903 rows had blocks, at most 4.
  - Every check definition from before is kept in `docs/research/data/assistant-messages-constraints-before-20261231220000.json`.
- **After:** `assistant_messages_blocks_check` (1–5) is validated against all existing rows; `assistant_messages_check1`
  is gone. No other constraint changed.
- **Rollback:** `supabase/operations/rollback_assistant_message_five_blocks.sql`.
- **Migration tracking:** `supabase_migrations.schema_migrations` is not maintained in production (latest entry
  `20261123120000`); migrations are applied by hand, as before.
- **Backup:** Gazmir confirmed a Cloudflare backup on 18 Dec. The owner decided integration does not wait for
  independent verification; its scope, recency and restore readiness were not verified here.

**Five-block package in main:** `1bd945ee`, `71634db1`, `2f226cf3` (`range-diff`: identical to `package/five-blocks-20261218`
@ `aa56d577`, which is pushed and kept). Report and constraint record: `54c8b526`.

**Final gates on the combined branch @ `54c8b526`**

| Gate | Result |
|---|---|
| vitest | **Pass**: 652 files, 5,298 tests |
| tsc | **Pass** |
| Changed-file lint | **Pass** |
| `next build` | **Pass** |
| Streaming runtime | **Pass**: 3 of 3 |
| `aib:smoke` | 3 known `cust.*` replays (existing) |
| `deps:check` | 2 known (existing) |

New regressions: none. The browser fixtures were reused from the consolidation run (8 of 8, before the five-block
commits, which change no UI component).

**Deployment**
1. `main` was fast-forwarded to `57f2ac9b` first. The consolidation head `84c9e3b4` is `[skip ci]`, which Coolify skips,
   so this push was needed to trigger a deploy. Coolify webhook deploy of `57f2ac9b` (no five-block code) started at
   23:20 UTC.
2. Then `main` was fast-forwarded to this commit, whose message has no skip marker, so it deploys the five-block code
   after the migration.

The running commit and health checks are recorded in §8.

## 8. Final status (17 Dec 23:34 UTC, 18 Dec 00:34 Tirana time)

**Production:** commit **`aa9bbc4f`** (Coolify webhook deploy, Success, 4 min 00 s; served build id `ijfq0M09ZwjYbj-Xu-qlu`).
The `57f2ac9b` deploy before it was also Success (4 min 15 s). Both containers started cleanly (Next.js ready in about
145 ms, no errors in the log).

**Health checks (unauthenticated)**
- `/`, `/login`, `/privacy`: 200.
- `/dashboard`, `/dashboard/asistenti`, `/signup`: 307 to sign-in.
- Assistant APIs (`conversations`, `attention`, `briefing`): 401.
- POST-only routes: 405.

**Database**
- `assistant_messages_blocks_check` (1–5) is present and validated. It is the only block-count check.
- The only migration in `19b28ed5..aa9bbc4f` is `20261231220000`, applied before the deploy.
- No feature flags or switches changed: no switch files in the diff, and none were written in the database.

**Integrated packages:** Task 2 corrective (with the streamed section), supersession marker, five-block package, the
analytical review, recovered worktree docs, this register, the telemetry files.

**Remaining**
- **Migration-dependent work:** none.
- **Production validation:** the minimal authenticated live check, which the owner runs or authorizes. It covers the
  streamed section opening, the title reason codes, `citedUnique` / `sourcesOmitted` in `[assistant.planning]`, and a
  first real 5-block reply.
- **Backup:** Gazmir reports a Cloudflare backup. Its scope, recency and restore readiness are unverified: no access
  from this session.
- **Known failures:** `aib:smoke` (3 stale `cust.*` replays since `f4e20eba`) and `deps:check` (2 findings).
- **Deployment issues:** none. The `[skip ci]` head was handled by deploying `57f2ac9b`, then a commit without the
  marker.

## 9. Cycle closed (18 Dec 2026)

**Production acceptance** (`assistant-final-ui-acceptance-2026-12-18.md`):
- 2 live questions at Zana, $0.0343, no functional defects.
- Streaming, section opening and collapse, the composed answer, Sources omission (`citedUnique` / `sourcesOmitted`),
  titles, billing and persistence: PASS.

**Not exercised:**
- a natural five-block reply;
- a superseded reading;
- title failure codes;
- light theme and 375 px in the authenticated session.

**Open minor finding:** the follow-up prose may omit that the list is partial.

**Backup:** unverified.

The owner marked the Business Assistant implementation and consolidation cycle **completed**, with these limits. No new
implementation cycle is opened for them.
