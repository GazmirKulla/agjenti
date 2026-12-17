# Evidence integrity, round 3 — 17 December 2026

Branch `feat/evidence-integrity-round3`, rebased on `main` `81d9083f`, local and unpushed. Held separately: `feat/s2-supersession-marker` (`69e95f6e`). Nothing was merged, pushed or deployed; no paid model call, migration, production write, restart or flag change. Production was read only (two aggregate queries on `knowledge_entries` provenance, one on the `assistant_messages` constraint).

## Commits

| # | Commit | Brief § | Change |
|---|---|---|---|
| A | `320e3fcf` | §1 | A hash collision is another entity, never a new reading |
| B | `e63f4fec` | §2 | Partial reply shows the single values it read |
| C1 | `dd7b158f` | §3 | Knowledge entries carry evidence class from storage metadata |
| C2 | `6e8b419a` | §3 | Evidence class in metric and chart text; AI label suffix removed |
| C3 | `806fa163` | §3 | `owner_declared` in the protocol: read, never stored yet |
| D | `a0ce7498` | §4 | Sources capped with the omission named (MAX_BLOCKS stays 4, see below) |
| E | `33c9d559` | §5 | Session-local auto-open of a streamed section |
| — | `907ffa9e` | §1 | Docstring: a new hashed key must pass its entity (Desktop review) |

Desktop reviewed A and approved it; B through E await review.

## §1 Dataset identity (A)

- **Logical identity vs reading version.** The key is the entity: record ids, or FNV8 of a finding id. `_rN` is a reading of the same entity whose content changed. A reading equal apart from `generatedAt` returns null: no version and no duplicate. Desktop agreed, and the held dataset's `generatedAt` is not rewritten, because it may already be cited.
- **Collision.** `readingId` checks which entity holds the key (`turn.entities`). A different entity moves to its 16-hex key (`findingSupportLongId`), or is refused if that key is also held. It never gets `_r2`.
  - Test: a real FNV collision, `finding-1522789` / `finding-1739192`. It fails on the old `main` and passes now.
  - Only discovery builds hashed keys today. The docstring says any new hashed key must pass `entity`.
- **Older versions still selectable as current.** Yes, today. An earlier `_rN` stays bindable and nothing marks it superseded. The minimal indicator is `feat/s2-supersession-marker`:
  - `reading: n` and `supersededBy: <id>` in `describeOffer`;
  - one planner sentence of about 210 characters.

  It is held for owner approval.
- **Analytics first holder.** Safe within a turn: an identical parsed query is refused before it is read, so a changed value never meets the first holder's key. Test: "analytics keeps its first holder only because a repeated query is never read again".

## §2 Partial-recovery scalars (B)

- **Behaviour.** The existing metrics block "Vlerat e lexuara" shows analytics scalars that were read, fitted (not cut) and not already shown.
  - Counts appear as values; amounts appear as formatted notes per currency, never summed.
  - A non-verified class shows its label.
  - A value from incomplete data says "Nga të dhëna të paplota" on that item.
  - The block note says the answer was interrupted ("të dhëna, jo përgjigje e plotë"), which separates an incomplete answer from incomplete data.
  - If capped at 8, the note counts what was left out.
- **Unchanged.** Sources, `answered:false`, `recovered`, the failure reason and billing.
- **Cost.** No read, call or protocol change.
- **Tests.** 3 new tests in `partial-recovery.test.ts`.

## §3 Evidence classification (C1–C3)

**Provenance (C1).** It comes from `knowledge_entries.source.kind` and `owner_edited_at` only, per entry:

| Stored source | Class |
|---|---|
| `owner` | `owner_declared` |
| another kind, edited by the owner | `owner_edited` (renamed from `owner_reviewed`: an edit is not proof the owner checked the whole entry) |
| another kind, not edited | `source_declared` |
| no source recorded | no class claimed |

- `notFoundAt` adds `stale`.
- Imported website and Instagram content is never `owner_declared`.
- A mixed group is classed per entry.
- Customer declarations (`customer_declared`) and verified records keep their classes.
- Scope (`intent_key`, steps) remains a separate field.

**Production shape** (aggregate, read only, 136 entries):

| Source | Entries |
|---|---|
| No source | 83 (16 edited) |
| Instagram | 22 |
| Website | 23 (2 edited, 2 not found) |
| Instructions | 4 |
| Owner | 4 |

The 83 older entries carry no class. Inferring one would be a guess.

