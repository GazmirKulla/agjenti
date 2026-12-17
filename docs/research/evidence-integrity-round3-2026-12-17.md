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
| another kind, edited by the owner | `owner_reviewed` |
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
- "Nga një burim (jo nga ti), pa rishikim"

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
3. Releasing `owner_declared` to stored surfaces (one line), after old tabs are gone.
4. The browser check for E before it is deployed.

## PTA foundation assessment

| Change | Trust foundation it adds | Risk / limit |
|---|---|---|
| A collision | The evidence a reply cites is about the entity it names; no silent merge of two findings | Only hashed keys need `entity`; documented |
| B scalars | A failed answer still shows what was read, marked incomplete per value, never summed | Analytics scalars only; other readers' values stay in Sources |
| C1 provenance | The planner can tell the owner's statements from imported or unreviewed text | 83 old entries unclassed; one prompt sentence (model use not live-verified) |
| C2 text class | Copied and history text keeps a value's class; no duplicated label | Stored text of non-verified data changes wording |
| C3 protocol | `owner_declared` can reach the screen without breaking old clients | Not visible until released |
| D Sources | A reply never loses all its evidence to the block limit; omissions are named | Some Sources are still not shown as items (numbers named) |
| E expansion | Data the owner saw does not seem to vanish | Browser behaviour unverified |
