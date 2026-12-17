# Progressive Verified Data: Stage 1 implementation specification

**Date:** 2026-12-17.
**Status:** implementation-ready, **not implemented**. Blocked by checkpoint C0 (§0).

**Decision record:** `full-progressive-response-rendering-feasibility.md` Part 3. Part 2 §A1–§A8 is the analysis it
refines; where this document differs from Part 2, this document wins.

**Evidence labels:**
- **VERIFIED**: read in code, or run in this session.
- **INFERRED**: follows from verified facts.
- **PROPOSAL**: what to build.

---

## 0. Checkpoint and baseline

| Item | State on 2026-12-17 |
|---|---|
| `main` | `153a0a13`. Since the research baseline `fd1d81fa` it gained only mobile and orders commits; no Assistant, presentation, streaming or AI file changed (VERIFIED) |
| Correctness work | `a7967864` on `fix/assistant-routing-correctness`, committed, **not in `main`** (VERIFIED `git merge-base --is-ancestor`) |
| What this spec was checked against | `a7967864` for the files it changes (`service.ts`, `readers.ts`, `persistence.ts`, `persistence-model.ts`), and `main` for everything else. Line numbers below are from `a7967864` unless noted |

**C0, the implementation gate.** Implementation starts only when all three hold:
1. `a7967864` (or its reviewed successor) has passed independent review.
2. It is integrated into `main`.
3. This spec has been re-verified against that `main`, using the list in §11.

Until then: no edit to any application file.

---

## 1. Scope

**In scope:**
1. **Live units.** During a streamed plan turn, each completed **analytics** reading that entered the turn's offer is
   sent once as a `data` event: a server-built, validated, display-only surface. The panel shows it as "read so far".
2. **Durable section.** Every answer under the switch (JSON or stream) stores, after its Sources, one closed section
   holding the analytics datasets the turn read but the answer does not show.

**Not in scope:**
- other readers (discovery, follow-up, experience: stage 2, after the correctness work is in production);
- operational-search tables;
- calculation and form datasets;
- text or token streaming;
- the title (deferred);
- F1–F4;
- the native app's code (`agjenti-mobile`).

**Nothing new in the intelligence path.** No model call, reader, classifier, database query, prompt, schema, budget or
migration. Stage 1 reuses:
- the analytics reader's datasets (`readers.ts:469` collectDatasets);
- `defaultComponent` (`composition.ts:183`);
- `readSurface` (`validate.ts:128`);
- the stored block mechanism (`blocks.ts`, `storableBlocks`);
- authentication and tenant checks (`route.ts:95` `requireBusinessAccess`, `readSurface` business check);
- persistence (`persistedTurn`, unchanged).

---

## 2. Evidence classes and invariants

### 2.1 Three classes, decided by structure, never by reading meaning
Each class is decided by identity (dataset ids and markers), so no phrase list or regex reads meaning (AGENTS.md):

| Class | Deterministic definition | Where the owner sees it |
|---|---|---|
| **Shown evidence** | datasets bound in the answer's final surface (`Object.keys(surface.data)`, the same set `currencyParts` uses, `service.ts:731–736`), and the currency parts the server added for them | inside the answer |
| **Cited sources** | records whose markers the shown text references (`citations.ts` `applyCitations`) | the Sources block ("Burimet") |
| **Read, not shown** | analytics datasets that entered the offer (their facts reached the model) and are not bound in the final surface | the closed section after Sources, and live while the turn runs |

The third class makes **no claim** about whether the model's prose relied on those facts. The model received them; the
code cannot know how it used them without reading meaning. The section's wording therefore states only what is
structurally true: **read during the request, not shown in the answer.** This is the same honesty as the existing
"Burimet e lexuara … jo të lidhura me fjali të veçanta" fallback (`citations.ts`).

### 2.2 Invariants
Each invariant must be pinned by a test (§8).

