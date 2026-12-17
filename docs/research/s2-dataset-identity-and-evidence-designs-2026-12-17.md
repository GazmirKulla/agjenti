# S2 stable dataset identity, and the evidence, partial-recovery, reconciliation and Sources designs (17 December 2026, part II)

**Author:** Claude CLI. **Branch:** `fix/s2-dataset-identity`, rebased on `main` `8da5c176`, which Desktop integrated
and which contains part I. **Not pushed, not merged, not deployed.** Integration stays with Desktop.
- No flag, migration or production data change.
- No paid model call.
- No new read or call in a request path.

Part I: `intelligence-correctness-progressive-composition-and-pta-foundations-2026-12-17.md`.

**Scope:**
- §1 is implemented (owner-approved S2).
- §2–§5 are design only (the owner asked for designs).
- §6 is validation.

## 1. S2: stable dataset identity (implemented, `d1bddf71` before rebase)

### 1.1 Reproduced on the real service path (before)

| Case | Before (`8da5c176` without this commit) |
|---|---|
| Two discovery reads, different filters (all, then `observed`), the answer asks for the second read's finding | The second read offered nothing. `finding1_support` still held finding A, so the answer could not bind B |
| An order read, the order changes, then read again (by id) | `order123_total` kept the first value. The new total was never offered or sent; first holder wins |
| The same finding read twice, unchanged | One dataset (deterministic). Still true after the change |

The tests are in `read-data.stage2.integration.test.ts` under "S2 ·": real `planRequest`, readers, fitting, builders
and finish, with a scripted model and a mocked database. Both failing cases fail on the old code and pass on the new.

### 1.2 The identity contract

- **Logical identity** is the key a builder derives from the entity a dataset describes, never from its place in a read:

  | Reader | Logical id |
  |---|---|
  | finding support | `finding_<fnv1a-8hex of finding id>_support` (**changed**) |
  | order | `order<N>_items`, `order<N>_total`, `order<N>_timeline` (unchanged) |
  | product | `product_<8hex>` (unchanged) |
  | customer | `customer_<8hex>` (unchanged) |
  | workflow | `workflow_<flow>` (unchanged) |
  | follow-ups | `follow_ups` (unchanged; the reader takes no filter, and a second identical search is refused as repeated) |
  | readiness | `readiness` (unchanged; one per business) |
  | analytics | content hash of the query (unchanged; already stable) |

- **Reading version** is separate from identity. A later reading under a taken logical id is compared with the held
  one, ignoring only `provenance.generatedAt`:
  - equal: it adds nothing (deterministic);
  - different: it enters as `<id>_r2`, `_r3`, …

  So an updated reading, or a whole one after a budget-cut one, is never shown as the earlier reading and never
  shadowed by it. The suffix depends only on content, as Desktop's E2 slot design requires: the logical id is stable
  across attempts of a turn.
- **Analytics** keeps its rule (first holder, and parts that enter together). Its id already encodes the query and
  period.
- **Grammar** is unchanged (`^[a-z][a-z0-9_]{0,47}$`). The longest id is `finding_xxxxxxxx_support_r9` (27 chars).
- **Privacy:** ids hold a hash of the finding's database id, an order number (as before) or record-id hex. They never
  hold customer text.
- **Hash collision.** Two different findings with the same 8-hex hash would differ in content, so the second enters as
  `_r2`. A collision can mislabel which version is which, but it can never shadow or mis-bind.

### 1.3 What else holds (verified by tests)

- **Fitted evidence only (S1).** A read's datasets are still built from its fitted facts before identity is assigned.
- **Standing and coverage** travel inside the dataset (`provenance.partial`, the note), so they stay with the id that
  holds them. A partial reading followed by a whole one gives two ids.
- **Progressive units and final bindings.** E-FRESH sends only ids a read added, so `_r2` becomes its own unit. The
  dispositions use the same ids: a changed order total gives units `order123_total` and `order123_total_r2` with their
  own values.
- **Persisted replies.** Stored surfaces carry their own data keys. A legacy reply keyed `finding1_support` still
  validates (`readStoredSurface` test). Nothing looks a stored key up in a later offer: Phase 3 re-reads use signed
  analytics queries only.
