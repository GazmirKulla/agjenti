# Business Assistant — P0 completion (fulfillment safety, financial correctness)

Branch `fix/assistant-p0-correctness`, commits `ff61d36e` (P0.1–P0.4) and `1ae55ed0` (this completion), on main `def24a36`.
Local work only: no production access, no production migration, no deployment, no merge, no paid model calls.
This report covers only correctness. The architecture research is in
`business-assistant-intelligence-reuse-and-context-architecture.md`.

## 1. Verdict

**CONDITIONAL GO for review; HOLD for production** until the conditions in §8 are met: the migration is applied through
the normal expand → deploy → apply → check process, and the keyset filter is checked once against a real PostgREST.

| HOLD finding (review of `ff61d36e`) | Status at `1ae55ed0` | Evidence |
|---|---|---|
| Check-then-write race at fulfillment execute | **Closed** in the database: the revision is compared inside `save_fulfillment_config`'s own row lock | PostgreSQL 17 concurrency test, 8/8 PASS (§3) |
| Test 21 did not exercise payment stripping | **Closed**: a retained method accepts the removed payment | `fulfillment-operation.test.ts` "removes a payment from the configuration and from a kept method…" |
| Shallow nested merge | **Closed**: zones, customer fields, payment ids and other-currency fees change by their parts | 4 nested tests |
| Unknown id in update treated as add | **Closed**: `add` / `update` / `remove` are separate; an unknown update id is refused | 2 tests |
| `origin` inside the revision hash | **Closed**: the revision is a stored number advanced by every save; `origin` is not part of the write | §2.3 |
| Oversized config could drop the revision | **Closed**: a small index fact (revision and every id) comes first, details after | real `runReader` budget test |
| Truncated reader values could be copied back | **Closed**: stored values are never shortened; copying back is a no-op | test "copying back what the reader gave changes nothing" |
| Order summary capped by PostgREST `max_rows` (1000) | **Closed up to 5,000 rows** (keyset pages); above that the summary says in words that it is partial | §5, 2 tests |
| TS/SQL drift in the placed-order definition | **Guarded**: parity test fails on any one-sided change (mutation-checked) | §5.3 |

## 2. Fulfillment: what changed

### 2.1 Database (migration `20261230120000_fulfillment_revision.sql`, additive)

- New table `fulfillment_revisions(business_id pk → businesses on delete cascade, revision bigint > 0, changed_at)`.
  RLS is on and there are no policies. `anon` and `authenticated` have no grants; `service_role` has select only.
- `save_fulfillment_config(p_business, p_config, p_expected_revision bigint default null)` replaces the 2-argument
  function. It keeps the body; the only differences (checked by diff against the extracted original) are:
  1. **After** the existing `select … for update` of the business row, it reads the stored revision (0 when none).
  2. When `p_expected_revision` is given and differs, it raises `fulfillment_revision_changed`, before any write.
  3. After the write it advances the revision to `greatest(previous + 1, epoch milliseconds)` and returns it.
- `save_website_fulfillment` advances the revision on both of its paths (sync and removal) under the same row lock.
- The grants stay as before: execute for `service_role` only.

The comparison and the write happen in one transaction, under the same business row lock as every other writer
(`save_fulfillment_config`, `save_website_fulfillment`). A grep of the migrations and of `src/` found no other writer of
the fulfillment tables.

### 2.2 Application

| File | Change |
|---|---|
| `src/lib/fulfillment/config.ts` | Removes the content hash. Adds `readFulfillmentRevision` (throws `fulfillment_revision_unavailable` on a read error). `saveFulfillmentConfig` passes `p_expected_revision` only when it is given. |
| `src/lib/settings/store.ts` | `storeFulfillment(…, expectedRevision?)`; adds an Albanian message for `fulfillment_revision_changed`. |
| `src/lib/settings/fulfillment-change.ts` (new) | Applies one `add` / `update` / `remove` change to the stored configuration; writes the preview lines. |
| `src/lib/settings/operations.ts` | Prepare: the revision must match; computes the next state and validates it with the existing `fulfillmentConfigError`; previews the changes, including methods left without payment and products left with no method. Execute: re-reads, refuses if the configuration changed (fast path), then saves with the prepared revision. |
| `src/lib/business-assistant/fulfillment-reader.ts` | Index fact first (`revision`, `managedBy`, every method and payment id and label), then one fact per method with full values, then the payments. When the revision is unreadable the reader is `unavailable` and returns no facts. |
| `src/lib/registry/business-capabilities.ts`, `reader-contracts.ts` | The fields of `fulfillment.manage` are now `base_revision, add, update, remove`; the descriptions explain them. |
| `src/lib/agent-report/capabilities.ts` | The Assistant's fulfillment line now says what is proven and what is not (manual saves still overwrite). |
| `supabase/schema-requirements.json` | New entry: it probes the table `fulfillment_revisions` only (§10, P2-1), and says what the app does without the migration. |

