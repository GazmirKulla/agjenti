# Business Assistant: narrative persistence (P1.1)

2026-12-16. Branch `fix/assistant-narrative-persistence` (worktree `.claude/worktrees/assistant-narrative-persistence`), from
local `main` `54758296`. Local only: not pushed, merged or deployed. No migration, no paid model call, no production
read or write.

Source of the issue: independent review P1-2 (`business-assistant-response-contract-independent-review.md` §3) and
implementation report §3 and §7 (`business-assistant-response-contract-implementation.md`).

## 1. Verified root cause

The failure is a **duplication**, and a budget that does not know about it.

- **What `finish()` stored.** For a composed surface with prose (`narrative: true`), `finish()` (`service.ts`) handed
  the joined prose to `formatOwnerReply` as the summary, with the surface as a data block.
- **What `blockReply()` did with it** (`blocks.ts`). It stored `summary.slice(0, 12000 − appendix.length) + appendix`.
  The appendix was `"\n\n" + surfaceText(surface)` (+ other blocks), capped at 8,000 characters + "…".
- **Where the duplication comes from.** `surfaceText` renders every component in reading order, **prose included**
  (`presentation/text.ts`, `case "prose"`). So the stored text held the prose twice: first as the summary, then again
  inside the appendix.
- **When the cut happened.** The summary was cut with no marker as soon as `P + min(8002, P + D + …) > 12000`:
  - from about **3,998** characters of prose beside a large data appendix;
  - from about **6,000** characters with little data.

  The appendix was cut separately at 8,000 with "…".
- **Who saw what.**
  - The panel renders the surface block whole, because `message-blocks.tsx` hides the caption when a narrative is
    present. So the screen looked complete.
  - Every text consumer got the cut, duplicated text: copy (`MessageCopy` copies `message.content`), the model's next
    input (`modelHistory`, last 8 messages), and clients without the renderer.
- **`shownWithinLimit` did not catch it.** It bounds only `message`, which a narrative replaces.

### Lifecycle (traced)

| Stage | Before | After |
|---|---|---|
| Model proposal | `message` ≤ 3,998 (schema + server); `presentation` prose ≤ 2,000 per component, ≤ 48 components, ≤ 64 KiB | unchanged |
| Composition | `composedSurface` validates and marks `narrative` | unchanged |
| Citations | `applyCitations` resolves cite markers and expands quote markers in message and prose together | unchanged; runs again without prose only when the narrative is refused (below) |
| Stored text (`blockReply`) | joined prose (cut) + `surfaceText` (prose again + data, ≤ 8,000) | narrative text form in reading order: prose once and whole; data lines within ≤ 8,000 |
| Caption (`blockCaption`) | strips the appendix; unused for narratives | `""` for a new narrative message; old messages returned unchanged (unused by the panel either way) |
| Persistence (`persistence.ts`, DB `char_length ≤ 12000`) | ≤ 12,000 by construction | ≤ 12,000 by construction |
| History / model history | cut, duplicated prose | whole prose, once |
| Copy | cut, duplicated prose | whole prose, once, in the order of the screen |
| Recovery | blocks re-validated and shown | unchanged |
| Text-only consumers | cut text | whole prose with the data's text form |

### The canonical representation

The **surface block** is canonical. It is stored as JSONB, validated again when read, and is what the panel shows.
`message.content` is a derived text form for text consumers, so it should be the surface's own text form. Re-joining
the prose in front of that text form is the unnecessary duplication.

## 2. Alternatives compared

| | What | Verdict |
|---|---|---|
| A | Eliminate duplicated narrative from the generated text | **Adopted** (core). Removes the duplication; prose is said once, in reading order. |
| B | Bound the joined prose by an existing limit (e.g. `REPLY_SUMMARY_MAX` 3,998), with a contract repair | Rejected as primary. It would refuse answers the screen shows fine today (prose 4–6k with small data), and each refusal is an extra model call (a repair). It restricts instead of fixing the duplication. |
| C | Reconstruct the narrative from the stored structured data | **Adopted** as the mechanism. The text form is rebuilt from the surface (`surfaceLines`) with the same formatter the panel uses; nothing new is stored. |
| D | A minimal combination | **Chosen: A + C, plus a backstop.** The backstop uses the existing "refused surface" path when even the words alone cannot fit 12,000. |

Not done:
- Raising the 3,998 or 12,000 bounds, or any model output budget.
- Migrating or rewriting stored messages.
- Changing the protocol, schema or prompt.