- **No new framework.** One function (`readingId`) and one key helper (`findingSupportId`) in `reader-datasets.ts`.

### 1.4 Planner input and payload impact

- **Discovery turns:** each finding id grows from 16 to 24 characters, in the offer and in any binding the model
  writes. That is at most 4 × 8 characters per offer.
- **Other turns:** identical, except a turn that re-reads a record that changed, which gains one `_r2` dataset (it was
  silently dropped before).
- **Replays:** the planner replays (23) are unchanged, as none has a discovery offer.
- **Calls and reads:** no change.

### 1.5 PTA Foundation Assessment: S2

| | |
|---|---|
| Problem solved | A second read's records could not be offered (discovery), and a changed record was shown as its earlier reading |
| Reused | Builder keys, `collectDatasets`, E-FRESH, dispositions |
| PTA capability | An owner-reviewed proposal can cite exactly which reading it rests on; a re-read after an action can show the changed state as a new reading, never overwrite the old one (observation → action → observed outcome) |
| Traceability | Better: one logical id per entity, one version per distinct reading |
| Auth/exec coupling | None |
| Reliability / cost | Deterministic; no call; +8 characters per finding id |
| Needed today | Yes: it is a prerequisite for batched reads, E2 stable slots, Stage 2b and reconciliation |
| Remaining uncertainty | Whether the model prefers `_r2` (the latest) when both are offered. Labels are identical, so it may bind either. Proposed follow-up: add `reading: 2` to `describeOffer` for `_rN` ids (a planner input change; needs approval) |
| Class | **Foundation** |

## 2. Evidence classification: minimal end-to-end design (PROPOSAL)

### 2.1 Today (verified in code)

| Layer | Values | Where |
|---|---|---|
| Reader class | `verified`, `customer_declared`, `ai_interpretation`, `recurring_observation`, `hypothesis`, `measured_outcome`, `lesson` | `readers.ts EVIDENCE_CLASSES` |
| Reader standing | `current`, `stale`, `superseded`, `incomplete` | `readers.ts Standing` |
| Sources text | a label per reader class | `citations.ts CLASS_LABEL` |
| Protocol (stored surfaces) | `verified`, `declared`, `ai_interpretation` | `presentation/protocol` |
| Visual / text label | `declared` = "Deklaruar nga klienti" | `fields.ts EVIDENCE_LABEL`, `EVIDENCE_TEXT` |
| Owner knowledge, settings, product text | **no class**: raw rows in `data.knowledge` / `businessSettings` | `service.ts readRecords` |

### 2.2 Design

1. **Owner-declared facts.** Add `owner_declared` to `EVIDENCE_CLASSES`, set in code from the storage source, never
   from text:
   - owner-authored knowledge entries;
   - owner answers to customer questions;
   - business settings.

   Website- or Instagram-imported knowledge keeps a separate source mark. Whether that is a separate class
   (`source_declared`) or `owner_declared` with `source` is an **owner decision**.
   - The planner receives a group-level `class` on `data.knowledge` and `data.businessSettings` (one field per group).
     This changes planner input but adds no call.
   - The `CLASS_LABEL` text is "Deklaruar nga ti".
2. **Customer-declared facts.** Unchanged (`customer_declared`, protocol `declared`).
3. **Verified operational facts.** Unchanged (`verified`; no badge).
4. **AI interpretations.** `ai_interpretation`, `recurring_observation` and `hypothesis` map to protocol
   `ai_interpretation`, as builders do today. `measured_outcome` and `lesson` get no builder until decided (as today).
5. **Contextual exceptions** (an owner correction for one case). They are not a class:
   - They are stored with their scope (lessons and experience), cited with class `lesson`.
   - They are never promoted to a business fact.

   Nothing changes now; the rule is recorded so that no future builder maps `lesson` to `verified` or `declared`.
6. **Standing.** Keep it in the reader layer.
   - Presentation keeps `provenance.partial`, plus the note (S7 now keeps the stale notice whole).
   - A structured `standing` on provenance is a protocol amendment, deferred to Stage 2b.