**Planner input (C1).** The same query reads two more columns; there is no new read. The source's own text and ref never reach the planner. One prompt sentence explains the codes.

**Interaction with Desktop's owner-answer candidates.** They store `kind: "owner"`, the owner's own words, so they are `owner_declared`. That is correct.

**Sources text.** `CLASS_LABEL` gains:
- "Deklaruar nga ti"
- "Nga një burim, ndryshuar nga ti"
- "Nga një burim (jo nga ti), pa ndryshim nga ti"

**C2.** Metric and chart text forms (history, copy, model history) now carry a non-verified class, as status already did, and plot shows the badge. The analytics label loses " (interpretim i AI)": the class appears in the offer, on every badge and in the text, so it is not lost. Stored text changes only for non-verified datasets; 5 pinned strings were updated.

**C3.**
- `EVIDENCE` gains `owner_declared`, with its own label, distinct from the customer's "declared".
- `STORED_EVIDENCE` (verified, declared, ai_interpretation) gates `storableBlocks`. A surface carrying any other value is not stored; the other blocks and the text stay. Older web tabs therefore never receive a value they would reject, and stored surfaces stay valid everywhere.
- Mobile renders text only.
- **Release step:** add `owner_declared` to `STORED_EVIDENCE` once no web tab predates this version. No code emits it yet.
- Tests: `owner-declared-compat.test.ts`.

## §4 MAX_BLOCKS 5 — blocked by the database (D)

The live constraint `assistant_messages_check1` requires `jsonb_array_length(blocks) between 1 and 4` (migration `20261124120000`). With the server at 5, a 5-block reply would fail its message write. **Raising the limit needs a migration**, which this round excludes. The proposal is held for approval:
- a migration that relaxes the check to 1–5;
- then `MAX_BLOCKS` 5, with the composition target kept at 4 (fold, merge and supplementary section), so a 5th block appears only where Sources would otherwise be capped;
- older tabs cut to 4 until reload, which is today's behaviour; reload shows all 5.

Payload limits are unaffected (64 KiB blocks, 72 KiB DB, 64 KiB SSE data event), and the SSE terminal carries any count.

**Done instead (approved fallback).** When the currency parts and Sources do not fit one block, every value stays, Sources fill the remaining room, and the note names the omitted ones by number ("Burimet 6–8 nuk shfaqen këtu: nuk ka vend."). The reply text cites the same numbers.
- Before, the merge declined and `parseBlocks` cut the Sources block whole.
- Null (blocks as before) only when the values fill all 8 items.

**Sources priority** is set where the server still knows which block is Sources (`finish`), not in `parseBlocks`. That needs no protocol marker.

## §5 Session-local auto-expansion (E)

- **When.** The waiting bubble showed a reading and the answer keeps it in a closed section. That section starts open on this screen only, keyed by the reply's request id (like `liveActions`) and the datasets' own ids.
- **After first render.** The section belongs to the owner: native `<details>`, with `onToggle` kept in state.
- **Unchanged.** Focus is not moved. Nothing is promoted or moved. The stored blocks, text, copy, history and reload are unchanged; reload shows the stored closed state.
- **Tests.** Static render tests: open only for shown data in the section, otherwise closed, order and heading unchanged.
- **Open.** Real authenticated browser validation was not done, because it needs a live streamed turn, which means paid model calls. Toggle after open, remount on history reload, and screen-reader announcement are therefore unverified in a browser. **Do not deploy E before that check.**

## §6 Validation (on the rebased branch)

| Gate | Result |
|---|---|
| Full suite | 645 files, 5,227 passed, 0 failed |
| Replays (no key) | 23 passed |
| TypeScript | ok |
| eslint, changed files | clean (repo: 13 old warnings) |
| Streaming runtime | 3 / 3 |
| `npm run build` | ok |

- **Stage 2a.** The admin pilot and allowlist are unchanged.
- **Kinds of verification.** All of the above is deterministic (unit, service-path integration, static render). No real-browser or live-model verification was done in this round. Nothing here is a production validation.

## Open for the owner

1. `feat/s2-supersession-marker`: the superseded indicator, including the planner sentence.
2. The migration to allow 5 blocks, then `MAX_BLOCKS` 5.
3. Releasing `owner_declared` to stored surfaces (one line). Old tabs are handled, see the follow-up §3; it does not rely on them being closed.
4. The browser check for E before it is deployed.

## PTA foundation assessment

