# Progressive Verified Data: Stage 1 implementation specification

**Date:** 2026-12-17.
**Status:** approved (owner, 2026-12-17, B2–B6). C0 passed on `a72e2604` (§0.1). **Implemented** on the local branch
`feat/progressive-verified-data`, not pushed, switch default off; the record is §13. The owner's final clarifications
are resolved in §12, and the implementation's resolutions in §13.2; both win over earlier sections where they differ.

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

### 0.1 C0 result (VERIFIED 2026-12-17, independently re-run)
- **Integrated `main`: `a72e2604`**, the merge of `fix/assistant-routing-correctness`. It contains `a7967864`, `395f342c`,
  `5c228759` and `153a0a13`. At the time of the check, `main` = `origin/main`, and the working tree was clean. After the
  check the owner added `b4dbf070`, a manual validation document with no code. The branch is rebased onto it, so the code
  baseline is still `a72e2604`.
- Since `fd1d81fa`, only `persistence-model.ts`, `persistence.ts`, `reader-datasets.ts`, `readers.ts` and `service.ts`
  changed among the files this spec touches or relies on.

| §11 check | Result on `a72e2604` |
|---|---|
| 1 Reader hook | `runSearch` `service.ts:912`; `runReader` :939; `resultBlocks` :948; `collectDatasets` only when `fitted.facts.length` (`readers.ts:469`) |
| 2 `finish` order | `finish` :660; `narrativeFits` :688; `formatOwnerReply` :704–705; `currencyParts` :731. The section can go after all of them |
| 3 Model inputs | `askModel` offers datasets at :542–546 and sends `data: context` whole at :557. Stage 1 adds nothing to either |
| 4 History | `modelHistory` `persistence-model.ts:104–107` reads `content` only; semantics unchanged |
| 5 Shapes and discovery | Analytics produces scalar (8), records (4), distribution (5) and series (3) only. In the final discovery correction, `finding*_support` became a scalar with "· klientë që e mbështesin[, të paktën]", `partial` for a lower bound, and `ai_interpretation`. Discovery stays outside the allowlist |
| 6 Persistence | `persistence.ts:192` stores `storableBlocks(data.blocks, access.businessId)`, and stores `data.message` as given |
| 7 Client and protocol | `stream-reader.ts`, `panel.tsx`, `message-blocks.tsx`, `blocks.ts`, `format-reply.ts`, `citations.ts`, `presentation/` and the route are unchanged since `fd1d81fa` |
| 8 Old client | The scratch compatibility test passes 7/7 against `main`'s client, run again after implementation |

All eight hold. No invariant conflicts with the integrated code.

---

## 1. Scope

**In scope:**
1. **Live units.** During a streamed plan turn, each completed **analytics** reading whose datasets the server collected (§12.1) is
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
| **Read, not shown** | analytics datasets **collected** this turn that the answer's final surface does not bind. In a `clarify` reply every collected dataset was provably included in the model request that produced the answer (§12.1) | the closed section after Sources, and live while the turn runs |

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
| I4 | **Identity.** A reading appears at most once in a stored reply: in the answer (bound in its surface, or listed whole in its currency block "Vlerat sipas monedhës") or in the section, by dataset id, never by label or value. A reading's currency parts are all in the section, or none of them are (§14, F1) |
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

**Heading (owner decision B3).** `READ_DATA_HEADING` = **"Të dhëna shtesë të lexuara"**, English **"Additional data read"**.
- It is UI text, digit-free and ≤ 120 characters, kept in the panel's existing UI text module.
- ~~An explanation line in the surface footer, selected by position.~~ **Dropped in implementation (§13.2 A).**
  Position cannot tell this section from a legitimate trailing surface. The heading inside the stored block carries
  the label.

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

**As implemented,** the tracking codes above are recorded as unit dispositions `not_retained:<blocks|bytes|invalid|parity>`
(§12.3) and summed in the `assistant.read_data` reason (§12.6); there is no separate `omitted:` or `trimmed:` code.

**INFERRED fit.** In a typical analytics answer (caption? + surface + Sources = at most 3 blocks) F1 passes. It fails when
an operational product search added its one or two tables in the same turn. That case is rare, and the owner then sees
the answer exactly as today.