| # | Invariant |
|---|---|
| I1 | **The answer is unchanged.** With the switch on, the stored `content` (text) is byte-identical to the switch-off reply, and the stored blocks are the switch-off blocks, unchanged and in order, followed by at most one section block. The rich caption, tables, the composed surface, currency parts and Sources are the switch-off objects |
| I2 | **No model text.** The section contains no prose, no model-written heading or caption, and no citation numbers. Its heading is a fixed server UI string. Its components come only from `defaultComponent` |
| I3 | **Not support.** The section comes after Sources. Its heading says the data was read but is not shown in the answer. It never appears inside the composed surface, and it never adds a reference to Sources |
| I4 | **Identity.** A dataset appears at most once in a stored reply: in the answer or in the section (deduplicated by validated dataset id). A reading's currency parts are all in the section, or none of them are |
| I5 | **Never a silent drop.** The section is added only when the stored result keeps every switch-off block (`MAX_BLOCKS`, `MAX_BLOCKS_BYTES`). Otherwise the fallback (§3.4) applies, with a tracked reason |
| I6 | **Within today's limits.** `MAX_BLOCKS` = 4, `MAX_BLOCKS_BYTES` = 64 KiB, `REPLY_TEXT_MAX` = 12,000, surface `LIMITS` and `MAX_EVENT_BYTES` are unchanged |
| I7 | **Zero model-context growth.** The section is excluded from the stored text, so `modelHistory` (`persistence-model.ts:77`, which reads `content`) and copy (`panel.tsx:804`, `message.content`) are unchanged. Persisted growth is the section's JSON bytes only, measured |
| I8 | **Transport independent.** The same request answered as JSON or as a stream stores the same reply. `done.result` equals the JSON body (T-JSON-1) |
| I9 | **Answers only.** Only `clarify` replies get a section; blocks exist only there (`a7967864` `service.ts:703–705`). Plans, previews, forms, choices, tickets and confirmation controls are untouched. A live unit carries no control |
| I10 | **Tenant.** Every dataset's provenance names the request's business (`readSurface`, server). The panel validates again before it renders |
| I11 | **Coverage.** Provenance (`partial`, `evidence`, `generatedAt`, `timezone`) and labels come through unchanged. Live units and the section show the same partial-data notes as a bound card |
| I12 | **Stream guarantees** (M0 §3, §13). `begun` = durably recorded, exactly one terminal event, the JSON fallback, disconnect only stops writing, one charge per request (`consume_assistant_reply`), R1–R7 |

---

## 3. The durable section

### 3.1 Placement (refines Part 2 §A1.3)
The section is **its own stored surface block, appended last**: after any tables, the composed surface, currency parts
and Sources. It is not nested in the model's composed surface. This placement gives:
- **I1 holds by construction.** The model's surface stays the same object, so `narrativeFits`, the narrative
  replace-or-keep rule, citations and Sources need no change.
- **I3 holds visually.** The section is outside the answer, after its sources.
- **A clean fallback.** `parseBlocks` keeps blocks in order and cuts the last first. Because the section is last and is
  added only when it fits, it can never push out Sources.

### 3.2 Shape (PROPOSAL)
```ts
{ type: "surface", version: 2, root: "read_data",
  components: [
    { id: "read_data", type: "section", heading: READ_DATA_HEADING, collapsed: true, children: ["rd_1", "rd_2", …] },
    defaultComponent("rd_1", "<dataset id>", dataset), … ],
  data: { "<dataset id>": dataset, … } }   // no `narrative`, no `queries`
```

**Heading.** `READ_DATA_HEADING` (UI text, digit-free, ≤ 120 characters, in `messages.ts`). Proposed:
**"Të dhëna të lexuara gjatë kërkesës, që përgjigjja nuk i shfaq"**. The final wording is the owner's (B3).

**Shapes.** `scalar` → metric, `series` → line chart, `distribution` → status, `records` → table. Other shapes are never
included. `defaultComponent` adds no `adjust`, `sort`, `filter`, `queries`, form or calculator.

**Order.** Units in reader order. Within a unit, the reader's dataset order.

### 3.3 Rule (PROPOSAL). `withReadData(reply, planning)` in `read-data.ts`
It runs on the result of `formatOwnerReply` in `finish`, for a `clarify` reply, when `session.data.on`.
1. `answer` = the stored blocks of the switch-off reply. `bound` = the dataset ids of its surface blocks.
2. `units` = the turn's analytics readings that collected datasets (§5 hook 1 records them by kind, in order). A unit is
   the set of dataset ids one reading added.
3. Keep the units **none** of whose ids are in `bound`. A unit only **partly** bound is skipped and counted
   (`partial_unit`). `completeParts` makes it impossible for a composed surface, so this is a defensive case.
