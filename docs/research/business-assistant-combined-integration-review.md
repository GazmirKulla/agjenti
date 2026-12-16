# Business Assistant: independent cross-workstream review and integration readiness

Date 2026-12-16. Final version, written for the local merge into `main` (§0). No paid model calls, no production
access, no production migration, no deployment, no push. Neither original worktree was modified. §1–§12 are the review
as written before the merge, corrected where §0 says so. §0 is authoritative.

## 0. Final state (local merge, 2026-12-16)

- **Merged into local `main`** (not pushed), in order:
  - `fix/assistant-p0-correctness` at `60e3dd05`;
  - then `fix/assistant-phase0-billing-latency` at `b0f8b9bd`.

  The merge commits and the final commit are in the commit history. `main` was fast-forwarded to the tested
  integration branch `integration/final`, so the merged tree is exactly the tested one.
- **The only conflict:** `supabase/schema-requirements.json`. Both entries were kept, `20261230…` before `20261231…`.
  `service.ts` merged automatically, and it contains every line either branch added. The other 52 changed files equal
  their source branch byte for byte. The characterization and registry snapshots equal P0's.
- **Reconciled:**
  - P1-3 is **withdrawn**: `access.modules` is the package entitlement (§3).
  - P1-1 and P1-2 are **resolved** (`b0f8b9bd`).
  - P2-1 and P2-2 are **resolved** (`af5849f1`).
  - P2-6 is **withdrawn**, and P2-8 is **superseded** by the in-repo benchmark.
  - The context figures in §7 are the corrected benchmark's. The earlier 34–37% cut is withdrawn.
- **Final verification on the exact merged tree** (`35672182`; the docs commit after it adds this report and the
  harness only):

| Check | Result |
|---|---|
| `vitest run` (no API key) | 603 files; **4,768 passed**, 165 skipped, **0 failed** (characterization, registry snapshot, `schema-requirements.test.ts` included) |
| `tsc --noEmit` / ESLint on every changed TS file / `next build` | clean / clean / compiled |
| Context benchmark (`benchmark/assistant-context`, incl. access trace) | 2 files, **10/10** |
| Fresh replay of all migrations | 254 applied; both new functions present, the 2-argument fulfillment save gone, billing check validated |
| SQL tests (68) | 32 pass. **Identical to the `main` replay** (31) plus `assistant_reply_billing.sql`; the same 36 fail on `main` with the same errors |
| Billing: concurrency (with the historical `--migration` path), lifecycle (5 scenarios), SQL | PASS |
| `fulfillment_revision_concurrency.py --rollback` | 8/8 PASS |
| `schema-check` through postgres-meta | after both: applied/applied; both rolled back: **pending/pending** (no PARTIAL); re-applied: applied/applied |
| Real PostgREST 16.5 (`max_rows` 1000): order pagination | **7/7** |
| Real PostgREST: RPC compatibility | fulfillment 2-argument call 200, current revision 200, stale `P0001 fulfillment_revision_changed`, anon 401; billing probe `missing` (no usage), authenticated 403 |
| `deps:check` | 1 violation, the same as on `main`: `transcription.ts → openai` (pre-existing, `model-through-port`) |
| `module-pairs` | fails `lib/integrations ↔ lib/products`, as on `main` (pre-existing since `400cab0a`; folder level, no file cycle) |
| `aib:smoke` (replay, no key) | 93 pass, 1 gate failure: the same 3 customer-agent `replay_mismatch` cases as on `main` (stale replay fixtures since `f4e20eba`) |

**No integration regression.**

**Verdicts at the merge:**
- **Local merge:** done.
- **Production:** CONDITIONAL GO, on the prerequisites in §9 and the owner's approval of each step. Local merge
  completion is **not** production readiness: nothing is pushed, deployed or migrated.

Labels: **M** measured or reproduced here · **C** read in the code · **R** taken from a report and not re-verified.

## 1. Executive verdict

**The two branches integrate cleanly.** On the merged tree every deterministic check gives the same result as `main`,
plus the new tests, which pass. The four P0 fixes address their real causes. The fulfillment revision is the smallest
safe extension of the existing business-row lock.

No P0 defect was found. Three P1 items were raised (status at the merge in §0):
- two operational corrections to the **billing branch's own release procedure and migration** (P1-1, P1-2):
  **approved and resolved** in `b0f8b9bd` (§3, update of 2026-12-16);
