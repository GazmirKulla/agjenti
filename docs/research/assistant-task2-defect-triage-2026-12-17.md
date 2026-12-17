# Task 2 defect triage (17 December 2026)

Scope: the five open Task 2 defects, triaged from existing evidence only.
- Evidence: the production database (read-only), the code on main `695c3c8b`, the saved telemetry, and the parked branch.
- Nothing was spent: no model calls, no application change, no flag change, no deploy.
- Parent: `assistant-authenticated-validation-results-2026-12-17.md`.

## 1. Conversation titles: `generation:unavailable_or_invalid`

**Attempts and conversations (7 days)**
- 45 failed attempts. 40 map to a conversation, by the reply stored within 6 s of the failure. The failure event has no
  `ref`, so the other 5 cannot be mapped.
- The 40 come from **5 conversations**: `e541889d` with 23, `f593ac0c` with 14, and three with 1 each. Four of the five
  are still untitled.
- Among conversations with replies, 19 are untitled; 6 of those have more than one reply.
- The "24%" in the results report counted attempts. By conversations, about 13% of new conversations are untitled.

**Retries**
- Every later turn tries again while `title_generated` is false. These calls are paid.
  - Before 17 Dec 17:53 CET the call ran inside `finish`; since then it runs in `titleAfterReply`.
- No retry ever succeeded: 0 of 130 stored titles came after a later turn.
- So the failure is deterministic per conversation, not transient. Conversation `e541889d` paid for 23 failed calls.

**Root cause, confirmed in code**

The prompt and the validator disagree on the evidence index:
- `prompts/asistenti/titulli-i-bisedes.md` asks for "the zero-based **user-message** index".
- `semantic-title.ts` checks `input[value.message]?.role === "user"`, where `input` holds **all** messages, the
  Assistant's included.
- Only index 0 means the same message under both rules. Index 1, or any odd index, is rejected as an Assistant message.
  Any other even index points at a different user message, so the exact quote is not found there.
- From the second turn on, a correct answer is therefore usually rejected, and the next turn hits the same mismatch.

**Not confirmed: the first-turn failures**

All 5 conversations also failed on their first turn, where index 0 works. Five possible causes are folded into one
reason code, so the stored evidence cannot tell them apart:
- the quote is not an exact substring;
- the title is longer than 80 characters;
- the model points at the Assistant's reply, which is plausible for vague questions such as «Si po ecen biznesi?»;
- the 5 s timeout;
- the JSON cannot be parsed.

The `incomplete` reason never appeared, so the reply is not being cut off by the token limit.

**Smallest fix**

All in `src/lib/conversations/semantic-title.ts`, plus the prompt file.
1. Make the prompt and the validator use one index. Smallest: the prompt asks for the index in the given array, of a
   user message.
2. Split the reason code: `timeout`, `parse`, `index`, `quote`, `length`. Add `ref` to the event so a failure maps to its
   conversation.
3. Stop paying for retries that cannot work: stop after 2 failed attempts per conversation. The count could be kept on
   the conversation, or taken from the events once they carry `ref`.

No interpretation heuristic is needed; this is schema and validation alignment.

**Regression risk:** low. Display metadata only; a failure already leaves «Bisedë e re».

**Validation**
- Unit tests for index mapping (first turn, and the 3rd turn citing the 2nd user message) and for each reason code.
- One capped live probe (about $0.01) on the two stuck conversation shapes, to identify the first-turn cause.
- Then 7 days of reason codes in production.

## 2. Literal `\n` in replies

**Boundary:** the planner's structured output. The model put the two characters backslash and `n` *inside* the JSON
string value of `message`, in place of a newline. Downstream behaved as designed:
- the stored `content` already holds `\n\n`;
- the formatter (`parse-reply.ts`, mdast) keeps a backslash before a letter as literal text, which follows CommonMark;
- the reply was still parsed into bold text correctly.

Frequency: 1 of 745 replies in 30 days, L5. It was a direct answer (0 reads, 1 call).

**Smallest safe fix:** detect the case and let the model fix it; never rewrite the text on the server.
- In the planner contract check (`model.ts` / `service.ts`, the existing `repairInstruction` path), treat a `message`
  that has **no real line break** but contains the sequence backslash-`n` as a contract issue (`escaped_line_breaks`).
- That uses the existing single repair.
- If the repair still has it, keep the text as it is. It can be wrong-looking, but it is never corrupted.

Decoding on the server instead would corrupt legitimate content, such as a path or a code sample. Detection only costs
one extra call on a rare false positive.

**Regression risk:** low. A rare extra planner call (about 1 in 745 replies, plus false positives).

**Validation**
- Contract tests:
  - escaped with no real newline → repair;
  - real newlines plus a literal `\n` in a code-like span → no repair;
  - escaped after the repair → kept unchanged.
- Count `escaped_line_breaks` repairs in production for 7 days.

## 3. Mobile touch targets (44 × 34)

**Cause:** `src/components/business-assistant/composer.css:133–140`, inside `@media (max-width: 760px)`, sets
`.unified-composer .assistant-prompt .assistant-prompt-actions > button` (and `> button` at the top level) to
`width/height/min-height: 34px`. This beats the 44 px base rule on specificity. The rule dates from Oct 2026 (`5d8b072c`).

**Smallest fix:** in that block, change `34px` to `var(--ui-control-h)`, which is 44 px under `.dashboard-shell` on
mobile. Leave the icon size (18 px) unchanged.
- If the smaller visible circle is wanted, keep 34 px visible and widen the hit area with a transparent `::before`
  (`inset: -5px`) instead.