4. Keep only allowed shapes. If no unit remains, return `reply` unchanged.
5. Build the section (§3.2) and apply the fallback (§3.4).
6. Return `{ message: reply.message, blocks: [...answer, section] }`. The **`message` is never touched** (I1, I7).

### 3.4 Fallback ladder (explicit and tracked; never silent)

| Step | Check | On failure |
|---|---|---|
| F1 | `answer.length + 1 ≤ MAX_BLOCKS` (counting the rich caption `formatOwnerReply` kept) | **omit** the section; the reply equals switch-off; track `omitted:blocks` |
| F2 | `readSurface(section, businessId).ok` (components ≤ 48, depth, bytes, tenant) | drop units from the end and retry; if none remain, omit; track `omitted:invalid:<code>` or `trimmed:<n>` |
| F3 | `JSON bytes([...answer, section]) ≤ MAX_BLOCKS_BYTES` (because `storableBlocks` keeps **no** block past it, `blocks.ts:123–125`) | drop units from the end and retry; if none remain, omit; track `omitted:bytes` or `trimmed:<n>` |
| F4 | Parity self-check: `storableBlocks([...answer, section], businessId)` returns exactly `answer.length + 1` blocks and its first `answer.length` equal `answer` | omit; track `omitted:parity` |

**INFERRED fit.** In a typical analytics answer (caption? + surface + Sources = at most 3 blocks) F1 passes. It fails when
an operational product search added its one or two tables in the same turn. That case is rare, and the owner then sees
the answer exactly as today.

### 3.5 Text forms (PROPOSAL, `blocks.ts`)
- `READ_DATA_ROOT = "read_data"`.
- `isReadData(block)` = a surface block whose `root` is `READ_DATA_ROOT` and that has no `narrative` flag.
- `narrativeOf`, `textAppendix` (via `blockReply`), `narrativeReply` and `blockCaption` work on **answer blocks**:
  `blocks.filter(b => !isReadData(b))`. That keeps the stored text, the caption shown above the blocks, and the copied
  text exactly as switch-off (I1, I7).
- `composition.ts` refuses a **model** composition that uses the reserved id `read_data` (a new issue code
  `reserved_id`), so a model surface can never be mistaken for the section.

**A stored reply from before that change** whose model surface happened to use `read_data` as its root would only lose
its caption trimming: the panel shows the content text in full above the cards. That is a cosmetic, read-only effect.
Gate G1 includes a read-only count of such rows (§9).

### 3.6 Behaviour across surfaces (INFERRED from the code read; to be verified at G1)

| Where | Behaviour |
|---|---|
| Web panel, live | units in the progress bubble ("Të dhëna të lexuara deri tani"). On `done` the same update clears them and renders the stored answer with the closed section last. No blank frame (one `setMessages` and `setProvisional([])` batch) |
| Web panel, refresh or history | identical: the blocks come from the store (`parseBlocks`); `<details>` closed (`presentation-surface.tsx:363`) |
| Web, 375 px | one closed row after Sources; opening it shows the same cards as a bound card |
| Copy | `message.content`: the answer only, unchanged. The section is not copied (I7). That is intended: it is not the answer |
| Native app (`agjenti-mobile`) | it renders `message.content` as plain text (`assistant.tsx:84`) and ignores `blocks` (VERIFIED). The section is **invisible** there, and the answer is unchanged |
| Recovery (interrupted, incompatible, resend) | the panel re-reads the history, so the stored reply with its section, identical to a live `done`. A recovered resend returns the stored reply. Live units are cleared on every one of these ends |
| Model history (next turns) | unchanged: `content` only (I7) |

---

## 4. Contract amendment (final text, to append to `progressive-streaming-m0-contract.md` as §14 when signed)