- one challenge to the **context-architecture recommendation** (P1-3): **withdrawn** after re-verification. The
  Assistant's module list is the package entitlement (§3).

**Verdicts (§11):**
- **Merge:** CONDITIONAL GO.
- **Production:** CONDITIONAL GO, once the conditions in §11 are met and the owner approves each step.

## 2. Reviewed commits (actual heads, verified)

| | Ref | Head | Commits reviewed |
|---|---|---|---|
| Base | `main` | `def24a36` | |
| P0 correctness | `fix/assistant-p0-correctness` | `c4077fa4` | `ff61d36e`, `1ae55ed0`, `4da084d7` (docs), `c4077fa4` (docs) |
| Billing and timing | `fix/assistant-phase0-billing-latency` | `4bc5966b`, then **`b0f8b9bd`** | `f728e912`, `1f45a3e8`, `16c36302`, `4bc5966b` (docs); `b0f8b9bd` (P1-1/P1-2 corrections, merged into this branch as `bb149aa2`) |
| Integration (disposable) | `review/combined-integration` | merge commits on `main` | P0 merged first (`dbb4aa62`), then billing (`35273288`) |

The P0 worktree was clean at `c4077fa4` when read. **Addendum:** while this review ran, the P0 branch gained `d0958f8e`
(`benchmark/assistant-context/`: an in-repo, deterministic version of the context benchmark). It adds only benchmark files
(no `src`, `supabase` or main-suite changes) and merges cleanly onto the integrated tree, so §4–§8 are unaffected. It
measures with `JSON.stringify` (resolving P2-8). The P0 branch then gained `af5849f1` (P2-1/P2-2) and `60e3dd05`
(the entitlement-keyed benchmark with 63 scenarios and the access trace). The final heads are `60e3dd05` and
`b0f8b9bd` (§0). The note here that "P1-3 applies to it too" is withdrawn with P1-3.

## 3. Findings

### P0
None.

### P1-1: The billing seal window by `created_at` misses in-flight replies (billing branch, procedure only)

**Resolved in `b0f8b9bd`.** The activation check and seal now take `created_at < T1` with no lower bound. Verified
with the real migration, the real seal script and an in-flight transaction that began 2.05 s before `T0`: the old
window selected nothing, and the new one selected exactly that reply. The activation and rollback windows are now
separated (`progressive-streaming-phase0.md` §19.2, §21.1).

`progressive-streaming-phase0.md` §0 step 5 and §19.1 step 5 count, and seal, unmarked replies with
`created_at in [T0, T1)`.
- **The miss.** A reply whose write is blocked by the migration's lock commits after T0 with a NULL mark. But its
  `created_at` is the start time of its own transaction, so it can be earlier than T0.
- **Evidence (M).** On a scratch table, an insert issued while the same `add column … default 'legacy'; drop default`
  transaction held its lock committed with `billing=NULL` and a `created_at` 1.5 s **before** the migration's commit.
- **Consequence.** If that reply's counting call falls in the PostgREST reload gap, the fallback counts it and leaves it
  NULL. The window would not seal it, so a later resend counts it a second time.
- **Smallest correction (documentation only; needs approval):** use `billing is null and created_at < T1` with no lower
  bound. The migration stamps every row that exists when the column is added `legacy`, so any NULL row created before
  T1 is an in-flight or reload-gap reply. The existing seal script already accepts any window (`since = '-infinity'`).
- **What sealing does not do.** It does not reverse a duplicate already incurred. It also still classifies as `legacy`
  a non-billable or genuinely uncounted reply (§19.2 of the billing report).

### P1-2: The billing migration takes its exclusive lock with no lock timeout, and validates while holding it (billing branch)

**Resolved in `b0f8b9bd`.** The file is now two transactions it owns:
- step 1: `lock_timeout` 5 s, the column, the NOT VALID check, the function, the grants and the reload;
- step 2: `VALIDATE` in its own transaction.

Every statement can be re-run. Verified with 2,000,000 rows, through both the e2e harness and postgres-meta
(`/pg/query`):
- the two steps commit with separate transaction ids;
- behind a 10 s blocker the migration fails after 5 s with nothing applied (before: a 9.3 s queue);
- a held validation delays a write by 0.08 s (before: 2.48 s);
- the NOT VALID check guards new writes;
- a failed or cancelled validation recovers by re-running step 2 or the whole file.