| Change | Trust foundation it adds | Risk / limit |
|---|---|---|
| A collision | The evidence a reply cites is about the entity it names; no silent merge of two findings | Only hashed keys need `entity`; documented |
| B scalars | A failed answer still shows what was read, marked incomplete per value, never summed | Analytics scalars only; other readers' values stay in Sources |
| C1 provenance | The planner can tell the owner's statements from imported or unreviewed text | 83 old entries unclassed; one prompt sentence (model use not live-verified) |
| C2 text class | Copied and history text keeps a value's class; no duplicated label | Stored text of non-verified data changes wording |
| C3 protocol | `owner_declared` can reach the screen without breaking old clients | Not visible until released |
| D Sources | No [n] in a reply points at nothing; omissions are named | A named Source loses its link and class; "named" is not "kept" |
| E expansion | Data the owner saw does not seem to vanish | Browser behaviour unverified |

## Follow-up (owner brief after round 3)

### Branches

All four are local and unpushed, each with its own report item in `src/lib/agent-report/capabilities.ts`. The last three are stacked on round 3, each on its own.

| Branch | Head | Content |
|---|---|---|
| `feat/evidence-integrity-round3` | this report | A–D plus follow-ups |
| `feat/s2-supersession-marker` | `731c367a` | §1 |
| `feat/assistant-five-blocks` | `8d62453e` | §2, migration not applied |
| `feat/streamed-section-open` | `33bb9e05` | §5 |

Gates on each branch: TypeScript, the full suite, 23 replays, streaming runtime 3/3 and the production build all pass.

### §1 Supersession (`feat/s2-supersession-marker`)

Deterministic, on top of the planner-input marker:
- `readingId` compares a new reading with the **latest** reading only. Before, a record that changed back (A, B, A) had its third reading dropped as "the first again", leaving B current.
- When a changed reading enters the offer, the one it replaces is relabelled by the server, "Lexim i mëparshëm (<read time>) · <label>", wherever it is shown:
  - bound components;
  - the supplementary section;
  - the stored text;
  - the offer.

  It stays bindable for a historical comparison. The latest reading is never labelled.
- Facts of the replaced record in earlier results of the request get standing `superseded`, by the record's cite marker. This applies to:
  - the order, product and customer readers (the record's own fact; linked records such as an order's conversation keep theirs);
  - findings;
  - any read that cites one record.

  For other multi-record reads only the label applies.
- The planner sentence no longer says the latest is better. The latest is "the record as last read"; each reading carries its own `partial` flag. An earlier reading is bound only to show what changed.
- No model call or attempt is added. The instructions fingerprint changes once.
- Tests (`supersession.test.ts` and the S2 service tests):
  - entity identity versus reading version;
  - a chain of three readings;
  - A-B-A;
  - partial to complete and complete to partial (the latest is not assumed complete);
  - changed value and changed standing;
  - identical content with newer freshness (no version);
  - planner input (label, standing);
  - binding the old reading (labelled) versus the latest (not labelled);
  - progressive units (as read then) versus the stored reply (labelled).

### §2 MAX_BLOCKS 5 (`feat/assistant-five-blocks`)

**Migration** (`20261231220000_assistant_message_five_blocks.sql`):
- It replaces the blocks check, found by its definition, with `assistant_messages_blocks_check` (1–5). All other bounds are unchanged.
- Production names the old check `assistant_messages_check1`; a fresh local database named it `assistant_messages_check`. That is why it is found by definition.

**Local validation** (`e2e/supabase/five-blocks-local.sh`, throwaway Postgres 17):
- Before: 5 refused.
- After:
  - 4 and 5 accepted;
  - 6, 0, a user row and an oversize value refused;
  - existing rows unchanged;
  - re-apply works.
- Rollback with a 5-block row stored:
  - the row is kept;
  - a new 5-block write is refused;
  - **any update of that row is refused**, even one that does not touch blocks.
- Apply again after the rollback works.

**Rollback** (`supabase/operations/rollback_assistant_message_five_blocks.sql`):
- **Recommended:** roll back the application only and keep the 1–5 check.
- Only if the database must refuse 5 again: a 4-block check added `NOT VALID`. It is run only once every 5-block reply is billed, because `consume_assistant_reply` updates the row right after it is stored. No stored reply is deleted or truncated.