## 3. Implementation

Commit `448fc91e`: "fix(assistant): store a composed narrative whole and once (P1.1)".

### `src/lib/presentation/text.ts`

- New `surfaceLines(surface)`: the surface's lines in reading order, uncut. Each line is tagged `narrative` when it is
  the model's words (prose, a section heading) or the partial-data notice, and `prose` for prose.
- `surfaceText` is now built from `surfaceLines`, with identical output (the existing presentation tests pass
  unchanged).

### `src/lib/business-assistant/blocks.ts`

- **`blockReply`.** When the stored blocks contain a narrative surface, the message is `narrativeReply(...)`:
  - **The surface's lines in reading order.** Prose is read as plain text, exactly as the summary was (`formattedCaption` → `richTextPlain`).
  - **Then every other block's text form,** such as sources, currency parts and search tables.
  - **Words are never cut.** Data lines share at most the old appendix budget (8,000), and never more than
    `12000 − 16 − words`. Metrics blocks (sources, currencies: at most 8 items) get room first.
  - **A part whose data does not fit stops at its first line that does not, marked "…".** The blocks still hold the
    full data.
  - **The summary argument is not stored beside a narrative.** The panel already shows the narrative in place of it.
    Its only caller (`finish`) passes the joined prose, which the narrative contains.
- **`narrativeFits(surface)`.** True when the words, each counted with a 2-character separator, fit
  `12000 − 16`. Counting the separators this way means the words also fit whole as a plain summary if
  `storableBlocks` drops the blocks (over 64 KiB).
- **`blockCaption`.**
  - A narrative message equal to its rebuilt text has no caption (`""`).
  - Any other content is returned as stored. This covers messages saved before this change.
  - Non-narrative paths are byte-identical.

### `src/lib/business-assistant/service.ts`

- **`finish()`.** After citations are applied, a narrative that does not fit is not shown, through the existing
  "refused surface" path:
  - the reply keeps its `message` (≤ 3,998 shown, always whole);
  - citations are resolved again for the message alone;
  - `assistant.presentation` records `rejected` with reason `narrative_too_long`.

  There is no repair and no extra model call. The fitting check runs after quote expansion, because customer quotes
  lengthen prose.
- **`composeReply`.** It now returns `{ surface, completed? }`. The single `assistant.presentation` event
  (`composed` / `declined` / `rejected`) is recorded once per answer. `composed` is recorded by `finish` once the
  narrative is known to fit. The reasons fit the event alphabet (`^[A-Za-z0-9_.:-]+$`, ≤ 80).

### `src/lib/agent-report/capabilities.ts`

One sentence in the Generative UI entry records:
- the former defect;
- the local fix;
- the new limit (`narrative_too_long`);
- that older messages are left as stored.

AGENTS.md requires this.

### Existing mechanisms reused

- `surfaceText`'s component renderer and formatter, the same one the panel uses.
- `formattedCaption` / `richTextPlain`, the same plain-text reading as before.
- `storableBlocks` (tenant check, 64 KiB), `REPLY_TEXT_MAX` and `APPENDIX` constants.
- The "rejected surface → message stays" fallback, and `assistant.presentation` telemetry.
- `applyCitations`.

## 4. Deterministic evidence (before → after)

Measured in `narrative-persistence.test.ts` against `legacyMessage`, a byte-for-byte replica of the previous
`blockReply` formula. Both use the same blocks; sources = 4 items.

| Fixture | Joined prose | Stored before | Prose whole before | Stored after | Prose whole after |
|---|---:|---:|:---:|---:|:---:|
| short, small data | 24 | 858 | yes (twice) | 832 | yes (once) |
| short, large data (60 rows) | 24 | 8,026 | yes (twice) | 7,820 | yes (once) |
| 3,998 prose, large data | 3,998 | 12,000 | yes | 11,793 | yes |
| ~6,000 prose, small data | 6,001 | 12,000 | **no (cut)** | 7,391 | yes |
| ~10,000 prose, large data | 10,003 | 12,000 | **no (cut)** | 11,922 | yes |

**Context impact.** The stored text is never longer than before for the same answer, so `modelHistory` input does not
grow. Most of the saving is the removed duplicate prose: for a short narrative, the prose length + 2. When prose was
cut before, the new text carries more prose and less repeated data, within the same 12,000 bound. No change in
request size, model calls, schema or prompt.

