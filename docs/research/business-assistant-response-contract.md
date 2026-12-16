# Business Assistant — response contract reliability (live failure, Zana Store, 2026-12-16)

Research and characterization tests only. Nothing in the runtime is changed. No model call was made, and nothing was
written to production. Production was **read only**, with service-role GETs on 3 tables. Code reference: `main` @
`a57f4f21`, which is what was deployed: Phase 0 at 10:48 UTC, migrations at 10:49 UTC. This supersedes the hypothesis
section of `business-assistant-live-ui-failure-analysis.md`.

## 1. The incident, from production records (verified)

| Fact | Value | Source |
|---|---|---|
| Business | Zana Store `f18c5462-2fbd-4052-91ec-499d71c37207`, `assistant_analytics = true` | `businesses` |
| Request | `a3988c0a-99f1-458c-82a6-31b6f70f1296`, conversation `de7a94cd-…`, page `home` | `assistant_messages` seq 31 (user, 157 characters) |
| Started | 11:44:41.894 UTC (12:44:41 Tirane) | user message `created_at` |
| Reads | one: `analytics` `items.units`, success, 152 ms, at 11:44:50.93 | `capability_events` `assistant.reader` / `assistant.analytics` |
| Failed | 11:45:53.195 UTC. **Elapsed 71.3 s**: ~9 s to the read, then **~62 s with no further event** | `assistant.turn` `read_failed`, reason `assistant_refusal` |
| Stored reply | `interrupted`, "Përgjigjja nuk u përfundua…", outcome `read_failed`, `billing` null | `assistant_messages` seq 32 |
| `assistant.planning` event | **none** (`trackPlanning` records it only when `answered` is not null, and a throw leaves it null) | `capability_events` |
| `assistant.presentation` event | none (the turn ended before composing) | `capability_events` |
| Search repairs | none (`invalid`, `repeated` and `limit` reader events are all absent) | `capability_events` |

**Planner calls, derived from the code and the events: 4.**
- **Call 1:** the analytics search.
- **Calls 2–4:** three consecutive outputs refused by `readProposal`. The first two were sent back by `repairProposal`
  (`invalid_proposal: …`); after the third, `repairs.proposal >= 2` threw the shown text (`service.ts:468`).
- A search repair would have emitted a reader event, and none exists.
- Malformed JSON would have produced "Kërkesa nuk u analizua…", not this text.
- The attempt limit (5) was not reached.

**What the last refusal was (verified to this extent).** The shown text exists only in `coreStage` (`model.ts:138`).
The strict schema already guarantees `action` is in the enum and that `message`, `id` and `changes` have the right
types. So the third output broke at least one of the three `refine` limits:
- `message` longer than 2,000 characters;
- `id` not a UUID (and not null);
- more than 12 `changes`.

**Not verifiable from what is stored:**
- which of the three limits broke;
- the output tokens and the per-call times.

**Why:**
- `[assistant.planning]` (with `modelCalls` and `tokens`) and `[assistant.timing]` are **console log lines only**
  (`service.ts:993`, `route.ts:71`), in the Coolify container log (stdout of the standalone Docker image; Coolify Logs or `docker logs`). Production runs on Coolify, not Vercel; a redeploy replaces the
  container and its log. That log was not read in this investigation.
- No database table holds them. The `assistant.timing` instrumentation is a log, not a record.
- The rejected output itself is never logged, by design.

**The timing is consistent with long outputs but does not prove them:** about 21 s per refused call, against about
9 s for the search call. The request asked for 7 actions, each with evidence, a priority and a metric.

**This gap cannot be closed from existing evidence.** On the code that ran, the `[assistant.planning]` line has no
failure or issue field, a thrown planning records no `assistant.planning` event, and the repair diagnostic is never
logged. If that container's log still exists, its line for request `a3988c0a` gives only `answered: null`, `modelCalls`
and `tokens`. **The rejected field of incident `a3988c0a` stays unknown.**

## 2. Contract: what the model is told vs what the server enforces

