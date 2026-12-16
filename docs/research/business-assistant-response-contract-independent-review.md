# Response Contract Reliability (Option D): independent review

Date 2026-12-16 · Reviewer: streaming session (not the implementing session) · Read-only review: no implementation
change, no model call, no production write, no push or merge.

## 1. What was reviewed

| Item | Value |
|---|---|
| Branch | `fix/assistant-response-contract` (worktree `.claude/worktrees/assistant-response-contract`, clean) |
| Implementation commit | `1e42ce22`, on top of `5eae52fa` and `a9664272` (docs only) |
| Base | `cc572e0e` = current `main` = `origin/main`. The branch is a straight line on it: no rebase needed |
| Code reviewed (the full diff, not the report) | `model.ts`, `service.ts`, `assistant-error.ts`, `blocks.ts`, `format-reply.ts`, `response-contract.test.ts`, `proposal-contract` snapshot |
| Untouched by the branch (verified by diff) | `request.ts`, `persistence.ts`, `turn-timing.ts`, the route, `src/lib/ai/**`, the customer agent (`orchestration`, `conversations`), billing |

## 2. Verdict

**CONDITIONAL GO for local integration.** No P0. Two small corrections are required before merge (P1-1, P2-1). The
composed-surface truncation itself (P1-2) is pre-existing and **does not** need to be fixed before merge, provided P1-1
is applied.

## 3. Findings

### P1-1 — The repair instruction steers long answers into the path that truncates silently (pre-existing issue made more likely)

`repairInstruction` (`service.ts:509`): for `message_too_long`, when presentation is offered, it adds "detail may instead
go in presentation prose components". When a surface has prose (`narrative`), `finish()` stores the **joined prose** as
the reply text, not `message`. The prose is bounded only per component (`LIMITS.prose` 2,000; 48 components; 64 KiB),
not by `REPLY_SUMMARY_MAX`, and `shownWithinLimit` checks only `message`.

What happens to long prose (traced in code):
- `formatOwnerReply(prose)` → `blockReply(summary = prose, blocks incl. the surface)`.
- The appendix is `surfaceText`, which **repeats the prose** (`presentation/text.ts:65`) plus the data lines, capped at
  8,000 characters.
- `blockReply` then keeps `summary.slice(0, 12000 − appendix.length)`, cut with no marker.
- It cuts once the joined prose `P` satisfies `P + min(8002, P + data + 2) > 12000`: from about **3,998** characters
  beside a large data appendix, and from about **6,000** with almost no data.

Effect:
- The screen shows the surface whole (from the block).
- The stored caption, copy (`MessageCopy` copies `message.content`) and model history get a silently cut prose,
  followed by an appendix that repeats it, itself cut at 8,000 with "…".
- Recovery shows the stored blocks, so the screen is unaffected.

Classification:
- **Pre-existing:** the same truncation exists on `main` for any long narrative.
- **Made more likely by this branch:** the new instruction tells exactly the answers that were too long to move their
  length into prose.

**Required correction (smallest):** remove the "detail may instead go in presentation prose components" clause. That is
one conditional in `repairInstruction`; the `presentationOffered` parameter becomes unused.

### P1-2 — Narrative prose has no shown-length bound (pre-existing limitation; not a merge blocker)

The invariant "what is stored is shown whole" holds for `message` (verified, §4), but not for narrative prose. The
implementation report (§3, §7) already states this, but understates it: because the appendix repeats the prose, the
effective threshold is lower than "joined prose > 3,998 beside a maximal appendix". It needs a separate, scoped fix:
- either bound the joined prose by `REPLY_SUMMARY_MAX` when the surface is composed, with a contract issue and a repair
  like `message`;
- or exclude prose already in the summary from the narrative surface's appendix.

### P2-1 — Search refusals now get a different repair instruction and owner text (regression)

In `askModel`, every refusal from `readProposal` is now passed to `repairProposal` as `refusal`.
- **Repair instruction.** For a search whose diagnostic is `invalid_search` and whose refusal carries `changes.*`
  issues, the instruction becomes `repairInstruction(...)`, e.g. "changes.0.field is not a field of this action". The
  old instruction said how a search is written ("changes kind, query, filters, group_by, sort, offset"). The model now
  loses that guidance.
