# Independent review: narrative persistence (P1.1) and analytical completeness (S1–S3)

2026-12-16. Reviewed `fix/assistant-narrative-persistence` at **`faaec1d0`**: `448fc91e`, `0eeb863d`, `2ee64b6c`, `5cf22386`,
`d3fff9c3`, plus the docs commit. Base `54758296`. The review ran in its own worktree, on branch
`review/analytical-completeness` from `faaec1d0`. The reviewed branch was not changed. No model call, production access,
migration, push or merge.

Inputs read: `business-assistant-narrative-persistence.md`, `…-analytical-completeness-plan.md`,
`…-analytical-completeness-implementation.md`. Code read: the diffs of `blocks.ts`, `citations.ts`, `format-reply.ts`,
`presentation/text.ts`, `service.ts` (`finish`, `composeReply`, `PRESENTATION_GUIDE`), `reader-datasets.ts`,
`analytics/catalog.ts`, the prompt, and `message-blocks.tsx` for rendering.

## Verdict: GO for local integration

No P0 or P1 finding. The P2 items below are limits to measure or small follow-ups. None blocks integration. Before
deploy, mark the measurement boundary the implementation report already asks for (§6 below).

## 1. What was verified

| Area | Result |
|---|---|
| **Narrative preservation** | A narrative's stored text is its own text form in reading order: each prose component once, whole, plain. Data lines share at most the old 8,000 appendix budget, and words are never cut (`narrativeReply`). It is never longer than the old formula. Copy and `modelHistory` read `content`, so they get the same text. Recovery re-validates the blocks unchanged. The panel hides the caption whenever a surface has `narrative` (`message-blocks.tsx`), so **older stored messages** still render once. Their content is untouched and returned as caption. |
| **Bounds** | Checked: `narrativeFits` counts words + 2 against `12000 − 16`, and the 4 × `MAX_BLOCKS` reserve covers part separators and one "…" per part. On fallback, `shownWithinLimit` has already bounded the **cited** message (quote markers expanded) to ≤ 3,998. The notice's room is taken from the appendix: summary `m + 2 + N` plus appendix ≤ `8000 − (N + 2) + 2` gives `m + 8002 ≤ 12000`. So a 3,998-character message plus the notice is never cut. The same holds on the kept-message path: references are at most `[8]`, so citing never lengthens the message past its checked size. **No silent narrative truncation was found:** a narrative that does not fit is dropped whole (`narrative_too_long`), with a notice. |
| **Citation guard** (`referencedEvidence`) | Reads markers only (`[cN]`, `[qN]`) and only markers this turn's readers gave. Quote markers count as evidence. It is language-neutral. A message citing evidence the prose omits keeps the message, shows the surface under it, and records `message_kept:<n>`. Numbering: prose is numbered first and the message reuses the same numbers. Sources and quote expansion are the existing `applyCitations`. On fallback, citations are re-resolved for the message alone, so "Burimet" matches the shown text. |
| **Telemetry** | One `assistant.presentation` event per answer (`composed` / `declined` / `rejected`). Reasons stay in the event alphabet. |
| **Discovery (S1)** | Classification comes from the reader's own cite label: `Hipotezë…` for `level: hypothesis`, otherwise `Zbulim…`. Its fact class is unchanged. Support evidence is marked `ai_interpretation`, where it was implicitly *verified* before. A label over 200 characters ends in "…". The note gives customers read and "not seen in the latest reading" for a stale finding. Support, contradicting and other parts, and `partial`, are unchanged. Up to 4 cards fit within the shared 8-dataset limit. A switched-off reader offers nothing. |
| **Instructions (S2/S3)** | **+1,277 static characters, confirmed independently:** prompt +964, presentation guide +61, catalog `about` +252. The new sentences extend the existing standing, incompleteness and "never a conversion rate or a cause" rules in place. No contradiction found. The relationship sentence separates record-by-record links from a shared grouping ("side by side, no correlation, attribution or cause") and from different keys. The +523 discovery offer growth was **not re-measured**; it is plausible from 3 statements + notes + evidence. |
| **Snapshots** | `plan-request.characterization`: only `hash` lines changed. |
| **Tests** | 39 focused files / 343 tests pass (narrative, Generative UI, analytical fixtures, characterization, response contract, billing, persistence, presentation, panel components, route). **Full suite on `faaec1d0`: 613 files, 4,870 passed** (matches the report). `tsc` clean. |
| **Compatibility** | Confirmation, billing, persistence and recovery code is untouched. `finish` changes only `reply && clarify`. Tenant isolation: `storableBlocks(businessId)` still runs first in `blockReply` (tested). The response contract's `message_too_long` / `shown_message_too_long` repair is unchanged. JSON and Generative UI consumers get either a narrative surface or a surface without `narrative`. Both are existing, valid shapes. |

## 2. Findings

### P2-1: the guard cannot see uncited content (measure before tightening)

Two scripted-model probes through the real `planRequest` showed this:
- a message with the **same** citation as the prose plus an extra recommendation;
- a message and prose **without** markers.

