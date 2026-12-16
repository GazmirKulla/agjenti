# Checkpoint — Assistant response-contract reliability

> **Status 2026-12-16:** option D with the 3,998 bound was approved and is implemented on
> `fix/assistant-response-contract`; see `business-assistant-response-contract-implementation.md`. The sections below
> are the state before that approval, kept as written.

Continuation point for a fresh session. The full analysis is in `business-assistant-response-contract.md`; this file
does not repeat it.

## Where the work is

- **Branch:** `research/assistant-response-contract`, created from `main` @ `a57f4f21`.
- **Worktree:** `.claude/worktrees/assistant-response-contract`.
- **Last commit before this checkpoint:** `63d0b0bc`, with the report and the characterization tests.
- **Not pushed, not merged.** `main` @ `a57f4f21` is what production runs: Phase 0 deployed 2026-12-16 10:48 UTC,
  migrations applied 10:49 UTC.

## Verified facts (production, read only)

Request `a3988c0a-99f1-458c-82a6-31b6f70f1296`, Zana Store `f18c5462-…37207`, conversation `de7a94cd-…`.

**Timeline:**
- started 11:44:41.894 UTC;
- one `analytics` read (`items.units`) at 11:44:50;
- failed 11:45:53.195 UTC: **71.3 s**.

**The failure:**
- **4 planner calls:** the search, then 3 outputs refused by `readProposal`.
- **No search repairs:** no reader `invalid`, `repeated` or `limit` events.
- **The last refusal was in `coreStage`** (`model.ts:138`): `message` > 2,000, `id` not a UUID, or `changes` > 12.

**What was recorded:**
- `assistant.turn` `read_failed`, reason `assistant_refusal`;
- no `assistant.planning` event (none is recorded on a throw);
- the stored reply is `interrupted`, not billed.

**From the code:**
- `modelJsonSchema` drops every `refine`. The model's schema has no limit on `message`, `id`, `changes` or `choices`.
  This is pinned by a test.
- The repair diagnostic is `invalid_proposal: <generic text>`; it never names the broken limit.
- The 2,000 limit dates from the first Assistant commit `0e6e1b76` (2026-10-10). No documented architectural reason
  exists.
- `blockReply` keeps the summary whole only up to 3,998 characters beside the largest appendix. Storage allows 12,000.

## Hypotheses (not verified)

- **The broken limit was `message` length:** a 7-day plan with evidence, priority and a metric per action. Supported
  only by ~21 s per refused call, against ~9 s for the search.
- **The model repeated the same long output each time,** because the repair did not say what to fix.

## Unresolved questions

1. **Which limit broke, and the output tokens and time per call.** The `[assistant.planning]` and `[assistant.timing]`
   lines for `/api/business-assistant`, 11:44–11:46 UTC 2026-12-16, are in the Coolify container log (stdout of the standalone Docker image; Coolify Logs or `docker logs`). Production runs on Coolify,
   not Vercel (corrected after the independent review).
   - These are console lines only; no table holds them, and a redeploy replaces the container log.
   - Even if that log still exists, its line has no failure field on the code that ran, so **the rejected field of
     `a3988c0a` stays unknown.**
2. **Does the provider enforce `maxLength`/`maxItems` in strict structured output?** Unverified, so the server check
   must stay either way.
3. **Product decision:** keep the `message` bound at 2,000, or raise it to ≤ 3,998.

## Approved vs pending

- **Approved and done:** the investigation, the report, the characterization tests, this checkpoint.
- **Pending approval, nothing implemented:**
  - option D (report §4);
  - the bound decision (question 3);
  - reading the Coolify container log (question 1).

## Relevant files

**Reports:**
- `docs/research/business-assistant-response-contract.md` (authoritative);
- `docs/research/business-assistant-live-ui-failure-analysis.md` (superseded first pass).

**Contract:**
- `src/lib/business-assistant/model.ts`: `proposalMessage`, `proposalId`, `MAX_CHANGES`, `coreStage`,
  `proposalModelSchema`, `readProposal`;
- `src/lib/ai/model-schema.ts` (`modelJsonSchema`).

**Planner:**
- `src/lib/business-assistant/service.ts`: `askModel` ~520, `repairProposal` ~468, `trackPlanning` ~988.

**Errors and telemetry:**
- `src/lib/business-assistant/assistant-error.ts` (`failure = "assistant_refusal"`);
- `src/lib/business-assistant/persistence.ts` ~243 (`assistant.turn`).

**Bounds:**
- `src/lib/business-assistant/blocks.ts` `blockReply`;
- `src/lib/presentation/protocol.ts` `LIMITS`.

## Existing regression tests

- **`src/lib/business-assistant/response-contract.test.ts`:** 5 passing tests that pin today's behaviour, and 4 `todo`
  for the proposed behaviour. The pinned seven-day-plan test (generic diagnostic, 3 failures) is meant to change when
  D lands.
- **Related, must stay green:** `proposal-repair.test.ts`, `proposal-contract.test.ts`, `model.test.ts`.
- **Commands:**
  - run the three files above with `npx vitest run <files>`;
  - `npx tsc --noEmit -p tsconfig.json`;
  - eslint on the changed files.

## Constraints

- No new model call, no parallel response protocol, no broad prompt growth.
- No silent truncation; never raise the bound above 3,998 without changing `blockReply`.
- Mutations stay behind `prepare` and confirmation; the server stays authoritative.
- Telemetry carries codes and numbers only (`capability_events.reason` `^[A-Za-z0-9_.:-]+$`, ≤ 80), never request or
  reply text.
- No migrations or UI change for this fix.
- No production writes and no deployment without approval.
- `.env.local` holds production credentials: read only, never print the key.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Never use bare `git stash`; don't touch other worktrees.

## Exact next step (once D and the bound are approved)

1. **`model.ts`:** turn the `message` length and the `changes`/`choices` counts from `refine` into `.max()`, so
   `modelJsonSchema` emits them. Keep the UUID as a `refine`.
   - Set `message` to the approved bound.
   - Have `coreStage`/`readProposal` throw an `AssistantError` carrying a code: `message_too_long:<n>`, `id_not_uuid`,
     `too_many_changes:<n>`, `invalid_choices`. Keep the owner-facing texts.
2. **`service.ts` `repairProposal`:** send that code and the limit as the diagnostic, with the instruction to shorten
   (or to use presentation blocks when offered).
3. **`trackPlanning`:** on a throw, record `assistant.planning` `gave_up` with reason `invalid_proposal:<code>`.
4. **Tests:** turn the 4 `todo`s into tests and update the pinned seven-day-plan test. Then run the related tests, tsc
   and eslint.