7. **Text and visual representation.**
   - **Renderer:** done (part I, S3).
   - **Text form (`text.ts`):** metric and chart append `EVIDENCE_TEXT`, as status does. This changes stored text
     (history) only for non-verified datasets. Implementable without a contract change; ready on approval.
   - **Analytics label suffix:** " (interpretim i AI)" is dropped from the label in the same change, so text and badge
     do not repeat. This is a planner-input change for AI metrics only.

### 2.3 The one contract decision

The protocol has a single `declared`, and its label says "the customer". Showing owner-declared evidence in surfaces
needs one of these:

| Option | Change | Compatibility |
|---|---|---|
| (a) **Recommended:** add the protocol value `owner_declared` | `protocol.ts` enum, labels, `readSurface` | Old clients reject a surface with the new value until reload (the stored-surface check). A new client reads old replies unchanged |
| (b) Reuse `declared` and change its label to "Deklaruar" (by whom unspecified) | Label only | Loses the customer/owner distinction on screen |
| (c) Owner-declared stays out of surfaces: Sources text only (`CLASS_LABEL`) | None | Surfaces cannot show it |

**Request:** approval for (a). It is a new persisted value in stored surfaces, and the owner asked to be consulted on
that. (c) can ship first with no contract change. Desktop's note applies: `EVIDENCE_LABEL.declared` must not be reused
for owner text.

## 3. Partial-recovery scalars: refined (PROPOSAL; no new contract)

**Finding: existing blocks can carry the values, with no surface.** The metrics block already holds:
- `value: count | null`;
- `note`, the formatted money value with its currency, as `currencyParts` does today.

**Design:**
- **Which datasets.** `recoverFromReadings` adds, to the currency-parts block, every eligible analytics `scalar`
  dataset whose reading:
  - is not in `cutReads` (S1);
  - has a currency of null or exactly one;
  - is not already listed.
- **How each value appears.**
  - Label: the dataset's own label.
  - A count goes in `value`; money goes in `note` (`formatValue`).
  - An incomplete reading's item note says "të paplota".
- **The block.**
  - Title: "Vlerat e lexuara". Note: the parts note, plus "Pjesë e leximeve; nuk është përgjigje e plotë."
  - It is one block, so the partial reply stays at most tables(2) + values + Sources = 4. Part I's merge keeps the
    Sources if needed.
- **What it does not change:**
  - no surface, no section, no dispositions, no presentation telemetry;
  - `answered: false`, `recovered: partial_from_readings`, the fixed opening text, the failure kind;
  - billing (the same `counted` path).
- **Tests to pin:** the existing four partial-reply tests stay valid, except that the block now lists scalars; a count
  shows as its value; money shows by currency, never summed; a cut reading is absent; Sources are kept.

**Decision for the owner:** is this enough, or should the values carry a "partial" label per item as well as in the
block note?

## 4. Progressive-to-final reconciliation (design continued)

### 4.1 Session-local auto-expansion (R-a): evaluation

- **What it is.** In the tab that streamed the turn, a stored `read_data` section opens expanded on arrival when it
  holds a dataset id the owner saw as a provisional card. The check is set membership of ids, which S2 now makes
  reliable.
- **What it solves.** Continuity: the card the owner just saw does not vanish into a closed section.
- **What it does not solve.**
  - Semantic relevance: whether that data should have been part of the answer.
  - Duplication between prose and data.
  - Coherence of the final response: the answer still reads as text, with data appended after it.
  - It is a presentation affordance, **not** reconciliation.
- **Compatibility.**
  - History, reload and copy: unchanged. The stored reply is unchanged and collapsed, and copy uses the stored text.
  - Protocol: no change; the client already has both id sets.
  - Accessibility: expansion happens without a focus move. The section heading stays a button with `aria-expanded`.
    The arrival announcement must not read the data (F2 rule).
  - Mobile: same section component.
- **Recommendation.** Acceptable as a small UX step. Ship only with the real-browser gates (§6).

### 4.2 Toward coherent progressive composition (long-term, not implemented)

Coherence needs the **model** to decide placement, within the call it already makes, never a server guess. The
smallest path:
1. The final planner input already offers every collected dataset. S2 ids make "what you showed during work" exact.
2. Add one field to `describeOffer` for each dataset that was shown live: `shownLive: true`. Planner instructions then
   say: bind it if your answer relies on it; otherwise say nothing, and it stays in the supplementary section. This is
   a planner-input change.