**Application:**
- `MAX_BLOCKS` is 5 (storage and parsing) and `PREFERRED_BLOCKS` is 4 (composition).
- The fold, the merge, the caption block and the supplementary section keep within 4, so every reply that fits 4 today is unchanged.
- The 5th block is used only when values and Sources do not fit one block. The Sources then stay their own block, whole, with links and classes. The capped merge remains for a reply beyond 5.
- `NARRATIVE_RESERVE` follows `MAX_BLOCKS`: 4 more characters are reserved.

**Compatibility** (`five-blocks-compat.test.ts` and service tests):
- Stored whole, and history reads it back.
- This client renders all five blocks.
- An older tab reads 4 blocks and shows the whole stored text, Sources included.
- The SSE done event reads back whole.
- The 64 KiB bound is unchanged.
- 4-block replies are unchanged.
- Mobile shows text only.

**Order:** apply the migration before deploying this application, which writes 5 blocks. Not applied in production.

### §3 owner_declared compatibility

The mechanism already exists in every client that can render a surface (since `44649ed7`, confirmed by Desktop): a surface a client cannot read is left out, and `blockCaption`, no longer matching, shows the whole stored text in its place.

**What a stale tab shows** for a reply with `owner_declared`:
- the stored text instead of the rich surface, with the class written out ("(deklaruar nga ti)");
- the other blocks;
- some text repeated beside those blocks.

Nothing is lost, and this does not rely on tabs being closed. Pinned by `owner-declared-compat.test.ts`.

The release, adding the value to `STORED_EVIDENCE`, is the owner's decision.

Knowledge classes:
- owner-authored: `owner_declared`;
- imported: `source_declared`;
- imported then edited by the owner: `owner_edited`. An edit is not a verification;
- no recorded source: no class.

They stay distinct, as tested. An entry from the Assistant under-claims as `source_declared`.

### §4 Sources integrity (round 3, `cc8615d6`)

- With values filling all 8 items, no Source is an item and every Source is named in the note, by its label while the note holds it, then by number.
- Invariant, tested on the service path (7 currencies, every read cited, one twice): each [n] in the stored text is an item or named in the note.
- Also tested: long labels; partial recovery; the 5th-block path after the migration (Sources whole, every [n] an item).
- Naming is not preserving: a named Source loses its link and class.

### §5 Browser validation of E (`feat/streamed-section-open`)

`useStreamedSections` is shared by the panel and the progressive lab. The owner's choice per section survives a remount.

**Deterministic browser run:** `e2e/progressive-data/streamed-section-check.mjs` against the isolated lab, with no `.env.local`, placeholder Supabase, no model and no request outside the lab. It covered 375 and 1280 px, H1 and Stage 2a, plus error and interrupted, and passed twice. Results:
- live data appears;
- every live label is kept in the reply, some in the section;
- the section opens by itself only after the streamed turn;
- focus is not moved;
- the summary is focusable and named;
- Enter closes it, and it stays closed on remount;
- Space reopens it, and it stays open on remount;
- as after a reload it is closed;
- the stored text is unchanged;
- no overflow at 375 px;
- error and disconnect leave no reply and nothing open.