- The Assistant page renders inside `.dashboard-shell` (`shell.tsx:230`), so the token applies.

**Regression risk:** low. The composer row grows by 10 px on phones; check that the multiline grid still fits.

**Validation:** measure the attach, microphone and send buttons at 375 px (start screen, multiline, with attachments);
check no overflow; take a screenshot.

## 4. L2 Sources completeness

| Claim in L2 | Class | Evidence |
|---|---|---|
| Orders #1011, #1027, #1018 and #1032 have no Source | **Presentation (fitting limit), likely**; planner choice not excluded | The `follow_up` reader returned 13 facts: 5 unanswered, 5 stalled orders, 2 proposals, 1 question (the section reads «të paktën 13»). `applyCitations` numbers cited markers in reading order and **returns "" for any marker after the 8th** (`citations.ts:43–46`, `MAX_METRICS = 8`). The orders come last in the text, positions 9–12, so their markers would be erased without notice. Telemetry `cited: 8` is counted after the cap, so it cannot show whether the model cited them. Commit `8ee76aee` named omissions only for composed surfaces, not for this plain Sources path. |
| «the list contains no names or conversation IDs» | **Missing evidence (by design)** | The unanswered detector's fact is the label «Klient pa përgjigje» plus a generic detail (`attention-detectors.ts:20–22`). The customer and conversation id are only in the citation's `href`, which the model never sees. The planner reported its evidence correctly; the panel then linked each Source. |
| «67 other follow-ups [6]» cited to «Propozim i pambyllur» | **Planner reasoning** (wrong citation) | 67 comes from the reader's `more_items:67` reason, which has no citable marker. The model attached the nearest marker. |
| Source 6 has no link | **Data gap** | That proposal item has no `href`. |

**Smallest fixes**
1. **Cap, `citations.ts`:** never erase a cited marker silently. Count markers past 8 in `limited`, which exists and
   reads 0 today. Name the omission in the Sources note, as line 114 already does for metric values («n burime të tjera
   të cituara nuk u shfaqën»).
   - Risk: low.
   - Validation: a fixture with 13 cited markers → 8 listed, the note says 4, `limited = 4`, and the text keeps no
     dangling number.
2. **Evidence:** give each unanswered fact a distinguishing label the owner already sees in the inbox, such as the
   customer's display name or "since hh:mm". This is a privacy decision for the owner.
   - Files: `attention-detectors.ts` and the reader test.
   - Validation: reader fixture; check that customer text never enters the label.
3. Wrong citation and missing link: **no fix proposed now.** Record them as planner and data observations.

## 5. Streamed-section auto-open (`feat/streamed-section-open`)

**State**
- The branch is based on the pre-replay Round 3 commits; it shares no history with main's replay.
- Its own work is 3 commits: `50df6002`, `810c18f5`, `33bb9e05`.
- These were cherry-picked onto main `695c3c8b` in a throwaway worktree, since removed:
  - **no conflicts** (capabilities.ts merged automatically);
  - its fixtures and the Stage 2 / progressive tests: **26 of 26 passed**;
  - `tsc` clean.
- Files: `streamed-sections.ts` and its test, `presentation-surface.tsx`, `message-blocks.tsx`, `panel.tsx`, the
  progressive lab, `e2e/progressive-data/streamed-section-check.mjs` (synthetic, isolated lab), and `capabilities.ts`.

**What remains:** authenticated panel validation. That needs a deploy, which is not authorized in this step.
- Plan: cherry-pick the 3 commits onto main as one branch (do not merge the old branch).
- Run the synthetic browser check at 375 and 1280 px.
- After deploy, ask one Stage 2a `follow_up` question as an admin (about $0.012). Confirm:
  - the section is open right after the streamed turn;
  - it stays closed after a keyboard close and a remount;
  - it is closed after a reload;
  - focus never moves.

**Regression risk:** low. Session-only UI state; stored text is unchanged.

## Evidence kept for future prioritization (not authorization)

- **Telemetry sample:** `docs/research/data/task2-planner-telemetry-2026-12-17.log`, with 6 `[assistant.planning]` and
  6 `[assistant.timing]` lines for L1–L6a, reconciled 6 of 6. Runtime switches at the time:
  `ASSISTANT_STREAM_DATA=admins`, readers `analytics,follow_up,order_detail`.
- **E2:** 5 of 5 planner calls whose response schema changed from the previous call cached 0 tokens. Calls that repeated
  the schema cached about 9.9–10.2k tokens.
- **E7:** L3 spent 2 of its 4 planner calls (about 4.8 s, about $0.009) on the invalid reader kind `order` (one reader
  failure, one repair) before `order_detail`.

## Summary for closing Task 2

| # | Root cause | Status | Fix size |
|---|---|---|---|
| 1 | Prompt and validator use different index rules; retries never succeed; first-turn cause hidden by one reason code | Confirmed for later turns; first turn needs one probe | Small (1 file + prompt) |
| 2 | Model escaped newlines inside the JSON string | Confirmed | Small (contract issue plus existing repair) |
| 3 | Mobile override sets 34 px | Confirmed | One CSS block |
| 4 | Sources cap erases cited markers past 8 without notice; the reader carries no customer label | Mechanism confirmed; that the model cited the orders is likely, not proven | Small (cap note) plus an owner decision (label) |
| 5 | Branch applies cleanly; fixtures pass | Ready for authenticated validation | Deploy needed |