Exact commands: `progressive-streaming-phase0.md` §21.

`20261231120000_assistant_reply_billing.sql` adds the column, adds the constraint `not valid`, then validates it.
Applied as one transaction, which the rollout requires:
- The `ACCESS EXCLUSIVE` lock from `add column` is held until commit.
- `validate constraint` therefore scans the whole `assistant_messages` table **under that lock**. Every Assistant read
  and write waits for the scan.
- There is no `lock_timeout`. A long-running transaction on the table would make the migration, and every request
  queued behind it, wait without limit.
- The P0 migration sets `lock_timeout='5s'`; this one does not.

**Smallest correction (needs approval):**
1. Add `set local lock_timeout = '5s';` at the top.
2. Move `validate constraint` into its own statement after the commit. `not valid` already checks every new write, so
   the function does not depend on the validation.

Before applying, read the row count of `assistant_messages` (read-only) to size the scan.

### P1-3: WITHDRAWN. The Assistant's module list is the package entitlement, not visible sections

The finding said Option F would filter on the panel's visible sections. That was **wrong**. It was challenged by the CLI
session and re-verified here at the final heads (M/C):
- **The code path.** Every Assistant entry point builds `access.modules` from `loadDashboardProfile(...).enabledModules`.
  The entry points are `business-assistant/route.ts:75` and the `operation/`, `interaction/` and `conversations/`
  routes.
- **The override.** `loadDashboardProfile` passes every profile through `applyModuleEntitlements`
  (`dashboard/profile/service.ts:166`), which **replaces** `enabledModules` with `loadAllowedModules` (the package's
  `allowed_business_modules`).
- **Where hidden sections live.** They are only in `hiddenModules`, which only `loadNavigationProfile` reads.
- **The original error.** I had seen `storeModules` write `enabledModules` and missed this override.
- **The committed access trace** (`benchmark/assistant-context/access-trace.eval.ts`, production functions with only
  the database client replaced) passes:
  - a hidden but entitled Orders section stays in `access.modules`, and the fulfillment reader stays available;
  - a module the package does not allow leaves `access.modules`, and its reader is `module_off`.

**What remains true, recorded by the CLI session as future tasks (research report §8a):**
- Owner operations are not gated server-side by entitlement; only workflows check `loadAllowedModules`.
- `readBusinessSettings` reports no hidden section (a reporting gap).

Neither is changed here.

### P2 (each either accepted with evidence, or with the smallest fix given)

| # | Finding | Evidence | Smallest fix / decision |
|---|---|---|---|
| P2-1 | ~~The P0 registry entry listed `{function: save_fulfillment_config}`; schema-check printed PARTIAL before applying.~~ **Resolved in `af5849f1`**: the entry probes only the table. Verified: pending → applied. | M | done |
| P2-2 | ~~The P0 migration header disagreed with its report on order.~~ **Resolved in `af5849f1`**: the header states application first and that either order is safe. | C | done |
| P2-3 | A stale fulfillment refusal after the claim stores the receipt as `uncertain`, and re-confirming the same ticket answers "in progress or uncertain". Nothing is written: the database refused before any write. There is no double write (claim), and fulfillment is not a proactive operation, so action-outcome measurement is unaffected. | C (`executeOperation`, `business-capabilities.ts` proactive flags) | Accept. Fixing it means classifying pre-write `stale` as `failed` in the shared executor, which is not authorized. |
| P2-4 | The order summary is not a snapshot. A status change on a row not yet read is counted in its new state while `complete` stays true. | M (real PostgREST test 7) | Accept. It is bounded by changes during ~100 ms of paging. The `assistant_analytics` route (one SQL statement) is snapshot-consistent: another reason to reuse it (§7). |
| P2-5 | The summary's `firstAt`/`lastAt` are compared as strings. That is correct while PostgREST returns one UTC offset (verified locally). A non-UTC database timezone with daylight saving could skew the span by an hour at the switch. The keyset filter itself compares in SQL and is unaffected. | M/C | Read `show timezone` in production (read-only) before release. |
| P2-6 | ~~With the Orders section hidden, the Assistant cannot change fulfillment.~~ **Withdrawn** with P1-3: a hidden but entitled section keeps the fulfillment reader (access trace). | M | none |
| P2-7 | `assistantDisplay` now selects 7 columns. If any one is missing, the whole read fails: composed surfaces turn off and the switches read `unverified` (fail-safe). | C | All 7 columns are in `schema-requirements.json`. Run `schema-check` before deploying. |
| P2-8 | ~~The original benchmark used Python's spaced JSON.~~ **Superseded**: the in-repo `benchmark/assistant-context` measures `JSON.stringify` output; the original copy is not kept. | M | done |
| P2-9 | **Manual save can still overwrite** a just-confirmed Assistant change (last writer wins). | M (concurrency test 4: PASS "known: it may overwrite") | **Accept for production.** It is the same pre-existing risk as two open editor tabs, under an owner-only user model. The reverse direction (Assistant over a newer manual save) is now refused. Next fix: the editor sends the revision it loaded. |