`modelJsonSchema` (`ai/model-schema.ts:32`) drops every zod `refine` by design. A constraint written as a `refine`
is therefore invisible to the model, and only the server knows it. The model-visible schema was dumped from the code
and checked by a test (`response-contract.test.ts`): `message` is `{type:"string"}`, `id` is `{type:["string","null"]}`,
and `changes` has no `maxItems`.

| Field / layer | Model sees (schema) | Planner instructions | Server enforces | Failure for the owner |
|---|---|---|---|---|
| `message` | string, no limit | nothing on length | ≤ 2,000 (`model.ts:94`, `coreStage`) | **fatal** after 3 tries; generic text |
| `id` | string or null | entity ids from data | UUID or null (`model.ts:93`) | **fatal**; same generic text |
| `changes` count | array, no limit | per action | ≤ 12 (`model.ts:91`) | **fatal**; same generic text |
| `changes[].field`/`value` | `{field,value}` strings | fields per action (`fields` JSON) | allowed fields per action; value ≤ 8,000 (≤ 24,000 for plans/drafts) | fatal: "Asistenti propozoi një fushë të pavlefshme." |
| `choices` | array of strings | — | ≤ 4 items, each 1–160 characters | fatal: "Zgjedhje të pavlefshme." |
| `presentation` | composition contract | presentation guide | `readSurface`: `LIMITS.prose` 2,000 per block, 48 components, 64 KiB | **not fatal**: declined/rejected, the text answer still shown (e.g. 11:33:06 `money_without_currency`) |
| Repair feedback | — | — | `invalid_proposal: <the owner's generic text>` | the model is not told which limit broke |
| Persistence | — | — | `assistant_messages.content` ≤ 12,000; `blockReply` keeps the summary to `12,000 − appendix` (appendix ≤ 8,002) | silent truncation of the summary only when blocks are large |
| UI | — | — | plain text (`panel.tsx:790`), no length limit | — |
| Telemetry | — | — | `assistant.turn` reason `assistant_refusal` (any `AssistantError`); no planning event on a throw | the cause is unrecoverable from the database |

**Mismatches:**
1. **Three fatal limits the model cannot see:** `message`, `id`, `changes`. Two more are also invisible: `choices`, and
   the field values.
2. **The repair feedback does not name the limit,** so a model that wrote a long answer has no signal to shorten it.
   That is consistent with three ~21 s refusals in a row.
3. **The failure telemetry is not specific:** no `assistant.planning` `gave_up` on a throw, and a generic
   `assistant_refusal`.
4. **A silent truncation path exists,** separate from this incident: `blockReply` slices the summary when
   `summary + appendix > 12,000`. With `message` ≤ 2,000 and the appendix ≤ 8,002, it can never trigger today. It would
   if the limit were raised above 3,998.

## 3. The 2,000-character limit: purpose then and now

- **Origin:** the first Business Assistant commit, `0e6e1b76` (2026-10-10): `p.message.length > 2000` in a
  hand-written check. At that point the message was a short confirmation or clarification for one proposed action.
- **Carried over unchanged:** `e8ca32ad` (2026-12-02) moved the check to Zod and "keeps its stages, order and
  messages". No later commit or document gives an architectural reason for 2,000.
- **What constrains length today:**
  - storage: 12,000;
  - `blockReply`: the summary must stay ≤ 3,998 to be whole beside the largest appendix;
  - the history replay: each message sliced to 12,000;
  - the UI: none;
  - a presentation prose block: 2,000 each, up to 48 components.
- **Is 2,000 still appropriate?** Not as the *only* channel for an analytical Assistant that now reads analytics,
  discoveries and lessons and is asked for plans with evidence. A seven-item plan with evidence, priority and a metric
  plausibly exceeds 2,000 Albanian characters. A bounded answer still has value: latency, readability, and the
  `blockReply` invariant. So the issue is that the limit is **invisible and unexplained**, more than that it exists.

## 4. Options