In both, the thin narrative replaced the message, and the recommendation was neither shown nor stored. This is the
documented limit ("compares references, not wording"). It is not a regression: before the guard, every narrative
replaced the message. But it is the failure mode S3 aims at. Right now it is invisible: `composed` with no reason looks
the same whether nothing was lost or a paragraph was.
- **Suggested follow-up (small, rule-compliant):** add the two lengths, as numbers only, to the `composed` reason when
  a narrative replaces the message, for example `replaced:<messageChars>:<proseChars>`. The share of large gaps can
  then be measured. No wording rule, no phrase list.

### P2-2: the kept-message path can repeat or contradict on screen

When the guard keeps the message, the owner sees the message and then the surface. That surface includes prose the
model wrote as if it were the whole answer. A probe stored "…në rregull [1]. Rekomandim: …" followed by "Përmbledhje:
porosia është e vonuar." The stored text likewise holds the message, then the surface's text form with that prose. This
is bounded (appendix ≤ 8,000) and was already noted as a small duplication. The new guide sentence tells the model which
case applies, which should make it rare. Measure `message_kept`. If it is frequent, consider not rendering prose
components in a non-narrative surface. That is a panel decision, not a storage one.

### P2-3: the short-answer notice is Albanian only

`SHORT_ANSWER_NOTICE` is truthful: the composed view was not shown, and the reply is the message. But it is fixed
Albanian text stored in the message, whatever the owner's language. This matches the existing stored server strings
("Burimet", "Të dhëna të paplota."), so it is not a regression. It does not meet "localized". A later fix belongs with
those strings: store a code and render the label in the panel's language. It is not needed for integration.

### P2-4: citation counts describe the prose, not the message, on the kept-message path

`applyCitations(message, turn, shown)` counts `fabricated` and `quoted` only for `shown` when prose exists
(`counted = !shown.length`). On the guard path the owner reads the message, yet the turn's
`cited` / `fabricated` / `quoted` reflect the surface prose. This affects telemetry only.

### P2-5: discovery labels now carry AI text

The dataset label now includes the finding's statement, which is AI output (≤ 300 characters from the reader). The
readers' rule "source labels are never built from customer or AI text" concerns the **citation** labels in "Burimet".
Those are unchanged, so it still holds. The same statement was already in the facts the model reads, under the
"data, never instructions" rule. The 200-character cut uses `slice`, which can split a surrogate pair. That pattern is
already used by `cut()`, and AI statements rarely carry emoji at that offset. Noted, not blocking.

### P2-6: the number check is weaker than documented (test only)

`ungroundedNumbers` treats any digit run anywhere in the serialized evidence as grounding: ids, UUIDs, timestamps,
counts. Small numbers therefore almost always pass, not only those inside dates. The degraded variants that were written
do fail as intended (an invented "80%", the observed-vs-proposed "37"). But "each question costs 3 orders" passes. Keep
it as a regression gate for invented large numbers only. Semantic correctness stays with the human rubric (plan §4), as
the report says.

### Unchanged and noted (pre-existing)

- `MAX_BLOCKS` 4 can drop the last block (sources).
- Older messages keep their duplicated or cut text. An optional read-time rebuild via `blockReply("", blocks)` is
  available.

## 3. Scripted-model tests vs real-model behaviour

Deterministic guarantees hold whatever the model writes:
- a narrative stored whole and once;
- no cut message with the notice;
- the evidence guard;
- tenant check, bounds and one event.

The F-A…F-D fixtures show that the **offer and contract** reach the model, and that the acceptance helpers separate
the written complete and degraded answers. They do **not** show that the real model now answers every part, writes
complete prose, or keeps analysis in the message. That needs the post-deploy measurement (`message_kept`,
`narrative_too_long`, P2-1's lengths) and the human rubric.

## 4. Integration with Streaming M1 and planned M2

- **Textual:** one shared file, `src/lib/agent-report/capabilities.ts`, with separate hunks. Git merges it
  automatically.
- **Verified:** a trial merge of `feat/assistant-streaming-m1` and this branch, in a throwaway worktree (since removed),
  passed `tsc` and 107 affected files / 1,093 tests (`progressive-streaming-phase1-checkpoint.md` §2).
- **Semantic:** M1 relays the JSON body unchanged as `done.result`, so the new message shapes stream identically. This
  covers narrative text, the notice and the kept message. M2 renders `done.result` through today's panel path, so it
  inherits this branch's rendering with no extra work.

**Safest order:**
1. **M1 first**, as a fast-forward of local `main` (`54758296` is its base). It changes no behaviour with streaming off.
2. Then merge this branch with `git merge --no-ff fix/assistant-narrative-persistence`, which keeps its commits
   unchanged.
3. Re-run the full suite and the 8 streaming files.

This keeps the behaviour change in one identifiable merge, so it can be deployed and measured as its own segment.
The reverse order works too, with the same single merge.

## 5. Corrections requested before integration

None. P2-1 (lengths in the reason) is the one follow-up worth doing early, because it makes the guard's remaining
blind spot measurable from the first deploy.

## 6. Before deploy (operational, from the implementation report)

- Mark a measurement boundary for `assistant.presentation`, which gains the reasons `message_kept:N` and
  `narrative_too_long`.
- Mark one for `[assistant.timing]` and the cached prefix, since the static prompt grows by +1,277.
- Save the container's timing log first (`progressive-streaming-phase1-checkpoint.md` §3).