## 4. The four P0 fixes, reviewed

**P0.1: placed-order totals and pagination**
- **Cause (C):** the summary read one capped page (`max_rows` 1000) and counted every status.
- **Fix:**
  - "placed" is defined by `COUNTED_ORDER_STATUSES`, parity-tested against the SQL;
  - keyset pages on `(created_at desc, id desc)` up to 5,000 rows;
  - `complete` only when the rows read equal the exact count, with partial coverage stated in words;
  - drafts, failed and pending orders are reported in `apart`.
- **Real PostgREST verified (M), with the same harness counting every page:** see §8.
- **Tenant isolation:** every page carries `business_id`. The ids read equal exactly the business's ids, and a second
  business's 300 orders never appear.
- **Regression risk:** none found.

**P0.2: reader availability**
- **Cause (C):** the planner's catalog did not say which per-business switches were off.
- **Fix:** each reader carries `switch` / `limitedWithout`, and `readerCatalog` marks `switched_off`, `unverified`
  (switches unreadable) or `limited`. The switches come from the same `businesses` row the turn already reads, so there
  is no extra query. Readers still enforce their own switch (`reader-availability.test.ts`).
- **Guarantee scope:** this is advisory. Disabled readers stay callable and still consume a search (C, `service.ts`
  `runSearch` pushes the search before reading). Accepted; see §7.

**P0.3: removed interest**
- **Cause:** descriptions still mentioned lead/interest data dropped on 2026-12-12.
- **Fix:** removed from the analytics catalog header and the attention summary.
- **Tests:** a test pins the removal. The SQL test `assistant_interest_analytics.sql` fails identically on `main`
  (stale: `lead_status` dropped).

**P0.4: safe fulfillment changes**
- **Cause:** the check-then-write race (prepare compared a snapshot, then saved without a lock), plus shallow
  whole-list replacement.
- **Fix:**
  - a stored revision compared inside `save_fulfillment_config`'s own business-row lock;
  - explicit add / update / remove with nested patches;
  - a reader whose index fact (revision and every id) comes first.
- **Evidence:** §5.

## 5. Fulfillment revision migration: adversarial review

- **Necessary?** Yes. No stored version existed, and a content hash cannot be compared inside the write's lock without
  recomputing it in SQL.
- **Smallest safe extension?** Yes. It reuses the existing `businesses … for update` that both writers already take.
  The function bodies are **identical to the latest originals** (`20261219120000`, `20261204120000`) apart from the
  revision read, the comparison, the advance and the returned `revision` (M: diff).
- **Every writer (C):** the table writers in all migrations are `save_fulfillment_config` and `save_website_fulfillment`.
  - **Settings page:** `fulfillment-actions.ts:21` calls `storeFulfillment` with no revision.
  - **Assistant:** `settings/operations.ts:161` passes the revision.
  - **Website sync:** `linked-sync.ts:33` calls `save_website_fulfillment`, which advances the revision on both paths.
  - **No other writers:** no background or admin writer, no direct table write in `src`, and nothing writes to
    `fulfillment_revisions` outside the two functions.
  - **Products:** `products.fulfillment_method_ids` is never changed by a fulfillment save, for either writer. The
    preview lists products left without a method.
- **Atomicity (M, PostgreSQL 17 plus PostgREST 16.5):** all 8 checks of `fulfillment_revision_concurrency.py
  --rollback` pass on the integrated replay:
  - a stale save is refused;
  - an Assistant save waits for a concurrent manual save and is then refused;
  - of 8 concurrent saves exactly 1 is written;
  - manual saves still save (and may overwrite);
  - old 2-argument calls work;
  - website syncs advance the revision;
  - tenant isolation and grants hold;
  - after rollback and re-apply, no revision repeats.