**End-to-end** (`generative-ui.integration.test.ts`, the real `planRequest` with a scripted model):
- The existing narrative case now stores the exact reading-order text: prose, table, prose, timeline, then sources.
- A 5-paragraph (~9,950 characters) Albanian Markdown narrative with a cite marker is stored with every paragraph
  whole, exactly once, ≤ 12,000, with the sources.
- A 7-paragraph (~13,900 characters) narrative is not shown. The reply is the message, and one `assistant.presentation`
  `rejected:narrative_too_long` event is recorded.

## 5. Regression coverage

New and changed tests:

**`narrative-persistence.test.ts` (10 tests)**
- Short and long narratives, multiple prose components.
- A large data appendix (60 rows), with source priority.
- **The exact bound:** 11,984 counted fits; 11,985 does not.
- Fallback without blocks.
- Headings and the partial-data notice kept.
- Markdown stored as plain text; Albanian, emoji, Japanese; customer quotation marks kept verbatim.
- History (`modelHistory`) and copy: the content holds each paragraph once; the panel renders the surface once.
- **Previously stored messages:** content untouched, caption unchanged, the panel still renders once. A text-only
  rebuild from the stored blocks equals the new text.
- **Non-narrative replies:** byte-identical to the old formula.
- Tenant isolation: a narrative for another business is not stored.
- Size measurement.

**`generative-ui.integration.test.ts`**
- One assertion updated: the old one pinned the duplicated "prose first" shape.
- Two new end-to-end cases (above).

**`analytical-completeness.characterization.test.ts`:** P1.2's characterization (4 tests).

Unchanged and passing:
- **Confirmation semantics:** `response-contract.test.ts` (long answer with a change prepares a ticket, executes nothing).
- **Billing and duplicate request handling:** `request-billing.test.ts`, `billing/assistant-reply`, the route tests.
- **Persistence:** `persistence-*.test.ts`.
- **Recovery:** `history.test.ts`.
- The presentation and lab suites.

| Check | Result |
|---|---|
| Focused (`business-assistant`, `presentation`, `lab`, components) before the change | 1 expected failure: the pinned old shape |
| Full `vitest run` (on `448fc91e`, before the P1.2 characterization file) | **611 files passed, 21 skipped; 4,850 passed**, 165 skipped, 42 todo |
| `tsc --noEmit` | clean |
| `eslint` | 0 errors, 17 warnings, none in a changed file |
| `depcruise --ignore-known` | 1 error `transcription.ts → openai`: the known worktree `node_modules` symlink artifact (integration doc §3) |
| `module-pairs` | fails `lib/integrations <-> lib/products`: known baseline, unchanged |
| `next build` | **passes** (env from the main checkout's `.env.local`, symlinked, git-ignored) |
| `aib:smoke` | not run (known failing since `f4e20eba`) |

## 6. Remaining limitations

- **Messages stored before this change keep their cut, duplicated content** for copy and model history. The panel was
  never affected. An optional read-time rebuild from stored blocks, via `blockReply("", blocks)` (tested equal), could
  repair copy and `modelHistory` without a migration. It is not done, to keep the change minimal.
- **`MAX_BLOCKS` = 4** (`parseBlocks` slices before filtering). A reply with search result blocks + surface +
  currency parts + sources can lose its last block (sources) in storage. This is pre-existing and unchanged.
- **The narrative's prose is bounded only at storage** (`narrative_too_long`, about 12,000 characters of words). It is
  not stated to the model. Such answers are expected to be very rare (6+ near-maximal paragraphs); the event makes
  them measurable. If they occur, the next step is stating the bound in the presentation contract, not raising it.
- **The text form's data lines may be cut** (marked "…") when the narrative is long. The blocks hold everything, and
  the panel shows everything.
- **Not verified with a real model:** how often composed prose exceeds 3,998 in production. Measure with
  `assistant.presentation` events after deploy.

## 7. Coordination

- **No overlap with Desktop's M1 files.** Not touched: `route.ts`, `stream-*`, `turn-timing.ts`, `request.ts`,
  `persistence.ts`, client streaming.
- **One shared file:** `src/lib/agent-report/capabilities.ts`, which Desktop's uncommitted M1 work in
  `.claude/worktrees/stream-m0` also modifies. This branch changes one sentence inside the Generative UI entry (line
  ~255). Expect a trivial textual merge at most.
- **Response contract, billing and timing are unchanged.** No new timing phase. `finish` stays untimed as before.