> ## 14. Amendment 2: verified data before the terminal event (signed: ____ date: ____)
>
> **14.1 Scope.** Protocol **v1** gains one pre-terminal event type, `data`. **The protocol version does not change and
> must never be raised for this event.** A v1 client ignores unknown event types. A payload with `v > 1` makes it stop
> and recover from the history (verified 2026-12-17, §4.1 of the Stage 1 spec).
>
> **14.2 Replaces the §3 bullet "Nothing private or actionable before the end"** with:
> Before the terminal event the server sends only:
> - (a) `ready` and `status` events built from codes;
> - (b) `data` events, each carrying one server-built, schema-validated, display-only surface of datasets that an
>   allowlisted reader of this turn returned and whose facts reached the model.
>
> Nothing else is sent before the terminal event. Still only inside `done.result`: messages and any other model output
> (prose, headings, captions, choices), conclusions, citation numbers, tokens, forms, calculations, previews, tickets,
> signed queries or descriptors, actions and their controls, reader arguments, prompts and reasoning.
>
> **14.3 Payload.** `data: {"v":1,"unit":U,"surface":S}`.
> - **`U`** is the sorted dataset ids of one reading, joined by `,`, at most 8.
> - **`S`** is a v2 surface with these properties:
>   - root `read_unit`, one vertical `stack`, and children made only by `defaultComponent` from the
>     unit's datasets;
>   - no `narrative`, `queries`, `prose`, `section`, `heading`, `adjust`, `sort`, `filter`, `calculator`, `form` or
>     `figure`;
>   - `readSurface(S, businessId)` ok.
> - **Size.** The encoded event is at most 64 KiB, with at most 8 units per turn.
> - **A unit that fails** is not sent and is counted.
>
> **14.4 When.** All of these must hold:
> - after `begun` and before the terminal event (the writer refuses later writes);
> - only on a response the data switch admits (separate variable, fails closed), for a business with composed answers
>   on;
> - only after the reading returned and its datasets entered the offer;
> - never for a recovered resend, a refused begin, `confirm`, or Stop.
>
> **14.5 What a unit is.** A unit is final for its own query: datasets are append-only, so its values cannot change
> within the turn. It is **not the answer**, not a conclusion and not evidence of the answer. It authorizes nothing.
> Every currency part of its reading travels together. Provenance and coverage notes are unchanged. Tenant is checked by
> the server and checked again by the client.
>
> **14.6 Unchanged.** Everything §3 and §13 guarantee:
> - D1;
> - one terminal event;
> - `done` = the JSON body;
> - the JSON fallback;
> - disconnect only stops writing;
> - the history is the truth after any break;
> - one charge;
> - R1–R7 (the sink travels on `access.session`; `src/lib/ai/**` is untouched).
>
> A unit is never stored as such. What the answer keeps is decided by the server in `finish`: the durable section, the
> same for JSON and stream.
>
> **14.7 Client duties:**
> - deduplicate by `U`;
> - re-validate before rendering;
> - present a unit as "read so far", never as the answer;
> - clear every unit on the terminal event, `interrupted`, `incompatible`, Stop and a new request;
> - never send a request because of a unit;
> - handle `data` explicitly in every switch over decoded events.

### 4.1 Backward compatibility, run against today's client (VERIFIED 2026-12-17)
Method:
- A scratch vitest outside the repo ran `createStreamDecoder` and `readAnswer` from `main`'s code on synthetic
  streams.
- The client streaming files are identical in `main` and `fd1d81fa`.
- No repository file was changed.

| Case | Today's client | Result |
|---|---|---|
| `data` between statuses and `done` | ignored, counted `ignored`; progress shows only `ready`, `begun`; answer = `done` | ✅ |
| two `data` events | both ignored, `malformed` = 0 | ✅ |
| malformed `data` (bad JSON) | counted `malformed`, skipped; answer = `done` | ✅ |
| duplicate event id | dropped, `duplicate` = 1 | ✅ |
| stream ends after `data`, no terminal | `interrupted`, `begun: true`, so the history is re-read | ✅ |
| `data` after `done` | not delivered, `afterTerminal` = 1 | ✅ |
| `data` with `v: 2` | the **whole answer** becomes `incompatible` | ⚠️ never use `v > 1` (14.1) |

**Hazard for the new client (VERIFIED, `stream-reader.ts:58–62`).** `readAnswer`'s loop treats any decoded event that is
not `ready`, `status` or `done` as a terminal **error**. Today that is unreachable because the decoder drops unknown
types. Once the decoder knows `data`, `readAnswer` **must** handle it before the `else` branch, or a unit would end the
answer as an error. A test pins it (§8).

**Old browser tabs.** A panel loaded before the deploy keeps the old decoder: it ignores units and shows the stored
section after `done`. That is the first row of the table above. Safe.

---

## 5. Exact changes (PROPOSAL)

### 5.1 New files