- **Through PostgREST (M):**
  - a 2-argument call (the previous application) returns 200 and advances the revision;
  - a call with the current revision returns 200;
  - a call with a stale revision is refused with `400 P0001 fulfillment_revision_changed`;
  - `anon` gets `401 42501`.
- **Semantics (C, plus 18 unit tests passing in the combined suite):**
  - ids come from the model and are checked fresh on add and existing on update;
  - unknown keys are refused, and a whole-list replacement is refused;
  - nested zones, `customerFields`, `paymentIds` and per-currency fees are patched by their parts;
  - removing a payment also removes it from every method;
  - origin stays out of the revision and is re-validated at save (`config.ts:88` `originError`);
  - `storeFulfillment` keeps the owner-only check;
  - repeated confirmation of the same ticket returns the stored receipt (claim).
- **Evidence limits:** the configuration is bounded by the SQL to 10 methods × 30 zones, and the index fact survives a
  nearly spent evidence budget (unit test with the real `runReader`).
- **Reload gap:** during PostgREST's reload a 3-argument call can get `PGRST202`. The Assistant then fails closed. The
  2-argument call resolves in PostgreSQL by name, so the previous application is unaffected.
- **Manual-save overwrite:** reproduced (test 4) and accepted (P2-9).
- **Stale refusal recorded as `uncertain`:** P2-3.

## 6. Verified correctness guarantees (combined tree)

- **Orders (M):**
  - the placed-order totals equal SQL exactly, per currency, with orders lacking a total counted apart, across page
    boundaries, timestamp ties and 3 currencies;
  - exactly 5,000 rows is complete; 5,001 is marked partial in words;
  - drafts, failed and pending orders are searchable on request;
  - no row leaks from another business.
- **Fulfillment (M):** a confirmed Assistant change never overwrites a save it did not see.
- **Billing (M, earlier passes; re-run on the merged replay):**
  - a reply is counted at most once per request;
  - recovery of a completed reply works with no allowance left;
  - the fallback counts as before;
  - the RPC answers `missing` for unknown ids and writes no usage;
  - `authenticated` gets `403`.
- **Timing (C plus tests):** the `timed` wrappers and the `planning.usage` sums including `reasoning` survive the merge
  at `service.ts:491,541,959,964,987`. P0's `readerCatalog(access, planning.switches)` sits beside them.

## 7. Intelligence reuse assessment (research report `c4077fa4`)

- **Mechanisms that exist and are used as described (C):**
  - the Capability Registry (`registry/business-capabilities.ts`);
  - the operation catalog (43 operations, M);
  - reader contracts and availability (`readerCatalog`);
  - the Model Port (supports `prompt_cache_key`; the planner bypasses it);
  - request relation;
  - `assistant_analytics`;
  - timing.

  No new mechanism is needed for any recommendation.
- **Context size (M; corrected benchmark `benchmark/assistant-context` at `60e3dd05`, 63 scenarios, re-run on the
  merged tree, 10/10).** The earlier −34% to −37% (26 hand-labelled scenarios, module filter on a wrong key, Python
  JSON) is **withdrawn**.
  - **Today's profile, switches off (26):**
    - median first-call characters: A 83,381; C 79,919 (−4.2%); **F 80,384 (−3.6%)**;
    - available contracts are full in every candidate (17/17);
    - only F explains every unavailable need (11/11; C 0/11).
  - **Every switch on (26):** nothing to cut (A/C 88,871; F 88,873).
  - **Cacheable prefix:** **B** raises it from 38,082 (cross-tenant, A) to 81,825 characters, and the per-class prefix
    from 46,310 to 82,471 (switches off) or 87,961 (on).
  - **Caveats.** Characters, not tokens (tokens are chars ÷ 4, estimated). "Coverage" is contract presence, not
    reasoning quality. Prefix length is the *potential* cache. Everything is the first planner call only.
  - **Measured so far:** the only measured cache rate is the earlier paid run's 39–41%.
- **Option F:** correct in shape and keyed correctly on entitlements (P1-3 withdrawn). Its value is explaining
  unavailable capabilities and making them non-callable, not size (−3.6%). The safety and confirmation text is intact
  in every candidate (benchmark check).
