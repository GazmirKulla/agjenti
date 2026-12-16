# Response contract reliability: final verification and local integration

2026-12-16. Local integration only: not pushed, not deployed. No migration, paid model call or production write.
Sources: `business-assistant-response-contract-implementation.md` (the implementation),
`business-assistant-response-contract-independent-review.md` (the review, CONDITIONAL GO).

## 1. State

| | Commit |
|---|---|
| `main` before | `cc572e0e` (= `origin/main`, unchanged) |
| `main` after (local) | `c49cd3e8`, fast-forward: no merge commit, history kept as written |
| Backup of the old `main` | branch `backup/main-cc572e0e-before-response-contract` |

Integrated commits (`cc572e0e..c49cd3e8`):
- `a9664272` research: live failure traced, contract mismatches, options
- `5eae52fa` docs: continuation checkpoint
- `1e42ce22` fix: one response contract, stated to the model, with exact repairs and failure codes (reviewed)
- `c49cd3e8` fix: review corrections (search repairs unchanged, no prose in repair guidance)

There were no conflicts. No untracked file in the main checkout collided with an integrated path. The owner's
untracked files were left untouched.

## 2. Verification of the review corrections (`1e42ce22..c49cd3e8`)

| Point | Result |
|---|---|
| **P1-1:** repair guidance no longer suggests presentation prose | **Resolved.** `repairInstruction` lost the `presentationOffered` clause; the `message_too_long` line only asks for a shorter message. A test asserts that the instruction does not mention presentation, prose or components. |
| **P2-1:** search repair kept | **Resolved.** A search refused only on `changes.*` issues calls `repairProposal(planning, searchDiagnostic(...), rawProposal)` without `refusal`, which is the same path as on `cc572e0e`. It keeps the `invalid_search`/`unsupported_search: …` diagnostic, the search instruction, the owner texts ("Kërkimi nuk u formulua saktë…", "Këtë nuk mund ta llogaris…") and the failure reason `invalid_search`/`unsupported_search`. Four tests pin this. |
| Precise contract repair | **Kept.** Any issue outside `changes.*` (message, id, change count, choices) still gets the coded diagnostic and instruction, also on a search. A test covers a search with 13 changes. |
| 3,998 bound | Unchanged: `PROPOSAL_LIMITS.message = REPLY_SUMMARY_MAX = 12000 − 8002`. |
| Budgets | Unchanged: 2 proposal repairs (`repairs.proposal >= 2`), 5 attempts (`attempt < 5`). |
| Billing, recovery, confirmation, telemetry | Untouched by the delta (only `service.ts` repair routing and tests). There are no changes to `request.ts`, `persistence.ts`, `turn-timing.ts`, the route or `src/lib/ai`. |
| Docs | The Vercel references are corrected to the Coolify container log, which is lost on redeploy. The rejected field of `a3988c0a` is stated as unknown. The Shëndeti metric boundary is documented (implementation report §5). |

Focused regression run (candidate tree): 30 files, **284 passed**. The run covered:
- the contract, proposal and repair suites;
- model, search-repair and plan-request characterization;
- billing: request and reply;
- the route;
- tracking;
- persistence.

## 3. Checks on integrated `main` (`c49cd3e8`)

| Check | Result |
|---|---|
| `vitest run` | 604 files passed, 19 skipped; **4,795 passed**, 165 skipped |
| `tsc --noEmit` | clean |
| `eslint` (repository files; `.claude/**` worktrees excluded) | 0 errors, 18 warnings. None is in a changed file. The extra warning versus the worktree's 17 is the local, untracked `coverage/` output. |
| `depcruise` | no violations. The worktree-only `transcription.ts → openai` error does not occur here, which confirms it was the symlinked `node_modules`. |
| `module-pairs` | fails `lib/integrations <-> lib/products`: known, identical on `cc572e0e` |
| `next build` | **passes** (only the workspace-root, `<img>` and unused-variable warnings). The first two attempts crashed inside webpack (`TypeError: Cannot read properties of undefined (reading 'length')`) before compiling any route. With the stale 947 MB `.next/cache` set aside (renamed to `.next/cache.aside-20261216`, not deleted), a cold build passes. |
| `aib:smoke` | not run; known failing since `f4e20eba` (stale replays) |

No regression versus `cc572e0e`.

## 4. Release readiness

- **Migration:** none required. No SQL, RPC or table changes; telemetry uses the existing `capability_events`, and
  every new reason fits its constraint (`^[A-Za-z0-9_.:-]+$`, ≤ 80).
- **Measurement boundary:**
  - The deploy time of `c49cd3e8` starts a new segment for `assistant.planning`: `gave_up` now includes every thrown
    planning, including `refused`. Before this deploy, production showed 33 `answered`, 0 `gave_up`.
  - The same deploy starts a new segment for the `[assistant.timing]` (B4) series, because it changes planner input
    and repair.
  - Compare only within a segment, by reason. `[assistant.planning]`/`[assistant.timing]` lines are Coolify container
    stdout: collect them before each redeploy.
- **Remaining limitations:**
  - **P1 follow-up, separate:** composed-surface narrative truncation (review P1-2). It is pre-existing, and the
    repair no longer steers into it. It is not an integration blocker.
  - The incident `a3988c0a` cause stays unknown.
  - Whether the provider enforces `maxLength`/`maxItems` is unverified; the server check stays authoritative.
  - There has been no live run of the new contract.
- **Known baseline failures:** `module-pairs` (`integrations <-> products`) and `aib:smoke`. Both are unchanged.

## 5. Streaming handoff

Updated `progressive-streaming-phase1-checkpoint.md` on `feat/assistant-streaming-m0`. It now:
- marks R as done locally;
- points the final M0 rebase at `c49cd3e8`;
- lists the exact next steps: rebase, re-run the 8 streaming files and the full suite, M1 within the approved scope,
  measurement segments.

The decorator architecture and D1 are unchanged. The contract adds no timing phase. `AssistantError.contract` never
reaches a response body (`errorResponse` omits it), and the M1 error event must reuse that body.