3. The server keeps the rules it has today (`bound` / `sectioned` / `not_retained`) and never promotes unbound data.
4. Measure, from dispositions already logged, how often live-shown data ends up `bound` versus `sectioned`, before and
   after.

Prerequisites: S2 (done), the E2 stable-slot schema (Desktop), and a paid evaluation of placement quality (not
authorized now).

## 5. Remaining Sources limit (currency values + Sources > 8 items)

**When it happens.** The reply assembles five blocks (two result tables + surface + currency parts + Sources), the fold
declines, and the parts plus the cited Sources exceed 8 items (for example 2 currencies and 7 or more citations).
**Today:** the merge declines and the Sources block is the one cut (same as before part I; Desktop's review note).

**Options within existing limits:**

| Option | Loses | Verdict |
|---|---|---|
| Keep the parts block, cut Sources (today) | Every Sources link; `[n]` in the text dangles | Bad for traceability |
| Merge, keeping parts and the **first (8 − parts) Sources**, with the note "+k burime të tjera" | The links of the last k Sources (their `[n]` still shows in the text, but has no item) | **Best available within limits**: values whole, most Sources kept, the loss stated |
| Cut the parts block, keep Sources | Currency values (requested data) | Not acceptable |
| Drop the second result table | Requested rows | Not acceptable (owner rule) |
| `MAX_BLOCKS` = 5 | Nothing | Lossless, but a protocol limit change: old open tabs show 4 until reload. **Needs approval** |

**Recommendation:** implement the capped merge, which states its loss, now: it is a small change in `partsWithSources`
and keeps the limits. Offer `MAX_BLOCKS` = 5 to the owner as the only lossless option. Not implemented, because the
owner asked for evaluation here.

## 6. Validation status (Stage 2a, deterministic; admin pilot and allowlist unchanged)

| Gap | Status |
|---|---|
| Evidence-budget skip through the service | Closed (part I) |
| Order with >10 changes | Closed (part I) |
| Fold decline at protocol limits | Closed (part I) |
| Repeated dataset reads / identity collisions | **Closed (S2 tests above)** |
| Sources preservation | Closed (part I, A5 and P0-4). The >8 residual remains (§5) |
| Partial recovery scalars | Design (§3) |
| Old decoder, unknown events, disconnect before/after begun, abort | Already covered (`stream-client.test.ts` C-6…C-10) |
| Unsupported allowlist values | Already covered (`read-data.stage2` "unknown or empty setting") |
| Persisted legacy ids readable | **Closed (new test)** |
| Privacy (no customer text in units or ids) | Covered (`PRIVATE` list); ids hold no text |
| Reload, copy, 375 px, VoiceOver, live disconnect | **Open: needs a real authenticated browser.** Not claimed |

**Gates on this branch:** see §7.

## 7. Test results

On `d1bddf71` (before rebase):
- vitest `src/`: 637 files / 5,175 passed, 0 failed;
- replays: 23 passed;
- `tsc`: clean;
- eslint: 0 errors (17 existing warnings);
- streaming runtime: 3/3;
- build: passed.

After the rebase on `8da5c176` (`e5a5e47f`, plus the test and report commit):
- vitest `src/`: 637 files / 5,176 passed, 0 failed (165 skipped, 16 todo);
- replays: 23 passed;
- `tsc`: clean;
- eslint: 0 errors (17 existing warnings);
- streaming runtime: 3/3;
- `npm run build`: passed.

## 8. GO / NO-GO

- **S2 to Desktop for review and integration: GO.** It changes discovery offer ids only. Rollback: `git revert` of one
  commit; stored replies are unaffected either way.
- **Evidence text form plus analytics label suffix:** ready on approval (planner-input change for AI metrics).
- **`owner_declared` in the protocol (§2.3 a):** approval needed.
- **Partial-recovery scalars (§3) and the capped Sources merge (§5):** small and within contracts; implement on
  approval.
- **Auto-expansion (§4.1):** GO as a UX step, after real-browser checks. It does not count as reconciliation.
- **Discovery streaming / widening the allowlist:** still **NO-GO** (owner constraint; browser gates open).