- **Owner text.** When the budget is exhausted, the owner text is now `refusal.message` (e.g. "Asistenti propozoi një
  fushë të pavlefshme.") instead of the search-specific texts ("Kërkimi nuk u formulua saktë…", "Këtë nuk mund ta
  llogaris…"). These search-specific texts are still used for refusals raised in `runSearch`, which passes no refusal.
- **Telemetry.** The `gave_up` reason becomes `invalid_proposal:field_not_allowed:changes.N.field` rather than
  `invalid_search`.
- **Tests.** No test covers either path (`Kërkimi nuk u formulua` appears in no test).

Smallest correction: in `askModel`, pass `refusal` and use the issue-based instruction only when the diagnostic is
the contract one, i.e. not when `searchDiagnostic` was chosen. Add one test that pins today's search repair and owner
text.

### P2-2 — `assistant.planning` gave_up changes meaning in Shëndeti (expected, needs a boundary)

Before, `gave_up` was recorded only when five attempts produced no step (`answered === false`); a throw recorded
nothing in `assistant.planning`. Now every thrown planning records `gave_up` with a reason, including ordinary
refusals from `handleProposal` (`refused`). The 34 production turns since 10:48 UTC have 33 `answered` and 0 `gave_up`.
After deploy, the `gave_up` share will rise without a real change in quality.
- The turn is still also recorded as `assistant.turn` `read_failed`/`interrupted`. That is two capabilities, each
  recorded once, not a double count within one.
- Correction: none in code. Mark the deploy time as a metric boundary and compare `gave_up` only within the same
  segment.

### P2-3 — Runtime and evidence statements in the reports

- The implementation report (lines 13–14, 171, 202), the investigation (lines 43, 50, 131) and the checkpoint
  (lines 53–67) refer to "Vercel function logs". Production is the Coolify standalone Docker image on a VPS
  (`Dockerfile`; `www.agjenti.app` → 2.24.151.54, no Vercel headers). `[assistant.planning]` and `[assistant.timing]`
  are container stdout (Coolify Logs / `docker logs`), and a redeploy replaces the container and its log.
- **Existing production evidence cannot identify the rejected field of request `a3988c0a`:**
  - on `main`, a thrown planning recorded no `assistant.planning` event, so the database has only `assistant.turn`
    `read_failed` `assistant_refusal`;
  - on `main`, the `[assistant.planning]` line has no failure or issue fields;
  - the model's repair diagnostic was never logged;
  - if the log of that container still exists, it shows only `answered: null`, the model calls and tokens.
- The cause of that incident stays unknown. The report correctly does not claim it; the wording about where to look
  should change to Coolify.

### Checked and correct (no finding)

| Requirement | Evidence |
|---|---|
| 3,998 derived from storage | `assistant_messages.content` ≤ 12,000; appendix ≤ 8,000 + "\n\n" → `REPLY_SUMMARY_MAX = 12000 − 8002`. `blockReply` uses the same constants. JS length (UTF-16) ≥ PostgreSQL `char_length`, so the check is conservative |
| Schema = server | `.max()` everywhere; the snapshot adds exactly `maxLength` 3998 / 160 and `maxItems` 12 / 4. UUID and non-blank choice stay `refine` (hidden), as before |
| Accepted set | Only intended changes: `message` 2,000 → 3,998, and a new refusal of clarify answers whose **shown** text exceeds 3,998. The `changes`, choices, UUID and per-action field/value rules accept the same sets (`changesStage` is the same check, wrapped in an object so the issue paths name the field) |
| Provider schema | Acceptance is supported: `main`'s planner schema already sends `maxLength`/`maxItems` (automation-intent contract) in strict mode, and production planner calls succeed (33 answered today). **Enforcement** of `maxLength` by decoding is not verified; the server check stays authoritative |
| Unicode / Markdown / citations / quotes | `shownSummary` = `applyCitations` (quotes expanded, cite markers numbered), then `replySummary` (Markdown read as plain text). The stored clarify caption is that plain text, and the rich block's 12,000 budget is not reached. Citation numbering cannot differ between check and storage: a surface with prose is narrative and replaces `message` |
| Reply modes | Clarify: shown bound. Other actions: raw ≤ 3,998, no data blocks, so `blockReply` keeps 12,000. Narrative: see P1-1/P1-2 |
| Confirmation semantics | A long answer that proposes a change still prepares a ticket and executes nothing (test at `response-contract.test.ts:199`); `request.ts`/`persistence.ts` are unchanged |
| Repair and attempt budgets | `repairs.proposal ≥ 2` and five attempts, unchanged; the test exhausts in 3 calls |
| Telemetry once / cannot mask | `trackPlanning` runs once in `planRequest`'s `finally`; `trackQuietly` is a deferred promise with a catch-all; `planner()` catches. `failure ??=` keeps the first, most specific cause. No stale `failure` on a successful turn: it is set only at the point that throws |
| No content leaks | `ContractIssue.field` comes from Zod issue paths over fixed keys and indices (unknown keys are stripped, not reported); values are lengths and limits. `model_<status>` is sanitized; every reason fits `^[A-Za-z0-9_.:-]+$`, ≤ 80; `ref` ≤ 200. `AssistantError.contract` never reaches the HTTP body (`errorResponse` sends only `error`/`outcome`/`publication`) |
| Usage, timing, billing | `modelStarted` is counted beside `usage.calls`; `TURN_PHASES` and the `timed()` sites are unchanged; billing and idempotency code is untouched, and `request-billing.test.ts` passes |

## 4. Tests (deterministic only)

| Check | Branch `1e42ce22` | `main` `cc572e0e` |
|---|---|---|
| Full `vitest run` | **604 files passed, 19 skipped; 4,790 passed, 165 skipped** | (the branch only adds tests) |
| Focused: `response-contract`, `proposal-contract`, `plan-request.characterization`, `request-billing`, `billing/assistant-reply`, `route`, `route.steps`, `tracking/coverage` | 8 files, **131 passed** | — |
| `tsc --noEmit` | clean | — |
| `depcruise --ignore-known` | 1 error `transcription.ts → openai`: the worktree's symlinked `node_modules` artifact (main checkout: none) | clean |
| `module-pairs` | fails `lib/integrations <-> lib/products` | **same failure** (known) |
| `next build` (candidate tree, env from `.env.local`) | **passes** (only the workspace-root warning from the worktree and existing `<img>` lint warnings) | — |
| Snapshots | `proposal-contract` changed by design; diff is exactly the stated limits | — |
| Not run | `aib:smoke` (known failing since f4e20eba); paid model calls (not allowed) | |

**Remaining uncertainty:**
- whether the provider's decoding enforces `maxLength`;
- the first-attempt success rate with 3,998;
- the cause of `a3988c0a`.

All three need post-deploy evidence from the Coolify log and `capability_events`, within one metric segment.

## 5. Streaming compatibility (M0, approved decorator, D1)

- **No conflict.** The branch adds no timing phase and edits none of the files M1 needs (`route.ts`,
  `turn-timing.ts`, `request.ts`, `persistence.ts`).
- **Statuses.** The decorator reads only `TURN_PHASES`. Repairs re-enter `planner_model` and re-emit `model`, as the
  approved mapping expects. `shownWithinLimit` runs untimed inside `askModel`, so the label stays on `model`, as
  intended.
- **D1** is unaffected: `begin`, the duplicate, 409 and recovered paths are unchanged.
- **New M1 requirements: none.** Failure telemetry is a plain deferred promise, not `after()`, so a disconnected stream
  cannot drop it. `AssistantError.contract` does not reach `errorResponse`, so a stream `error` event cannot carry it.
  T-SSE-3 should still assert that no event contains `contract`.
- **After integration:** rebase M0 onto the merged `main`, re-run the 8 streaming test files and the full suite, and
  start a new B4 timing segment at that deploy.

## 6. Smallest required corrections before merge

1. **P1-1:** drop the prose clause from `repairInstruction` (`service.ts:509`).
2. **P2-1:** keep today's search repair instruction and owner text when `searchDiagnostic` produced the diagnostic. Add
   one test.
3. Docs only: replace "Vercel logs" with the Coolify container log, and keep the incident's cause stated as unknown.

Separate follow-ups, not blockers:
- P1-2, a bound on narrative stored text;
- P2-2, a Shëndeti metric boundary at the deploy.