**Needs a real authenticated live turn** (owner's manual test):
- the panel's request id matching the stored reply after `selectThread`;
- the real SSE timing and the network;
- the copy button of the real panel;
- screen-reader announcement (VoiceOver);
- the real panel layout around the composer at 375 px.

### §6 Capability report

One item per branch:
- local;
- tests only, or a synthetic browser for E;
- not published.

No rating was raised to "po".

### PTA foundation assessment (follow-up)

| Change | Trust foundation it adds | Risk / limit |
|---|---|---|
| Supersession label and standing | An earlier reading is never presented as the current state, whatever the model does | Standing only where the record is known; one prompt sentence |
| Latest-only comparison | A record's current state is always its last read | None found |
| 5 blocks | Sources are kept whole instead of named when they do not fit | Needs the migration first; a rollback needs care with unbilled 5-block rows |
| owner_edited | An edit is not presented as the owner's statement or a check | Under-claims Assistant drafts |
| Stale-tab fallback | A value an old client does not know degrades to text, never to loss | Repeated text on stale tabs |
| Streamed sections | Data the owner saw does not vanish; the owner's choice is respected | Live panel behaviour unverified |

## Integration checkpoint (17 December, evening)

**Branch heads verified before integration** (all local, none pushed):

| Branch | Head | Outcome |
|---|---|---|
| `feat/evidence-integrity-round3` | `7811290c` | Merged: all 13 commits replayed onto `main` `f5b9d603` without conflicts, as `integration/round3` |
| `feat/s2-supersession-marker` | `731c367a` | Parked. Only the A-B-A fix was taken (below) |
| `feat/assistant-five-blocks` | `8d62453e` | Parked: migration not applied; backups unverified |
| `feat/streamed-section-open` | `33bb9e05` | Parked until the authenticated validation (task 2) decides R-a |

**Review.**
- A and D (with `cc8615d6`) had already been accepted.
- B (`e63f4fec`) and C1–C3 (`dd7b158f`, `6e8b419a`, `806fa163`, `bdc7344b`, `8cdd9479`) were reviewed in this pass:
  - classes come from storage metadata only (`source.kind`, `owner_edited_at`, `notFoundAt`), never from text;
  - partial-reply scalars reuse the existing metrics block and stay out of any surface;
  - the stored-evidence gate filters surfaces only.
- The added runtime lines contain no phrase or regex interpretation (AGENTS.md check). Two list or prefix checks were
  found, and both are presentation or field filters:
  - `label.startsWith`, which removes a repeated label;
  - a list of excluded storage keys.

**Added on top of the round.**
- `07ec63f6`, the **A-B-A fix**, separated from the marker:
  - `readingId` compares a changed reading with the latest reading only, so a record that changes back gets `_r3`
    instead of being dropped as the first reading;
  - no label, standing, offer, planner text or instructions-fingerprint change;
  - the new test in `reading-id.test.ts` fails on the previous code and passes now.
- `3c7ed15c`, the **`owner_declared` release**:
  - `STORED_EVIDENCE` now lists `owner_declared`;
  - legacy behaviour was confirmed before the release. An older tab rejects the value, so it leaves out the surface and
    shows the reply's stored text whole (`parseBlocks` and `blockCaption`, present since `44649ed7`). This is pinned by
    `owner-declared-compat.test.ts`, which was inverted to the released state;
  - no reader emits `owner_declared` as a surface value yet, so stored replies do not change until one does. The owner
    label "Deklaruar nga ti" already reaches Sources text through `CLASS_LABEL`;
  - the capability report entry is updated; its rating is unchanged.

**Gates** (on `integration/round3` `3c7ed15c`):

| Gate | Result |
|---|---|
| vitest | 647 files, 5,253 passed, 0 failed (165 skipped, 16 todo) |
| `tsc` | clean |
| eslint, changed files | clean |
| Planner replays | 23 passed |
| Streaming runtime | 3/3 |
| `next build` | passed |
| `deps:check` | fails, but not from this round. `main` already fails it: `service-client-in-lib` (mobile notification-preferences route), module pairs `lib/ai <-> lib/tracking` and `lib/integrations <-> lib/products`. A second depcruise error (`transcription.ts → openai`) appears only through the worktree's linked `node_modules` path |

**Pre-push production reads** (read only):
- `knowledge_entries.source` and `owner_edited_at` exist.
- **Correction, made during the Task 2 preparation:** the pre-push check filtered `point` instead of `capability`, so it
  wrongly reported no Assistant activity. In fact 6 Zana turns ran between 20:30 and 21:39 UTC, on `f5b9d603`. The
  redeploy at 21:49 dropped their `[assistant.planning]` and `[assistant.timing]` log lines. Their capability events,
  stored replies and `ai_usage_attributed` rows are kept in the database.

**Merge and deploy.**
- Backup of `main`: `backup/main-before-round3-20261217` = `f5b9d603`.
- Merge `19b28ed5` (`--no-ff`), pushed to `origin/main`.
- Deployment: production's Next build id changed from `X7PlqNKCGOWSqXJGUjTdx` to `d6gqnLR10rbywdL2ulx5q` at
  21:49:52 UTC, about 4 minutes after the push. This is the only push since `f5b9d603`.
- Routes after the deploy, all as before:
  - `/` and `/login` return 200;
  - `/dashboard`, `/admin/health` and `/lab/progressive` redirect to login (307);
  - `/api/business-assistant` returns GET 405 and POST 403 without a session.
- Coolify, checked later (read-only): deployment of commit `19b28ed5c13a…` by webhook, Finished, 21:46:05–21:49:39 UTC
  (3 min 36 s). The new container started and the rolling update completed. No deployment was started for the `[skip ci]`
  docs commit.

**Not done.** No migration, flag change, paid model call or production write was made. Nothing here has been exercised by
a real Assistant turn: B (partial values), the C class labels in Sources, the D omission note and the A-B-A path are
deterministic-test evidence only. Task 2 (authenticated validation) was not started.