Existing mechanisms are reused, not duplicated. The pieces reused:
- the operation registry and `parseOperation` field check;
- the prepare/confirm ticket and `claim_business_operation`;
- `fulfillmentConfigError` (the manual editor's validator);
- `storeFulfillment` (the manual save path);
- the reader budget (`fit`);
- the settings preview lines.

### 2.3 Change semantics (decisions)

- **add** creates only with new ids (fresh UUIDs). An id that exists, or is repeated, is refused.
- **update** changes only existing ids and only the fields it names. An unknown id is refused ("a new method or
  payment goes in add"). Unknown keys are refused (e.g. `externalId`).
- **Nested patches.** A whole new list where a patch is expected is refused, so the model cannot replace a list it
  half-read.
  - `zones`: `{ add, update, remove }` by zone id.
  - `customerFields`: `{ set, remove }` by key.
  - `paymentIds`: `{ add, remove }`.
  - `otherFees`: by currency; `null` removes that currency.
- **remove** names ids that exist. The same id in update and remove is refused. Removing a payment also takes it off
  every retained method, as the manual editor does (`fulfillment-editor.tsx:92`).
- **An empty `paymentIds` is valid.** `order_fulfillment` then asks for no payment, the same meaning the manual editor
  produces. The preview says so explicitly ("Pa pagesë: <method>") when an active method loses its last payment while
  other active payments exist.
- **Products whose methods are removed.** `products.fulfillment_method_ids` has no foreign key, so the preview lists the
  products that would be left with no method (up to 500 read). The save itself does not change products, same as a
  manual save.
- **`origin` stays out of the revision.** It lives in `businesses.public_profile.location`, the fulfillment save never
  writes it, and `originError` re-validates it at save time. Putting it in the revision would make the Assistant's change
  fail whenever the business moved its pin, without protecting anything the change writes.
- **Revision type.** A monotonic stored number rather than a content hash. It cannot repeat after rollback and
  re-apply: the test proves the next save exceeds the old value. Saving the same content twice still advances it, so
  an earlier read is refused even when the content looks identical. That is conservative, and correct for "what you
  read is what you change".

### 2.4 Compatibility and deploy order

| Situation | Behaviour | Proven by |
|---|---|---|
| Old app, new DB | The 2-arg call (named or positional) resolves to the new function with `p_expected_revision` null: saves as before and advances the revision | concurrency test 5 |
| New app, old DB | `readFulfillmentRevision` fails → the reader says `unavailable`, `fulfillment.manage` is refused before any preview; manual saves omit the parameter and work | unit tests; `schema-requirements.json` "without" text |
| Manual save (settings page) after an Assistant read | The manual save carries no revision and still wins (last writer wins); the Assistant's later confirmation is then refused | concurrency tests 2 and 4 |
| Concurrent Assistant confirmations | Exactly one writes; the others are refused | concurrency test 3 (8 parallel) |
| Website-managed configuration | An owner save is still refused (`fulfillment_from_website`); website syncs advance the revision, so a stale Assistant read is refused | concurrency test 6 |
| Ticket replay | Unchanged: a completed claim returns the stored receipt; a running one gives "uncertain" | existing `claim_business_operation` tests |
| Tenant isolation, grants | Revisions are per business; anon/authenticated get `permission denied` on execute and select | concurrency test 7 |
| Rollback | `supabase/operations/rollback_fulfillment_revision.sql` restores the 2-arg functions and drops the table; re-applying is safe | concurrency test 8 |

Deploy order (the repo's standard, and the verified combined order): **deploy the application first** (it degrades
to "unavailable" without the table), then apply the migration, then run `schema-check` and expect `applied`. Either
order is safe: the old two-argument call keeps working against the new function. The migration header states the same
(§10, P2-2). The rollback needs no application change: the current release then fails closed the same way.

## 3. Concurrency evidence (real PostgreSQL, not mocks)

Harness: an isolated Homebrew PostgreSQL 17 cluster in the session scratchpad (socket only, no TCP). The roles and
`auth` / `storage` / `realtime` stubs Supabase provides came from a bootstrap file. The 253 repository migrations were
replayed through the repository's own `e2e/local.mjs` (`migrationSql`), about 3.6 s. The shared e2e Docker databases
were not used or touched.

**Before the migration** (`repro_lost_update.sh` on the 252-migration database): the snapshot check passed, the
owner's concurrent save committed, then the Assistant's write replaced it: *owner change lost*.

**After** — `supabase/tests/fulfillment_revision_concurrency.py --rollback`, run again on the committed tree:

```
PASS: a save from an older revision is refused and changes nothing
PASS: an Assistant save waits 1.1s for a concurrent manual save and is refused after it commits
PASS: of 8 concurrent Assistant saves from one revision exactly one is written, 7 are refused
PASS: a manual save without a revision still saves and advances the revision (known: it may overwrite)
PASS: the old two-argument call (named and positional) still saves and advances the revision
PASS: website syncs advance the revision; a website-managed configuration still refuses the owner save
PASS: revisions are per business; anon and authenticated cannot save or read revisions
PASS: rollback restores the previous functions; the migration applies again and no revision repeats
```

The test follows the repository's psql-subprocess pattern. It refuses any database whose name does not end in `_test`,
and any container other than `supabase_db_agjenti-e2e-local*`.

## 4. Unit and integration evidence

- `src/lib/settings/fulfillment-operation.test.ts`: 18 tests.
  - Reader: index first; full values; website-managed; revision unavailable; real `runReader` with the turn budget
    nearly spent keeps the revision and all 10 method ids and reports `complete:false, evidence_budget`.
  - Revision: missing, stale or unreadable revision refused; the prepared revision is passed to the store; the
    database's refusal is surfaced; a changed configuration is refused before writing.
  - Semantics: add, update, remove, replace; unknown ids, keys and payments refused; nested patches; "Pa pagesë";
    limited products; copy-back no-op.
- `src/lib/actions/operations/search-summary.test.ts`: 2 new tests. The fake API caps every read and honours the
  keyset, as PostgREST does.
- `src/lib/business-assistant/analytics/order-status-parity.test.ts`: 3 tests. Mutation-checked: adding
  `pending_reconciliation` to `COUNTED_ORDER_STATUSES` fails 2 of them.
- **Full suite:** 600 files; 4,747 passed, 165 skipped, 0 failed (after the snapshot update below).
- **Snapshots:** 27 characterization hashes and the registry snapshot changed. The planner inputs were diffed field by
  field against the previous dump before updating. Exactly 4 paths changed:
  - `ownerOperations/fulfillment.manage/description`;
  - its `fields[1]` and `fields[2]`;
  - `readers/fulfillment/about`.
- `tsc --noEmit` clean; ESLint clean on all changed files; `next build` passes.
- `deps:check`: only the pre-existing `business-intelligence/transcription.ts → openai` violation, identical on main.
- **`aib:smoke` (replay, no API key):** 93 pass, 1 gate failure. The failure is the same 3 customer-agent
  `replay_mismatch` cases that fail on main (`cust.approval.negation-does-not-confirm`,
  `cust.order.collects-then-confirms`, `cust.staff-handover.partial-details`): pre-existing, not touched by this work.
  The smoke run's generated `benchmark/reports/` folder was removed.

## 5. Financial correctness (§3 of the request)

### 5.1 One definition of "orders placed", traced

| Consumer | How it counts | Row limit risk |
|---|---|---|
| Assistant analytics reader (`orders.*`) | `assistant_analytics` SQL, `status in ('confirmed','submitted')`; pending reconciliation and not-placed apart | none (SQL aggregate) |
| Raportet (`business_report`) | `placedOrders` with the same literal list | none |
| Home orders card | `assistant_analytics` `orders.value`; fallback: exact head count with `COUNTED_ORDER_STATUSES` | none |
| Briefing | exact head count with `COUNTED_ORDER_STATUSES` | none |
| Customer and product detail, calculation reader | via `runAnalytics` (the same SQL) | none |
| Order search summary (model only, no UI) | rows read in TS with `COUNTED_ORDER_STATUSES` | **was** `max_rows`; now keyset pages up to 5,000 |
| Stock deduction (`sync_order_stock`) | same literal list | none |
| Attention detector "stalled orders" (`attention-detectors.ts:146`) | literal `["confirmed","submitted"]` in TS | none (a different question: placed and not updated in 48 h). A duplicated literal, noted in the research report; not changed |

Currency: every consumer keeps currencies apart. The search summary groups by currency, and orders without a currency
go under `unknown`. The SQL returns totals per currency. Dates: the analytics RPC requires the business's timezone and
at most 366 days. The search summary spans whatever the search matched (`firstAt`/`lastAt` of the counted orders).

### 5.2 Completeness beyond PostgREST limits — options evaluated

1. **Keyset paging (implemented, no migration).** Pages of 1,000 by `(created_at desc, id desc)` until the limit, a short
   page, or 5,000 rows. Inserts during the read cannot shift pages. `complete` is true only when the rows counted equal
   the exact head count. Otherwise the summary carries `partial: "Counted only the newest N matching orders, not all of
   them: these totals are not the business's totals."`, in words and not only as a flag. Also correct when the server's
   cap is lower than 1,000 (tested with 500).
   - **Residual risk:** the `or()` keyset filter quotes timestamps for PostgREST's reserved characters. It is verified
     against a faithful fake, not a live PostgREST (no PostgREST in the isolated harness; the shared e2e stack was off
     limits). One local e2e run must confirm it before production.
2. **Reuse `assistant_analytics` in 366-day windows (recommended next, no migration).** The search's filters (status;
   customer; the text query, which for orders only matches the status) map onto the RPC's filters. Home already calls
   this RPC directly without the analytics switch, so internal computation reuse has precedent. The switch decides
   whether the Assistant *offers the analytics reader*, not whether SQL may compute a total. Lifetime totals would cost
   one RPC per year of history, with the SQL definition, currency split and coverage of the official metrics. Not done
   here because it changes the search's contract (period windows, timezone) and deserves its own review.
3. **Exact head counts per status (cheap, partial).** Exact counts, but no amounts.
4. **A new aggregate RPC: not proposed for now.** Option 2 covers the need without one. If review rejects option 2, the
   design to approve would be `order_search_summary(p_business, p_status, p_customer, p_query)`:
   - security definer, `service_role` only;
   - returns `{byStatus, byCurrency{count, amount, withoutAmount}, firstAt, lastAt}` over every match;
   - the status lists come from the same parity-tested literals;
   - additive, with no change to existing functions.

**Guarantee now in place:** a partial aggregate is never presented as a business total. The model sees
`complete:false` and the `partial` sentence; the analytics path has its own `coverage`.

### 5.3 TS ↔ SQL parity

`order-status-parity.test.ts` reads the **latest** definition of each function across the migration history and checks:
- `orders_status_check` equals `ORDER_STATUSES`;
- every order-status list in `assistant_analytics`, `business_report` and `sync_order_stock` is exactly one of placed,
  filter or not-placed, and the placed list is present.

## 6. Reused vs new

- **Reused:**
  - the operation registry, `parseOperation`, the prepare/confirm ticket and claim;
  - `fulfillmentConfigError`, `storeFulfillment`, the business row lock in the SQL;
  - the reader budget, `schema-requirements.json`, the e2e migration replay;
  - the existing psql test pattern, `COUNTED_ORDER_STATUSES`.
- **New, and why:**
  - **the revision table**: no stored version of the fulfillment configuration existed, and a content hash cannot be
    checked inside the save's lock without recomputing it in SQL;
  - **`fulfillment-change.ts`**: the old helper only did shallow whole-object replacement;
  - **the parity test**: nothing compared the TS and SQL definitions.

## 7. Known limitations (not fixed, by decision or scope)

1. **A manual save still overwrites** a concurrent Assistant change (last writer wins). The settings page does not send a
   revision. Accepted for production by the combined review (P2-9); future task T1 (§11).
2. **A stale refusal after the claim marks the receipt "uncertain"** (the shared policy: any error after
   `claim_business_operation`). Nothing is written and there is no double write. Accepted by the combined review
   (P2-3); future task T2 (§11).
3. **The limited-products preview reads at most 500 products**, enough for the preview's purpose. It does not block the
   save, matching the manual editor.
4. **The search summary is complete only up to 5,000 matching orders**; above that it says it is partial. It is also not
   a snapshot: a row whose status changes during the ~100 ms of paging is counted in its new state (combined review
   P2-4). Future task T3 (§11).
5. **Keyset filter syntax:** exercised against a real PostgREST by the combined integration review (its P2-4 evidence,
   test 7). That review is the source of that evidence; this branch's own tests use a faithful fake.

## 8. Conditions before production

1. Review of `1ae55ed0`, with the migration reviewed against the extracted original bodies.
2. One local e2e run, including a search over more than 1,000 orders (PostgREST keyset syntax) and one Assistant
   fulfillment change end to end.
3. Apply in order: deploy the application everywhere → apply `20261230120000` → `schema-check` shows it `applied`.
   Before applying, and after a rollback, it shows `pending` (§10). Rollback script ready.
4. Schedule T1–T3 (§11); none blocks the release.

## 9. Overlap with the parallel sessions

- **Billing branch** (`fix/assistant-phase0-billing-latency` @ `f728e912`): shares `src/lib/business-assistant/service.ts`.
  `git merge-tree` of `1ae55ed0` with `f728e912`: **no conflicts**.
- **Streaming branch** (`feat/assistant-streaming-m0` @ `67a42aab`): no shared files; merge-tree **no conflicts**.
- Neither worktree was modified.

## 10. Release corrections after the combined integration review

- **P2-1 (registry entry).** `schema-check` matches a function by name only (`scripts/db/schema-check.mjs:36`). The
  previous entry also listed `save_fulfillment_config`, which exists before this migration, so the state before
  applying and after a rollback was `PARTIAL` (exit 1) instead of `pending`.
  - **Fix:** the entry probes the table `fulfillment_revisions` only. It is created in the same transaction that
    replaces the function, so it marks the migration exactly.
  - The existing contract is kept: no new probe kind.
  - `schema-requirements.test.ts` still finds the table in the named migration.
- **P2-2 (deploy order).** The migration header now states the verified combined order: application first, then the
  migration, with either order safe. It also states the rollback's behaviour and the `schema-check` expectation.

**Local verification of the three states.** Everything ran locally:
- The real `scripts/db/schema-check.mjs`, unchanged, ran from a copy with no `.env.local`.
- Its `/pg/query` call went to a localhost proxy that ran the query with `psql` on the isolated PostgreSQL 17 cluster.
- The databases were built from the repository's migrations with the e2e replay.
- No production URL or key was used.

| Database state | `fulfillment_revisions` | `save_fulfillment_config` | Previous entry | Corrected entry |
|---|---|---|---|---|
| Pending (252 migrations) | absent | `(uuid,jsonb)` | `PARTIAL`, exit 1 | `pending`, exit 0, with the "without it" text |
| Applied (253) | present | `(uuid,jsonb,bigint)` | `applied` | `applied` |
| Rolled back (253 + `supabase/operations/rollback_fulfillment_revision.sql`) | absent | `(uuid,jsonb)` | `PARTIAL`, exit 1 | `pending`, exit 0 |

- `src/lib/supabase/schema-requirements.test.ts` passes.
- **Full suite after the corrections:** 600 files; 4,747 passed, 165 skipped, 0 failed.

The combined review's P1-3 (Assistant capabilities keyed on visible sections) concerns the research recommendation,
not this release. On this code `access.modules` is already the package entitlement. See
`business-assistant-intelligence-reuse-and-context-architecture.md` §8a.

## 11. Separate future tasks (not in this release)

| # | Task | Why separate | Smallest next step |
|---|---|---|---|
| T1 | **Manual-editor revision handling** | Needs a settings UI change; the manual save still wins over a concurrent Assistant change (P2-9) | The editor loads `readFulfillmentRevision` with the configuration and sends it as `p_expected_revision`. The database refusal already exists (`fulfillment_revision_changed`), as does its message. |
| T2 | **Stale confirmation receipt classification** | Shared execution policy: any error after `claim_business_operation` stores `uncertain` (P2-3) | Classify a refusal raised before any write (`fulfillment_revision_changed`, and other pre-write refusals by code) as `failed` in the shared executor, with its own review of every operation that raises after the claim. |
| T3 | **Complete analytics aggregation for order totals** | Changes the order search's contract (period windows, timezone) | The search summary reuses `assistant_analytics` (`orders.count` / `orders.value`) in 366-day windows, as Home already does. That is one snapshot-consistent SQL statement per window with the official coverage, replacing client-side paging for totals (P2-4, §5.2 option 2). No new RPC. |