- **Static prefix:**
  - The proposed order keeps the instruction hierarchy: instructions first, catalogs as data in the input.
  - It moves `now` and tenant data after the static catalogs.
  - The prefix holds no tenant data, so a cache hit cannot cross tenants.
  - `Enabled modules` must move out of the instructions for a cross-tenant prefix.
  - Measure with `turn-timing` before claiming savings.
- **Disabled-reader search budget:** confirmed (C). The search key is recorded before the reader runs, so a
  `module_off` refusal costs a search and an attempt.
- **`booking_create` / `booking_update`:** confirmed. Both are in the model's action enum
  (`registry/business-capabilities.ts:91`), with 0 mentions in `prompts/asistenti`. A product decision is needed.
- **Complete totals:** reuse `assistant_analytics` in 366-day windows rather than extending client-side paging. It is
  one snapshot-consistent SQL statement with the official coverage rules, and Home already uses it. Not implemented
  here.

## 8. Combined test results (disposable integration tree; `main` baseline replayed the same way)

| Check | Integrated | `main` | Verdict |
|---|---|---|---|
| `vitest run` (no API key) | 603 files; **4,768 passed**, 165 skipped, **0 failed** | | green; includes characterization, registry snapshot, `schema-requirements.test.ts` |
| `tsc --noEmit` | clean | | |
| ESLint on the 31 changed TS files | clean | | |
| `next build` (local placeholder env) | compiled | | |
| Fresh replay of all migrations | 254 applied (P0 `20261230…`, then billing `20261231…`) | 252 | |
| SQL tests (68 on the merged tree, 67 on `main`, same order) | 32 pass | 31 pass | **identical**, plus `assistant_reply_billing.sql` PASS. The same 36 tests fail on `main` too (local-only guards, stale fixtures). The definer-path offenders are the same 8 pre-existing functions; none is new. |
| `assistant_identity.sql`, `business_billing.sql` | PASS | | |
| `assistant_reply_billing_concurrency.py`, `_lifecycle.py` | PASS (all scenarios) | | |
| `fulfillment_revision_concurrency.py --rollback` | 8/8 PASS | | |
| Real PostgREST (16.5, `max_rows` 1000), order summary: 7 tests | 7/7 PASS | | ties; 1000/1000/503 paging; strict order; no missing or duplicate ids; 5,000 complete; 5,001 partial; drafts/failed/pending; concurrent newer insert ignored; older insert → incomplete; status change → P2-4 |
| PostgREST RPCs (fulfillment 2/3 args, stale, anon; billing probe) | as expected | | |
| `deps:check` | 1 violation, identical to `main` | same | worktree `node_modules` symlink artifact (`transcription.ts → openai`) |
| `module-pairs` | fails `integrations ↔ products`, identical | same | pre-existing |
| `aib:smoke` (replay, no key) | 93 pass, 1 gate fail | identical | same 3 `cust.*` replay mismatches |

**Integration regressions: none.**

## 9. Combined migration and rollout plan (owner-run; nothing executed)

**Merge:**
1. Merge P0 into `main` first, then billing.
2. Resolve `schema-requirements.json` by keeping both entries, `20261230…` before `20261231…`. That was the only
   conflict; `service.ts` merges automatically.
3. Re-run §8.

**Read-only pre-checks** (`/pg/query`, before anything changes):
- `select count(*) from assistant_messages` (sizes P1-2);
- `show timezone` (P2-5);
- `schema-check` (P2-7 columns present; both new migrations `pending` before applying, `applied` after; the exit code is 0 either way, so read the lines);
- PostgREST `max_rows`.

**Deploy:** deploy the merged application to **every** instance, and wait until no previous-version instance serves.
While the migrations are pending:
- fulfillment Assistant changes are refused (the reader is unavailable); manual saves work;
- billing uses the fallback (as before).

**Migrations** (each as its own request, at a quiet time):
1. `20261230120000_fulfillment_revision.sql`: its own `begin … commit`, `lock_timeout 5s`, reload notify.
2. `20261231120000_assistant_reply_billing.sql` (`b0f8b9bd`), sent **whole and unwrapped** as one `/pg/query` request:
   it owns its two transactions. Record `T0`. Then check `step1`/`step2` read-only; if only validation failed, re-run
   step 2 (`progressive-streaming-phase0.md` §21.3). Never use a runner that wraps the file in one transaction.