| | What | Fixes this failure | Risk / cost | Verdict |
|---|---|---|---|---|
| A | Keep 2,000; state it to the model (`z.string().max(2000)` instead of `refine`, which `modelJsonSchema` already emits as `maxLength`, as it does for automation fields); name the limit in the repair | yes: the model shortens or summarises. Long plans become terse | answers are compressed; whether the provider enforces `maxLength` in strict mode is unverified, so the server check and repair stay | part of D |
| B | Raise to a verified bound: **3,998** (largest summary `blockReply` keeps whole beside an 8,002-character appendix) | yes, for plans up to ~4k | longer outputs mean more latency and tokens, unmeasured; never above 3,998 without changing `blockReply` (otherwise silent truncation) | part of D, a product decision on the number |
| C | Long analytical answers through presentation (`prose` blocks ≤ 2,000 each, `steps` ≤ 12, `checklist` ≤ 24) | only when presentation is offered, i.e. when the turn has datasets (it did here) | not available without datasets; a presentation failure is not fatal, which is good, but it is a second channel | complementary, already exists; no change needed now |
| D | A + (B's bound, if approved) + precise repair codes + safe failure diagnostics | yes, and makes the next failure diagnosable | smallest change touching three places | **recommended** |

**D, concretely (reusing existing mechanisms; no new model call, no new protocol, no prompt growth):**
1. **`model.ts`:** express the length and count limits with zod `.max()` (on `message`, `changes` and `choices`), so
   that `modelJsonSchema` emits `maxLength`/`maxItems` from the same definitions the server checks. UUID stays a
   `refine`.
2. **`readProposal`:** keep the owner-facing texts. Attach a code to the `AssistantError`: `message_too_long:<n>`,
   `id_not_uuid`, `too_many_changes:<n>`, `invalid_choices`.
3. **`repairProposal`:** send the code and the limit as the diagnostic, e.g. `message_too_long: 2600 > 2000; shorten,
   or put detail in presentation blocks when offered`. The owner-facing final text stays generic but accurate.
4. **`trackPlanning`:** on a throw, record `assistant.planning` `gave_up` with reason
   `invalid_proposal:message_too_long`. Codes and numbers only: the reason format `^[A-Za-z0-9_.:-]+$` ≤ 80 already
   enforces that. Never the text.
5. **The number:** keep 2,000 (A), or raise to ≤ 3,998 (B). This is a product decision; anything higher first needs
   `blockReply` changed so that it never truncates silently.

**Preserved:** safety and confirmation rules (instructions unchanged); every mutation still goes through `prepare` and
confirmation; citations and presentation unchanged; no silent truncation (the bound respects `blockReply`).

**Expected impact (structural, not measured):**
- A long answer stops being three blind retries ending in a generic error (~62 s here). It is either accepted, or
  repaired once with an exact instruction.
- The next failure names its cause in `capability_events`.
- No token, latency or quality claim: verify with the `[assistant.planning]` lines in the Coolify container log after
  deployment.

## 5. Regression tests

`src/lib/business-assistant/response-contract.test.ts`. Deterministic, with a mocked model and database.

**Pins today's behaviour (5 passing):**
- `message` 2,000 is accepted and 2,001 is refused with the generic text;
- a non-UUID `id` and 13 `changes` are refused with the same text;
- the model-visible schema states none of these limits;
- a 2,600-character seven-day plan fails 3 times, the generic text reaches the owner, nothing is prepared, and both
  repairs carry only `invalid_proposal: <generic>`;
- a plan within the limit is answered whole (edge whitespace trimmed), nothing prepared.

**`todo`, to turn on with the implementation:**
- the repair names the field and the limit;
- the failure records codes and lengths, never text;
- a long analytical answer within the agreed bound, or as prose blocks, is shown whole and never truncated;
- a long answer that proposes a change still goes through prepare and confirmation.

When D is implemented, the 4th and 5th pinned tests change by design: the diagnostic becomes specific, and if B is
approved, a 2,600-character plan passes.

## 6. Smallest implementation scope (after approval)

- **Files:** `model.ts` (limits as `.max()`, error codes), `service.ts` (`repairProposal` diagnostic, `trackPlanning`
  on a throw), `assistant-error.ts` (an optional code field), and the test above.
- **No change to:** migrations, UI, the presentation protocol, the confirmation policy or the prompt text.
- **Decision needed:** the `message` bound, 2,000 or ≤ 3,998.
