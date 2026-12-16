# Business Assistant — live failure: "Përgjigjja e asistentit nuk është e vlefshme."

> **Superseded by `business-assistant-response-contract.md`**, which has the production records. Verified there:
> - 4 planner calls and 71.3 s;
> - the last refusal was one of `coreStage`'s three invisible limits.
>
> Which limit broke is still unverified. The message-length hypothesis below remains a hypothesis.

Research only. Nothing was changed, no model was called, and nothing in production was read or written.

## Incident

- **Where and when:** Zana Store, 2026-12-16, about 12:45–12:47 Europe/Tirane.
- **Request:** "Më përgatit një plan konkret për shtatë ditët e ardhshme për të rritur shitjet. Për çdo veprim më trego
  evidencën, prioritetin dhe si do ta matim rezultatin."
- **Shown error:** "Përgjigjja e asistentit nuk është e vlefshme."
- **Code reference:** traced on `main` @ `a57f4f21`. The same code is on `fix/assistant-p0-correctness`.

## Code path (verified by reading)

1. **The model call.** `askModel` (`src/lib/business-assistant/service.ts`, about line 520) calls the planner with a
   strict JSON schema from `proposalModelSchema`.
2. **What the schema leaves out.** The schema goes through `modelJsonSchema` (`src/lib/ai/model-schema.ts:32`), which
   drops every zod `refine` by design. So the model is **not** given these limits:
   - `message` at most **2,000 characters** (`model.ts:94`);
   - `id` must be a UUID or null (`model.ts:93`);
   - `changes` at most 12 (`model.ts:91`).
3. **The server check.** `readProposal` (`model.ts:138`) runs `coreStage`: `action`, `message` (≤ 2,000), `id` (UUID or
   null) and `changes.length` (≤ 12). A failure throws **exactly** this text.
4. **Repairs.** `askModel`'s catch sends a rejected object to `repairProposal` with the diagnostic
   `invalid_proposal: Përgjigjja e asistentit nuk është e vlefshme.` After 2 repairs (3 model calls in total), the
   third failure surfaces that text to the owner (`service.ts:468`).
   - The diagnostic says only "not valid"; it never says *which* limit was broken. So the model is likely to repeat
     the same over-long answer on each retry.

The error is therefore three consecutive planner outputs that matched the schema but failed `coreStage`. Nothing was
saved, because no operation is prepared before `readProposal` passes.

## Most likely root cause (strong hypothesis, NOT verified)

**`message` longer than 2,000 characters.** The evidence:
- **The request asks for long prose:** a 7-day plan where every action carries evidence, a priority and a metric. A
  complete answer in Albanian easily passes 2,000 characters; ~7 actions × ~300–400 characters each.
- **The model never sees the limit.** The schema drops `refine`, and the prompt text does not state it: no
  2,000-character rule found in `prompti-kryesor.md` or `pjeset/`.
- **The repair doesn't name the limit,** so the model has no signal to shorten its answer.

**Less likely:**
- `id` set to a non-UUID string, such as a plan name;
- more than 12 `changes`, as a plan written into `changes`.

Both are also schema-valid but fail `coreStage`, and either produces the same text.

## Evidence that is missing (needed to verify)

- **The rejected proposal is not logged anywhere by design:** "codes and numbers only" (`trackPlanning`, `service.ts:988`).
  No persisted diagnostic contains `message`'s length or the failed field.
- **What does exist, for confirming the failure shape** (I did not read it: no production access in this session):
  - **The `[assistant.planning]` log line (the Coolify container log; production does not run on Vercel) for this business, 12:45–12:47.** It is written in a
    `finally`, so it should be there even on this error. Expected: `modelCalls: 3` (or more, if searches ran first),
    `answered` null or false, and high `tokens.output` on the last calls (long messages).
  - **The `capability_events` row** with capability `assistant.planning`, point `gave_up` (if `answered === false`)
    for Zana Store's `business_id`, at that time.
  - **`assistant.timing`/`turn-timing`** exists only on the billing branch (`fix/assistant-phase0-billing-latency`). If
    that branch is not deployed, there is no timing record.
- **Decisive check (read-only, no model call):** in those logs, `tokens.output` per call of about 600+ tokens (≈ 2,400+
  characters ÷ 4) on 3 calls with no reader activity after the first would support the message-length cause. It cannot
  prove it; only the rejected object can.

## Smallest safe corrections (proposals, not implemented)

1. **Make the repair diagnostic name the failed field and limit,** e.g.
   `invalid_proposal: message longer than 2000 characters (was N)`. The model then shortens on retry. This changes
   only the server's diagnostic text, not the schema or policy.
2. **State the 2,000-character limit for `message` in the instructions,** with the expectation that a longer plan is
   summarised or offered in parts. This is text only and moves the cacheable prefix.
3. **Log the failed field name and the lengths (codes and numbers, never content)** in `trackPlanning` or the
   `invalid` event, so the next failure is verifiable without content.
4. Decide whether 2,000 is the right limit for planning/advice answers: a product decision.

Apply them in that order. (1) and (3) are the smallest and are verifiable locally with a unit test on `readProposal`
and `repairProposal`.

## Next session: start here

- Read `[assistant.planning]` for Zana Store, 2026-12-16 12:45–12:47 (Coolify container log), and the `assistant.planning`
  `capability_events` row. Compare `modelCalls` and `tokens.output` with the hypothesis.
- If (1)/(3) are approved, implement them and reproduce with a unit test: a proposal whose `message` is 2,001
  characters → `readProposal` throws this exact text.