**Read-only verification:**
- `schema-check | grep` shows both `applied` (the exit code alone is not enough).
- `to_regprocedure('public.save_fulfillment_config(uuid,jsonb,bigint)')` and
  `public.consume_assistant_reply(uuid,uuid,uuid)` are non-null; the 2-argument `save_fulfillment_config` is null;
  grants are correct.
- PostgREST OpenAPI lists `/rpc/consume_assistant_reply`, and `save_fulfillment_config` with `p_expected_revision`.
  Record `T1`.
- The billing probe with random UUIDs returns `missing`.
- **No write probe for fulfillment:** every save writes.

**Billing exposure:**
- **Remaining exposure:** the reload gap (57–76 ms locally; production unmeasured) and in-flight requests.
- **Read-only count:** after `T1` + 5 minutes, count `billing is null and created_at < T1` (P1-1).
- **Seal:** only with owner approval. It does not undo duplicates already incurred.

**Compatibility:**
- **Previous application on the new database:** fulfillment through the 2-argument call; billing through the old
  function.
- **New application on the old database:** fails closed (fulfillment) or falls back (billing).

**Rollback:**
- **Application first, and normally only the application.**
  - Billing: never drop the column. Rolling forward after an application rollback follows §19.3 (seal; stop-then-start
    to avoid the race).
  - Fulfillment: `rollback_fulfillment_revision.sql` only if the migration itself is faulty, and only after rolling
    back the application.

**Owner approvals, each separately:**
1. the merge;
2. the production read-only pre-checks;
3. the deploy;
4. each migration;
5. any seal;
6. any rollback.

## 10. Recommended next implementation sequence

1. ~~P1-1 and P1-2~~ (done, `b0f8b9bd`). P2-1/P2-2 and P1-3 are with the CLI session.
2. Merge, then release per §9.
3. The fulfillment editor sends its loaded revision (closes P2-9).
4. The order search summary reuses `assistant_analytics` (removes the 5,000 cap; snapshot-consistent).
5. Gate readers and offered contracts by **entitlement**, not visible sections (P1-3), and stop charging a search for a
   known-off reader.
6. A paid A/B/F evaluation (research §11.4, ~$1.50), only after 5. Then the static-first layout, measured with
   `turn-timing`.
7. Separately recorded tasks:
   - billing reconciliation (billing intent at begin);
   - zero-model-call recovery;
   - a timed phase for confirmation execution.

## 11. Verdicts

**Merge: GO, done locally** (§0). All conditions were met: P1-2 was resolved (`b0f8b9bd`), P2-1/P2-2 were resolved
(`af5849f1`), and the owner approved on 2026-12-16. *(Earlier: CONDITIONAL GO.)*

**Production: CONDITIONAL GO.** Conditions:
1. ~~P1-1 and P1-2 resolved~~ (done, `b0f8b9bd`; release commands in `progressive-streaming-phase0.md` §21.3).
2. The read-only pre-checks in §9 (row count, timezone, `schema-check`, `max_rows`).
3. The application deployed before both migrations.
4. P2-9 (manual-save overwrite) and P2-3 (uncertain receipt) explicitly accepted.
5. The owner approves each step: push, deploy, each migration, any seal, any rollback.

## 12. Evidence kept

- `benchmark/assistant-context/`: the deterministic context benchmark and the access trace (from the P0 branch). Run:
  `npx vitest run --config benchmark/assistant-context/vitest.config.ts`.
- `docs/research/combined-review/order-summary.postgrest.test.ts.txt`: the real-PostgREST order-summary harness. It is
  kept as text so it is outside type-check, lint and the suite. To run it:
  1. copy it to `src/<dir>/order-summary.postgrest.test.ts`;
  2. start a disposable Postgres (container `fin-db`) and PostgREST 16.5 (`PGRST_DB_MAX_ROWS=1000`) behind a
     `/rest/v1` path proxy;
  3. replay the migrations and seed businesses A–D as described in §8;
  4. run with `REVIEW_PROXY_PORT=<proxy port>`.
- The earlier `docs/research/context-benchmark/` copy from the review branch is **not** carried into `main`: it is
  superseded and its numbers are withdrawn.