| File | Content |
|---|---|
| `src/lib/business-assistant/read-data.ts` | Pure, imports `presentation/*` and types only.<br>`READ_DATA_READERS = ["analytics"]`, `READ_DATA_SHAPES`.<br>`readUnit(ids, datasets, businessId): { unit, surface } \| { dropped: code }`.<br>`withReadData(reply, input): { reply, outcome }` (§3.3–3.4), where `outcome` is codes and numbers for tracking: `units`, `datasets`, `bytes`, `omitted` or `trimmed` |
| `src/lib/business-assistant/read-data.test.ts` | §8.1 |

### 5.2 Changed files, not overlapping the correctness work (can be prepared first, in a branch, after C0)

| File | Change |
|---|---|
| `stream-protocol.ts` | `DataEvent { type: "data"; unit; surface }` in `StreamEvent`; `payload`; `read("data")` (shape check: `unit` string matching the key pattern, `surface` object; full validation is the panel's); `StreamWriter.data(unit, surface)`, refused after the terminal event and above `MAX_DATA_EVENT_BYTES = 65536`; `counts.dataDropped` |
| `stream.fixture.ts`, `stream-protocol.test.ts` | `FORBIDDEN_IN_DATA` (component types and fields of 14.3); the R5 test also covers `data`: no `TERMINAL_ONLY_KEYS` and no forbidden types |
| `stream-response.ts` | the `run` callback receives `emit(unit, surface)` (writer.data; a no-op before `open` or after `settle`); the timing line gains `stream: { firstStatusMs, firstDataMs, units, dataDropped }` |
| `stream-policy.ts` | `dataRollout(process.env.ASSISTANT_STREAM_DATA)`: `off`, `admins` or `on`, fails closed, the same parser shape as `streamRollout` (`:16–19`) |
| `ticket.ts` | `Access.session` gains `data?: { on: boolean; kinds: string[]; emit?: (unit: string, surface: Surface) => void }` |
| `src/app/api/business-assistant/route.ts` | sets `session.data.on` from the switch and the admin flag (`membership.admin`) on **both** paths (`:109`); sets `emit` only inside `answerAsStream` (`:124–126`) |
| `blocks.ts` | `READ_DATA_ROOT`, `isReadData`, answer-block filtering (§3.5) |
| `presentation/composition.ts` | issue `reserved_id` for a model component id `read_data` or `read_unit` |
| `src/components/business-assistant/stream-reader.ts` | `readAnswer(response, onProgress, onData?)`: an explicit `data` branch before the `else` |
| `panel.tsx` | `provisional` state (`Map<unit, Surface>`); `readStoredSurface` before adding; cleared wherever `setProgress(null)` runs (`:369`, `:379`, `:476`) and at settle; rendered in the `.chat-typing` bubble with `PresentationSurface` under `READ_SO_FAR` |
| `messages.ts` (UI text) | `READ_SO_FAR`, `READ_DATA_HEADING` |
| `assistant-workspace.css` | one rule for the provisional list (`--ui-*` tokens, no new colours) |
| `src/lib/tracking/capabilities.ts` | `assistant.read_data` (points `shown`, `sectioned`, `omitted`; `emittedBy` service and route); `assistant.stream` gains `durationMs` |
| `docs/research/progressive-streaming-m0-contract.md` | §14 as signed |

### 5.3 Changed files that overlap the correctness work (land last, after C0)

| File | Change |
|---|---|
| `service.ts` `runSearch` (`a7967864:912`) | **Hook 1.** Around the `runReader` call: `const before = new Set(Object.keys(planning.readers.datasets))`. After it, for kind `analytics`, record the added ids as a unit in `planning.readData` (ordered). If `access.session?.data?.emit`, emit `readUnit(...)` inside `try/catch`, without awaiting |
| `service.ts` `finish` (`a7967864:660`, the `formatOwnerReply` call at `:704`) | **Hook 2.** Wrap the `formatOwnerReply(...)` result of a `clarify` reply: `session.data?.on ? withReadData(reply, …).reply : reply`, then track the outcome |
| `src/lib/agent-report/capabilities.ts` | correct the stale streaming line (`:314`, still "fikur"; production is `on`) and describe stage 1. `a7967864` edits this file too: textual merge |

### 5.4 Not touched
- `readers.ts`, `reader-datasets.ts`, `persistence.ts`, `persistence-model.ts`;
- `src/lib/ai/**`, prompts, schemas, budgets;
- billing, migrations, the Stop protocol;
- the native app.

---

## 6. Switch

| Variable | Values | Default | Read |
|---|---|---|---|
| `ASSISTANT_STREAM` | unchanged (`on` in production, per the deployment workstream) | — | unchanged |
| `ASSISTANT_STREAM_DATA` | `off` / `admins` / `on`; anything else is `off` | **off** (unset) | per request |

**Admitted** means all of these hold:
- the switch admits the user (admins: `membership.admin`);
- the business has composed answers on (`planning.surfaces`);
- the reply is `clarify`.

**What depends on transport.** Live units additionally need a streamed response. The durable section does **not**
depend on transport (I8).

**Turning it off** restores today's behaviour for new turns. Stored sections stay readable: they are ordinary surface
blocks.

---

## 7. Measurement

| # | Quantity | Source | Status today |
|---|---|---|---|
| M1 | Time to first status | server: `stream.firstStatusMs` in `[assistant.timing]` (new field); browser: DevTools EventStream, at gates | not measured |
| M2 | Time to first verified data | server: `stream.firstDataMs`, and `assistant.read_data shown` `durationMs` (persisted, survives redeploys); browser: DevTools, at gates | **estimated** 23–41% of turn time on 4 of 9 sampled turns (Part 2 §A6.1) |
| M3 | Time to first meaningful content | `min(firstDataMs, done)`: data units or the answer; statuses do not count | derived |
| M4 | Total completion | `totalMs` (existing); `assistant.stream` `durationMs` (new, persisted) | measured (13 turns) |
| M5 | Model calls and tokens | `[assistant.planning]` (`modelStarted`, tokens) and the AI usage records; **stage 1 must not change them** | measured |
| M6 | Persisted history growth | `assistant.read_data sectioned` reason `units:<n>:bytes:<b>` (JSON bytes added to `assistant_messages.blocks`) | new |
| M7 | Model-context growth | **0 by construction** (I7). Pinned by a test (`content` on = off). Watched on the follow-up-turn input tokens in `[assistant.planning]`, against switch-off turns | new |
| M8 | Reconciliation and recovery | gate checks (§9 G2): reload = live; interrupted → history shows the section; recovered resend identical; one charge | gate |

**No continuous browser telemetry.** Browser numbers come only from manual gate measurements.

**Improvements stay estimates** until G2 replaces them with measured `firstDataMs` / `totalMs` from real turns.

---

## 8. Tests

### 8.1 `read-data.test.ts`
- units only for ids added by the read;
- all currency parts in one unit;
- non-allowlisted reader kinds and shapes ignored;
- a dataset of another business refused;
- no `queries`, `adjust` or controls in any output.
- `withReadData`:
  - no section when every eligible dataset is bound;
  - a partly bound unit is skipped (`partial_unit`);
  - the section holds only unbound ids, in reader order, each once;
  - **`message` identical**, and the answer blocks identical and in order;
  - F1 omits at 4 blocks (including a rich caption) and the reply equals switch-off;
  - F2 and F3 trim from the end, then omit;
  - F4 parity;
  - the outcome codes stay within the event alphabet (≤ 80).

### 8.2 `blocks.test.ts` and `narrative-persistence.test.ts`
- `blockReply`, `narrativeReply` and `blockCaption` give the **same text** with and without a trailing section (narrative
  and non-narrative replies, the shortened notice);
- `parseBlocks` keeps the section as the last block;
- `storableBlocks` with the section ≤ 64 KiB;
- `modelHistory` content is unchanged.

### 8.3 Composition
A model composition with id `read_data` or `read_unit` is rejected with `reserved_id`.

### 8.4 Protocol (`stream-protocol.test.ts`)
- encode and decode `data`;
- the writer refuses it after the terminal event and above 64 KiB;
- R5 covers `data` (terminal-only keys, forbidden types);
- **old decoder** (a copy of today's `read` switch, kept as a fixture): ignores `data`, completes;
- malformed, duplicate and after-terminal cases as in §4.1;
- `v` is always 1.

### 8.5 `stream-reader.test.ts`
- `data` goes to `onData`, never ends the answer;
- without `onData`, it is ignored;
- interrupted after units gives `begun: true`.

### 8.6 Route and service
- units only after `begun`;
- none for a recovered resend or 409, `confirm`, Stop, surfaces off, the switch off, or not admitted;
- an `emit` that throws never affects the turn;
- **the JSON and streamed responses to the same turn store equal replies** (T-JSON-1 extended);
- `done` equals the JSON body;
- one timing line with `stream.*`;
- one charge;
- T-ALS-1/3 and `stream-lifecycle.test.ts` unchanged;
- the planner characterization snapshot and the analytical-completeness fixtures unchanged with the switch off **and**
  on (the planner input never contains the section).

### 8.7 Panel
- units shown, deduplicated by `unit`, invalid ones dropped;
- cleared on `done`, `error`, `interrupted`, `incompatible`, Stop, unmount and a new request;
- the stored answer shows the section closed and last;
- copy gives `content`;
- visual check at 1280 px and 375 px.

---

## 9. Acceptance gates

| Gate | Pass when |
|---|---|
| **C0** | `a7967864` reviewed and in `main`; §11 re-verification done; this spec updated if anything moved |
| **G0 · local** | all §8 tests and the full suite pass; typecheck; lint; `npm run build` |
| **G1 · pre-production** | owner signs §14; owner approves the heading (B3); a read-only count of stored surfaces with root `read_data` (expected 0); a local panel walkthrough: live units, done, refresh, copy, 375 px, interrupted, Stop |
| **G2 · production, `ASSISTANT_STREAM_DATA=admins`** | on at least 5 real multi-read analytics turns: M1–M4 recorded (server and DevTools); `firstDataMs` < `totalMs`, with the gain reported as measured; M5 unchanged against comparable switch-off turns; M6 bytes recorded; reload equals live; one interrupted turn recovers with the section; one charge per turn; `omitted` and `trimmed` rare and explained |
| **G3 · `on`** | after G2 plus about two weeks: no rise in `assistant.presentation` rejected or declined; M6 within expectations; no owner confusion about the section (owner review); M7 follow-up input tokens unchanged |

**Rollback.** Set `ASSISTANT_STREAM_DATA=off` (runtime variable, restart). Stored sections stay valid blocks.

---

## 10. Blockers and decisions

| # | Type | Item | Owner |
|---|---|---|---|
| B1 | **Blocker** | C0: review and integration of `a7967864`, then §11 re-verification | Desktop workstream / owner |
| B2 | Decision | Sign the §14 amendment text (§4) | owner |
| B3 | Decision | The section heading wording (proposed in §3.2) and the live label `READ_SO_FAR` | owner |
| B4 | Decision | **I7: the section is excluded from the stored text.** This keeps model context, copy and the native app unchanged, but it is the one stored block whose text is not in `content`. The alternative (include it) grows the next turns' model context and puts unused data where the model reads it as its own earlier answer. Recommended: exclude | owner |
| B5 | Decision | The native app does not show the section (it renders text only). Accept for stage 1, or plan native rendering of blocks separately | owner |
| B6 | Decision | Fallback F1 omits the section when an operational search filled the block budget. Accept, rather than raising `MAX_BLOCKS` (which would change a storage limit) | owner |
| B7 | Coordination | `src/lib/agent-report/capabilities.ts` is edited by both workstreams: textual merge | implementer |

### 10.1 Pre-existing finding (not caused by this work, not fixed here)
`parseBlocks` cuts to `MAX_BLOCKS` before filtering (`blocks.ts:110–116`). Today a `clarify` reply can already assemble
5 blocks: rich caption, 2 product-search tables, surface and Sources. Then:
- **Sources is silently dropped** from the stored reply;
- or `formatOwnerReply` drops the rich caption (`format-reply.ts`, `blocks.length === reply.blocks.length + 1`).

INFERRED from the code; frequency unknown. Stage 1 never makes it worse (F1). It should be a separate correctness item.

---

## 11. Re-verification list for C0
At integration, re-check each against the integrated `main`:
1. `runSearch`: the `runReader` call site and the `planning.readers.datasets` append; `collectDatasets` still only when
   facts reached the model.
2. `finish`: the `formatOwnerReply` call and its block list; whether `currencyParts` or the narrative rule moved.
3. `askModel`: whether the offer (`planning.readers.datasets` when `surfaces`) is unchanged.
4. `modelHistory`: still `content` only, still 8 messages × 12,000.
5. The analytics reader's dataset shapes and `readings` ids.
6. `persistence.ts`: the stored blocks path unchanged (`storableBlocks`).
7. The client streaming files unchanged since §4.1, or §4.1 re-run.
8. Re-run §4.1's compatibility cases against the integrated code.