### 3.5 Text forms (PROPOSAL, `blocks.ts`)
- `READ_DATA_ROOT = "read_data"`.
- `isReadData(block)` = a surface block whose `root` is `READ_DATA_ROOT` and that has no `narrative` flag.
- `narrativeOf`, `textAppendix` (via `blockReply`), `narrativeReply` and `blockCaption` work on **answer blocks**:
  `blocks.filter(b => !isReadData(b))`. That keeps the stored text, the caption shown above the blocks, and the copied
  text exactly as switch-off (I1, I7).
- **Superseded by §12.2:** no reserved id. The section is identified by position (the trailing non-narrative surface after the answer's blocks) only where the caption is derived. `composition.ts` and the planner contract are unchanged.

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
>   allowlisted reader of this turn returned and the server collected (its result fitted into the turn's evidence). A unit
>   claims only that it was read. It makes no claim that a model request has included it or that the answer uses it.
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
> - only after the reader returned and its datasets were collected;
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
| `stream-response.ts` | the `run` callback receives `emit(unit, surface)` (writer.data; a no-op before `open` or after `settle`); the timing line gains `stream: { firstStatusMs, firstDataMs, units, dataDropped }` (**superseded**: the implemented names are in §12.6) |
| `stream-policy.ts` | `dataRollout(process.env.ASSISTANT_STREAM_DATA)`: `off`, `admins` or `on`, fails closed, the same parser shape as `streamRollout` (`:16–19`) |
| `ticket.ts` | `Access.session` gains `data?: { on: boolean; kinds: string[]; emit?: (unit: string, surface: Surface) => void }` |
| `src/app/api/business-assistant/route.ts` | sets `session.data.on` from the switch and the admin flag (`membership.admin`) on **both** paths (`:109`); sets `emit` only inside `answerAsStream` (`:124–126`) |
| `blocks.ts` | `READ_DATA_ROOT`, `isReadData`, answer-block filtering (§3.5) |
| `src/components/business-assistant/stream-reader.ts` | `readAnswer(response, onProgress, onData?)`: an explicit `data` branch before the `else` |
| `panel.tsx` | `provisional` state (`Map<unit, Surface>`); `readStoredSurface` before adding (shape, limits, one owning business: the browser cannot check *which* business, exactly as for stored blocks today; the server checks it); cleared wherever `setProgress(null)` runs (`:369`, `:379`, `:476`) and at settle; rendered in the `.chat-typing` bubble with `PresentationSurface` under `READ_SO_FAR` |
| panel UI text | `READ_SO_FAR` = "Të dhënat e lexuara deri tani"; `READ_DATA_HEADING` = "Të dhëna shtesë të lexuara" / "Additional data read" (by request language, because stored text is not translated at render). The footer line was dropped (§13.2 A) |
| `assistant-workspace.css` | one rule for the provisional list (`--ui-*` tokens, no new colours) |
| `src/lib/tracking/capabilities.ts` | `assistant.read_data` (proposed points `shown`, `sectioned`, `omitted`; **implemented** as `streamed`, `sectioned`, `not_sectioned`, §12.6); `emittedBy` service and route |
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
| M1 | Time to first status | server: top-level `firstStatusMs` in `[assistant.timing]` (streams only; the moment the stream opens with its first status); browser: DevTools EventStream, at gates | not measured |
| M2 | Time to first verified data | server: `data.firstEnqueuedMs` in `[assistant.timing]`, and the `assistant.read_data` `streamed` event's `durationMs` (the same value, persisted, survives redeploys); server emission, never browser receipt; browser: DevTools, at gates | **estimated** 23–41% of turn time on 4 of 9 sampled turns (Part 2 §A6.1) |
| M3 | Time to first meaningful content | `min(data.firstEnqueuedMs, totalMs)`: data units or the answer; statuses do not count | derived |
| M4 | Total completion | `totalMs` (existing); `assistant.stream` `durationMs` (new, persisted) | measured (13 turns) |
| M5 | Model calls and tokens | `[assistant.planning]` (`modelStarted`, tokens) and the AI usage records; **stage 1 must not change them** | measured |
| M6 | Persisted history growth | `assistant.read_data` `sectioned` / `not_sectioned` reason `b:<n>:s:<n>:nr:<n>:bytes:<b>[:<codes>]` (`bytes` = JSON bytes added to `assistant_messages.blocks`) | new |
| M7 | Model-context growth | **0 by construction** (I7). Pinned by a test (`content` on = off). Watched on the follow-up-turn input tokens in `[assistant.planning]`, against switch-off turns | new |
| M8 | Reconciliation and recovery | gate checks (§9 G2): reload = live; interrupted → history shows the section; recovered resend identical; one charge | gate |

**No continuous browser telemetry.** Browser numbers come only from manual gate measurements.

**Improvements stay estimates** until G2 replaces them with measured `data.firstEnqueuedMs` / `totalMs` from real turns.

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

### 8.3 Composition (unchanged behaviour, §12.2)
- A model composition using the ids `read_data` or `read_unit` is accepted exactly as today.
- The planner characterization snapshot is byte-identical with the switch off.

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
- one timing line with `stream`, `firstStatusMs` and `data` (§12.6);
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
| **G1 · pre-production** | §14 signed (B2 approved in principle); headings per B3; a local panel walkthrough: live units, done, refresh, copy, 375 px, interrupted, Stop |
| **G2 · production, `ASSISTANT_STREAM_DATA=admins`** | on at least 5 real multi-read analytics turns: M1–M4 recorded (server and DevTools); `data.firstEnqueuedMs` < `totalMs`, with the gain reported as measured; M5 unchanged against comparable switch-off turns; M6 bytes recorded; reload equals live; one interrupted turn recovers with the section; one charge per turn; `not_retained:*` reasons rare and explained |
| **G3 · `on`** | after G2 plus about two weeks: no rise in `assistant.presentation` rejected or declined; M6 within expectations; no owner confusion about the section (owner review); M7 follow-up input tokens unchanged |

**Rollback.** Set `ASSISTANT_STREAM_DATA=off` (runtime variable, restart). Stored sections stay valid blocks.

---

## 10. Blockers and decisions

| # | Type | Item | Owner |
|---|---|---|---|
| B1 | **Blocker** | C0: review and integration of `a7967864`, then §11 re-verification | Desktop workstream / owner |
| B2 | **Decided** | §14 approved, subject to §12 (wording now structural) | owner, 2026-12-17 |
| B3 | **Decided** | "Të dhëna shtesë të lexuara" / "Të dhënat e lexuara deri tani" | owner, 2026-12-17 |
| B4 | **Decided (approved)** | **I7: the section is excluded from the stored text.** This keeps model context, copy and the native app unchanged, but it is the one stored block whose text is not in `content`. The alternative (include it) grows the next turns' model context and puts unused data where the model reads it as its own earlier answer. Recommended: exclude | owner |
| B5 | **Decided (approved)** | The native app does not show the section (it renders text only). Accept for stage 1, or plan native rendering of blocks separately | owner |
| B6 | **Decided (approved)** | Fallback F1 omits the section when an operational search filled the block budget. Accept, rather than raising `MAX_BLOCKS` (which would change a storage limit) | owner |
| B7 | Coordination | `src/lib/agent-report/capabilities.ts` is edited by both workstreams: textual merge | implementer |
| B8 | **Coordination (open)** | The correctness branch's review handoff (`assistant-routing-correctness-review-handoff.md` §11, requirement 3, written against Part 2) says "the stored reply keeps only the evidence used". The owner has since approved storing the read-not-shown section (B3–B6). The handoff text should be aligned by its author. The section is placed after Sources, labelled as read and not shown, carries no citation numbers, and is absent from text, history and copy, so it is never presented as the answer's evidence | Desktop workstream / owner |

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
   datasets are collected (`fitted.facts.length`), and the context and offer that `askModel` sends.
2. `finish`: the `formatOwnerReply` call and its block list; whether `currencyParts` or the narrative rule moved.
3. `askModel`: whether the offer (`planning.readers.datasets` when `surfaces`) is unchanged.
4. `modelHistory`: still `content` only, still 8 messages × 12,000.
5. The analytics reader's dataset shapes and `readings` ids.
6. `persistence.ts`: the stored blocks path unchanged (`storableBlocks`).
7. The client streaming files unchanged since §4.1, or §4.1 re-run.
8. Re-run §4.1's compatibility cases against the integrated code.

---

## 12. Final clarifications (owner, 2026-12-17, third round)

**State of C0 on this date:** not met.
- `fix/assistant-routing-correctness` holds `a7967864` and a review handoff commit `395f342c`, plus uncommitted changes
  to `reader-datasets.ts`, `reader-contracts.ts`, `persistence-model.ts` and the tests: the discovery lower-bound
  correction.
- None of this is in `main` (`153a0a13`).
- **No application code was written.** The answers below are checked against that worktree's current files, read only.

### 12.1 Collected, offered and sent (structural, VERIFIED)

| Term | Where it is decided | What it establishes |
|---|---|---|
| **Collected** | `runReader` (`readers.ts:469`): `collectDatasets` runs only when `fit` kept at least one fact (`fitted.facts.length`), and the reading is appended to `planning.context.searchResult` / `earlierSearchResults` by `runSearch` | the dataset belongs to a reading whose facts are in the turn's planning context |
| **Offered** | `askModel` (`service.ts:543–545` in the correctness worktree): `planning.offered = keys(planning.readers.datasets)` when surfaces are on, sent as `presentation.datasets` | listed to the planner as composable in **that** request |
| **Sent** | the same `askModel` call sends `data: context` whole, including every earlier search result (no trimming at this point), after `planning.modelStarted++` | a model request **was started** with the facts and the offer. Not that the model read, weighed or used them |

**Rule for a `clarify` reply.**
- `finish` builds blocks only under `reply && proposal.action === "clarify"`, and every caller of `finish` runs on the
  proposal returned by the **latest** model request.
- `runSearch` always returns `RETRY` before that request.
- So every dataset collected in such a turn was **sent and offered** in the request that produced the answer. This is
  structurally established, and the implementation asserts it: each unit records `planning.modelStarted` when it is
  collected; `withReadData` requires `collectedAt < planning.modelStarted` and otherwise omits the unit
  (`omitted:unsent`, expected never).

**Last-reader and exhausted-attempt cases (VERIFIED, `planAttempts`, 5 attempts).**
- A search proposed on the last attempt is still run (`runSearch` checks only `MAX_SEARCHES`). Its datasets are
  collected, and a live unit may be sent, but **no later model request starts**.
- `planRequest` then returns its fixed fallback message **without `finish`**, so no section is stored.
- The same applies when the provider fails after a read (terminal `error`).
- These units are reconciled as `not_retained:not_answer` or `not_retained:error` (§12.3).

**Wording.**
- Live units and the contract claim only **"read"**.
- The durable section claims only **"read, not shown in the main answer"**.
- Nothing says the model used the data.

### 12.2 Reserved identifiers: none (supersedes §3.5's `reserved_id`)
A reserved id would change switch-off behaviour: a model surface using it would be rejected. A rejected composition does
not cause a planner repair (`composeReply` returns null; the reply keeps its text). It would, however, change what the
owner sees, and the planner contract would gain a rule. Instead:
- **Writing.** `withReadData` runs **after** `formatOwnerReply`, so the stored `message` is computed without the section.
  No identification is needed.
- **Reading.** The only consumer that re-derives text from stored blocks is `blockCaption`, called from
  `message-blocks.tsx:34`. Verified by a search for `blockCaption`, `blockReply`, `storableBlocks` and
  `formatOwnerReply` outside tests. `persistence.ts:192` stores `data.message` as given and re-validates the blocks.
  `blockCaption` gains a **second candidate, tried only after today's**: the answer blocks without a trailing
  non-narrative surface. Every existing reply matches the first candidate exactly as today.
- ~~**The footer line** (B3), by the same position test.~~ Not built: see §13.2 A. Position is safe for the caption,
  because today's form is tried first. It is not safe for a label, because it would relabel a legitimate trailing
  surface.
- **Result:**
  - `composition.ts`, the planner prompt and schema, `describeOffer` and the characterization snapshot are unchanged;
  - stored surfaces are untouched;
  - no new repair path exists.
  - **Residual:** a legacy reply whose content matched neither candidate before still matches neither, so it is shown
    as today. Tests: stored fixtures of every block combination give the same caption with the switch off.

### 12.3 Reconciliation of live units
Every enqueued unit ends in exactly one disposition, recorded per turn:

| Disposition | When | Owner sees at `done` |
|---|---|---|
| `bound` | all its datasets are in the answer's surface, or the answer's stored currency block lists the reading whole (§14, F1) | the data inside the answer |
| `sectioned` | in the stored section | the closed "Të dhëna shtesë të lexuara" section |
| `not_retained:blocks`, `:bytes`, `:invalid`, `:parity`, `:partial_unit`, `:unsent` | the fallback ladder (§3.4) or the guards (§12.1) omitted it | the answer as switch-off; the unit is cleared |
| `not_retained:shape` | a collected reading whose datasets are not all allowlisted shapes | as above |
| (no disposition) | the outcome is not a `clarify` reply (plan, preview, form, automation, configuration, exhausted attempts), or the turn ends in `error`. `finish` records nothing; the route counts every collected unit as not retained, and the terminal point says which | the result as today; the unit is cleared. Matches handoff requirement 2: reads in such turns are never stored |

**There is no `disconnected` disposition** (§13.2 B, superseding the earlier row). A disconnect is a transport
outcome. The server finishes the turn, and `finish` records each unit as bound, sectioned or not retained exactly as
on a connected stream. On return, the history shows the stored reply.

**Tracking.** The codes describe **presentation**, never the reading. No code says or implies that a value was wrong.
The panel shows nothing about omitted units; the progress area is cleared as for statuses.

### 12.4 Coverage, currency, tenant and provenance across the three renderings

| Property | Live unit | Final answer / section | History recovery |
|---|---|---|---|
| Partial coverage | the dataset's own `provenance.partial` and notes, drawn by the same components (`presentation-surface.tsx:37–38`, `:70–71` "të paktën", `:78`, footer `:394` "Të dhëna të paplota") | same objects, same renderer | stored datasets re-read by `parseBlocks`, same renderer |
| Currency separation | a unit is a whole reading: every currency part, one component per part, never summed | `completeParts` for the answer; whole units in the section. The answer's currency block is built before the section and never changed; the readings it lists whole count as bound, so the section never repeats them (§14, F1) | stored as is |
| Tenant | server `readSurface(S, businessId)` before enqueue; browser `readStoredSurface` (one owning business, not *which*) | server `readSurface` in `withReadData`, then `storableBlocks(…, businessId)` in persistence | browser `readStoredSurface`, as for every stored surface today |
| Provenance | `reader`, `generatedAt`, `timezone`, `evidence` unchanged (`defaultComponent` copies nothing and adds nothing) | unchanged | unchanged |

**Discovery lower bound (the correctness branch, compatibility review).**
- Stage 1's allowlist is `analytics` only, so the discovery `finding*_support` datasets are never live units and never
  sectioned.
- The analytics lower-bound rendering ("të paktën" when `provenance.partial`) is the same component code path in all
  three renderings.
- When stage 2 adds discovery, the handoff's requirement 1 is an acceptance test for it: a label with "të paktën",
  `partial`, `ai_interpretation`, no derived share.

### 12.5 The pre-existing five-block omission
Recorded separately: `docs/research/assistant-five-block-reply-omission.md`. It is not fixed in Stage 1, and the F1
check ensures Stage 1 never triggers it.

### 12.6 Telemetry: attempted, enqueued, dropped; never "received"
Per turn, on `session.data` (codes and numbers only):
- `attempted`: units built;
- `invalid`: failed `readSurface` or the shape allowlist, so not sent;
- `enqueued`: `writer.data` returned true, meaning the bytes were handed to the response stream;
- `dropped`: the writer refused (closed, after the terminal event, over 64 KiB, or the client gone);
- the §12.3 dispositions.

**Events (as implemented; names differ from the proposal):**
- `[assistant.timing]` gains `firstStatusMs`, and for streams
  `data = { attempted, invalid, enqueued, dropped, firstEnqueuedMs, collected }`.
- `assistant.read_data` point `sectioned` (success) or `not_sectioned` (neutral) is emitted by `finish` on **any**
  transport, for a `clarify` reply that collected units. Reason:
  `b:<n>:s:<n>:nr:<n>:bytes:<b>[:<omission codes joined by _>]`, cut to 80 characters.
- `assistant.read_data` point `streamed` (neutral) is emitted once by the route's `ended` callback, for a stream that
  collected units:
  - `durationMs = firstEnqueuedMs`;
  - reason `att:<n>:inv:<n>:enq:<n>:drop:<n>:b:<n>:s:<n>:nr:<n>:<terminal>`. Transport counts come first, then the
    final dispositions, then the terminal point (`completed`, `failed`, `disconnected`…);
  - the dispositions come from `finish` and are counted whenever the turn ended with status 200, **including after a
    disconnect**. `nr = collected − bound − sectioned`.

**"Enqueued" is server emission and is never called delivery or receipt.** Browser receipt is measured only by hand at
the gates (DevTools EventStream), as approved.

### 12.7 After C0 (unchanged sequence)
1. Re-verify the eight checks of §11, including this §12 against the integrated `main` and the final discovery
   lower-bound code.
2. Update this spec.
3. If every invariant still holds, implement in an isolated branch.
4. Run the full deterministic suite and the local gates G0–G1.
5. Report the changed files, measured overhead, limitations and readiness.

If an invariant cannot be kept, stop and report the conflict.

---

## 13. Implementation record (2026-12-17)

**Branch:** `feat/progressive-verified-data`, local, not pushed, rebased onto `main` `7875aa6d`. Every commit after
`a72e2604` is docs or the agent report; the code baseline is `a72e2604`, and the suite is the same on the new base. **Switch:** `ASSISTANT_STREAM_DATA`, unset = off, values as `ASSISTANT_STREAM` (`off`, `admins`, `on`).
Production was not touched.

### 13.1 Changed files
| File | Change |
|---|---|
| `src/lib/business-assistant/read-data.ts` (new) | The pure core: allowlist, live units, the section, dispositions, transport counts |
| `src/lib/business-assistant/stream-protocol.ts` | The `data` event (unit grammar, 64 KiB bound); `send` reports whether it enqueued; ids stay consecutive |
| `src/lib/business-assistant/stream-response.ts` | `run` receives `data(unit, surface) → boolean`, false before `begun` and after the end |
| `src/lib/business-assistant/stream-policy.ts` | `dataAdmitted(rollout, admin)` |
| `src/lib/business-assistant/ticket.ts` | `Access.session.data?`, a type only |
| `src/lib/business-assistant/service.ts` | `readDataCollected` after each search; `withSupplementaryData` around `formatOwnerReply` in `finish` |
| `src/lib/business-assistant/blocks.ts` | `blockCaption`: a second candidate, tried after today's |
| `src/app/api/business-assistant/route.ts` | Admission; the carrier only when admitted; the timing fields; the `streamed` event |
| `src/components/business-assistant/stream-reader.ts` | `onData`, passed through `postAnswer` and `readAnswer` |
| `src/components/business-assistant/panel.tsx` | Provisional units inside the waiting bubble, validated, deduplicated, at most 8, cleared where progress is cleared |
| `src/app/globals.css` | Three rules for the provisional area (wraps at narrow widths) |
| `src/lib/dashboard/language/messages.ts` | "Të dhënat e lexuara deri tani" → "Data read so far" |
| `src/lib/tracking/capabilities.ts` and its snapshot | `assistant.read_data` (`sectioned`, `not_sectioned`, `streamed`) |
| Tests | `read-data.test.ts` (30), `stream-data.test.ts` (11), `read-data.integration.test.ts` (11), `route.stream.test.ts` (+7), `stream-client.test.ts` (+1) |
| `docs/research/assistant-routing-correctness-review-handoff.md` | Requirement 3 aligned with the approved section |

**Not changed:**
- prompts, planner schema, budgets, `describeOffer`, `composition.ts`;
- shared AI code, migrations, persistence, billing;
- the Customer Agent and the native app.

### 13.2 Resolutions made during implementation
**A. Section identification.** The stored section is recognised only for one purpose: deriving the caption text
(`blockCaption`). Today's form is always tried first, and the shortened form is tried only if today's fails. So a reply
that matched before still matches the same way.

Tested against a reference rebuilt from today's code, over eight replies:
- switch off;
- a trailing surface without Sources;
- a table plus a surface;
- two surfaces;
- model ids `read_data` and `rd_1`;
- a historical reply;
- a narrative;
- a shortened reply.

No reply is relabelled. A *label* selected by position is not safe, because a legitimate trailing surface would get
it. So the footer line is not built, and the heading inside the block is the label.

The smallest compatible alternative, if the owner wants the line: a server-only surface-level marker. Models cannot set
surface-level fields, because `surfaceFromComposition` builds only root and components. Not built.

**B. Disconnect reconciliation.** Persistence outcome and transport outcome are recorded apart:
- `finish` records dispositions whatever the transport did;
- the route adds transport counts and the terminal point.

Tested: a client leaves after one unit. The second unit is dropped by the writer, and the reply is still stored with
`b:1:s:1:nr:0`. Only the transport says `disconnected`. "Enqueued" is never reported as delivered.

**C. Non-answers record no dispositions.** The route counts their units as not retained, which satisfies handoff
requirement 2.

### 13.3 Verification (local; no model calls, no network)
| Gate item | Evidence |
|---|---|
| Full suite, run twice | 625 files; 5,038 passed, 165 skipped, 16 todo, both runs. Baseline on `a72e2604`: 4,978 / 165 / 16. +60 = the new tests; nothing skipped or removed |
| Types, lint | `tsc --noEmit` clean; eslint on every changed file: 0 problems |
| Build | `npm run build` succeeds (132 static pages). Its warnings are only in files this branch does not touch |
| Switch-off parity | Integration: planner inputs (all calls, `now` excluded), call count, message, blocks and dispositions identical on/off. Route: off, unset and unknown values give today's `access` on JSON and stream |
| Unchanged planner inputs | Integration: identical model inputs with the switch on, including the last-attempt read that no later call carries |
| Old client | The scratch test against `main`'s client passes 7/7: data ignored, not malformed, done completes, no retry |
| Live-to-final reconciliation | Integration: two reads → two units → `bound` and `sectioned`; the stored section holds exactly the unbound reading |
| JSON = stream | Integration: same reply; JSON has no writer |
| Refresh and history | Stored blocks round-trip through `storableBlocks` and `parseBlocks`. Text, model history and copy are identical over six reply shapes |
| Disconnect then persistence | Route test, above |
| Duplicate, malformed, late events | Decoder and panel tests: duplicate units ignored; bad unit, array surface or bad JSON gives malformed; none after the end |
| Block and byte fallbacks | Five answer blocks: nothing added. Two ~40 KB lists: the second dropped, the stored blocks ≤ 64 KiB. Both in one reading: none, reply unchanged |
| Non-answers | Exhausted attempts, last-attempt read, repairs exhausted, provider failure, surfaces off: no section, no dispositions |
| One charge per request | Route: one `consumeAssistantReply` with data on, including after a disconnect; none after an error |
| Tenant | A dataset of another business is refused live and stored |
| Mobile width | Chromium at 375 px and 1280 px, live bubble and final reply: no horizontal overflow; the section is closed, after Sources, and opens on click. Static render of the real components with the real stylesheets, not the running app |

### 13.4 Measured overhead (the integration fixture; one turn, two reads)
| Item | Off | On |
|---|---|---|
| Model calls | 3 | 3 |
| Message characters (stored text, history, copy) | 360 | 360 |
| Stored blocks (JSON bytes) | 933 | 2,043 (+1,109: the section) |
| `done` event bytes | 1,413 | 2,523 |
| `data` events | – | 611 B + 1,143 B |
| Server CPU, median of 200 | – | 0.027 ms per unit, 0.09 ms per section |

No database query is added: units and the section use datasets already in memory, and the stored row is the same write.
The bounds stay those of today, with no increase: at most 8 units live, 64 KiB per event, and stored blocks within
`MAX_BLOCKS` and 64 KiB.

### 13.5 Limitations and open items
- **Restated totals: resolved** (§14, F1). A reading the answer's currency block lists whole is `bound`, not sectioned;
  the answer stays byte-identical.
- **Native app.** It shows `content` only, so it never sees the section (accepted, B5).
- **No real-browser measurement yet.** Timing to the first unit and DevTools EventStream checks belong to the manual
  G1/G2 walkthrough on a running build with real data.
- **No footer explanation line** (§13.2 A). The alternative is listed there.
- **Reading the `streamed` event.** A controlled server refusal, such as an external-catalog price edit, ends the
  stream as `failed` (status 400; planning `gave_up`). Its units then count as not retained, which is correct. But the
  terminal `failed` there is a refusal, not a streaming fault.
- **Coverage.** Analytics readings only. Discovery, calculation and lookup readers stay outside the allowlist.

## 14. Independent review and its resolution (2026-12-17)

Review: `docs/research/progressive-verified-data-stage1-review.md`. Owner decision: fix F1 before integration, align the
specification (F6), record the rest with their acceptance conditions, no other implementation.

| # | Severity | Resolution | Acceptance condition |
|---|---|---|---|
| F1 | Medium | **Fixed.** `citations.ts` `currencyParts` returns the currency block and `listed`: the dataset ids of the readings it shows whole (a reading whose totals the 8-item limit cuts is not listed). `service.ts` passes them to `withReadData` only when that block is in the stored reply; `withReadData` counts them as bound. Disposition `bound`; the answer is unchanged; no model call, query, prompt or context | Regression test `read-data.integration.test.ts` "a reading the currency block shows is never repeated in the section (review F1)": the reproduced EUR 363 / ALL 56 950 `orders.value` case gives a reply byte-identical to off, disposition `bound`, reason `b:1:s:0:nr:0:bytes:0`; mixed with an unshown reading, only that one is sectioned. Fails without the fix. Unit test for the item limit in `read-data.test.ts` |
| F2 | Low | Open. Provisional cards render inside the `role="status"` live region | G1 VoiceOver check before admin activation; if tables are read aloud, render the provisional block beside the status element |
| F3 | Low | Open, theoretical. A unit is "ids new to this turn" | Accepted for Stage 1; if a reading can ever return an id the turn already holds, key units on the reader's own `output.datasets` |
| F4 | Low | Accepted. `blockCaption`'s second form runs with the switch off | No historical reply misread (tested); recheck if stored-caption forms change |
| F5 | Info | Accepted. The browser checks one owning business; the server checks which | Server `readSurface(…, businessId)` stays before enqueue, in `withReadData` and in persistence |
| F6 | Info | **Fixed** in this document: §5.2, §7, §8.6, §9 and §12.4 now use the implemented names (§12.6) | — |
| F7 | Info | Open, by design. Live cards disappear for non-answers; for answers they reappear in a closed section | Owner judgment at G1 |

**Separate, pre-existing:** the five-block Sources omission (`assistant-five-block-reply-omission.md`) is a correctness
issue of its own. Stage 1 neither causes nor fixes it (the section is added only when the answer has at most 3 blocks).

## 15. Production (2026-12-17)

`main` `c70e8be2` in production. `ASSISTANT_STREAM_DATA=admins` since 01:18:50 UTC by the owner's decision; status
streaming unchanged. G1 was not run. The five-turn admin smoke test at Zana is accepted as successful. **G2 is not fully
passed**: reload parity, disconnect recovery, mobile layout, VoiceOver, browser delivery timing and a switch-off
baseline remain. Measurements (server enqueue only, not browser delivery or rendering), preserved telemetry and the
open items: `progressive-verified-data-stage1-production-validation.md`.
