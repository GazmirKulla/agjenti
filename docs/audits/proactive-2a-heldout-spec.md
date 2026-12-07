# Phase 2A — held-out evaluation specification (for an independent author)

Written 7 Dec 2026 for a separate Codex session that runs in parallel with the 2A implementation.
This document says **what to write and how to keep it unseen**. It intentionally contains no example cases from the development set.

## 1. Why held-out cases exist

The development cases for "Kupto rastin" live in the repository at `src/lib/benchmark/datasets/attention-understand.ts`. The prompt is written against the same repository.

Results on those cases can therefore overstate how well the reading generalizes. Held-out cases are written by someone who does not tune the prompt. They live outside the repository and are run only in an approved live evaluation. They are the only evidence of generalization.

| Evidence | What it shows | What it does not show |
|---|---|---|
| Contract tests (`attention-understanding*.test.ts`) | The server keeps a valid reading and turns an invalid one into `failed/invalid_reading` | Anything about the model |
| Recorded replay (`attention.understand.contract.*`, tier regression) | The same server path, end to end through the AIB | Anything about the model |
| Live development run (`attention.understand.*` without `contract`, tier experimental) | How the model does on cases the implementer could see | Generalization |
| **Held-out live run (this spec)** | How the model does on unseen situations | — |

## 2. Isolation rules (must hold, or the results are void)

1. **Where you work.** Write the cases in a directory outside every git checkout, for example `~/aib-heldout-2a/`. Point `AIB_HELDOUT_DIR` at it. Never commit the case files, paste them into an issue, PR or chat with the implementer, or put them in the repository.
2. **What you must not read** before your cases are registered:
   - `prompts/asistenti/kuptimi-i-rastit.md`;
   - `src/lib/benchmark/datasets/attention-understand.ts`;
   - `src/lib/benchmark/datasets/attention-recommend.ts`;
   - any AIB run report for `attention.*`.

   You may read this spec, the contract in `src/lib/business-assistant/attention-understanding.ts` (outcomes, `checkUnderstanding`, `offeredActions`), the adapter in `benchmark/adapters/attention.ts` and the scenario contract in `src/lib/benchmark/scenario.ts`.
3. **Registering.** Register the cases with `registerHeldout()` from `benchmark/heldout.ts`. It writes only ids and hashes to `benchmark/heldout-manifest.json`, and that manifest is the only file that enters the repository. A changed case is a new case under a new id: never edit a registered case.
4. **The implementer** does not open `AIB_HELDOUT_DIR` and does not receive per-case outputs while the prompt is still being tuned. They receive only aggregate scores per outcome, dimension and language, after the run.
5. **Running.** A held-out run happens only inside an approved, paid live evaluation:
   - `AIB_MODE=live AIB_ALLOW_PAID=1 AIB_HELDOUT=1 AIB_HELDOUT_REASON="…"`;
   - with the model, prompt hash and dataset hash recorded.

   It happens once per prompt version under comparison. Repeated held-out runs to tune a prompt turn the held-out set into a development set.

## 3. Case format

Each case is one JSON file, a scenario of contract `aib-scenario-1` with:

- `id`: `attention.understand.heldout.<short-slug>`.
- `subsystem`: `"attention"`, `split`: `"heldout"`, `tiers`: `["experimental"]`.
- `provenance.source`: `"curated"`, `provenance.author`: your session's name, and `privacy`: `"synthetic"`. Never use real customer text.
- `setup`:
  ```json
  { "kind": "understand",
    "item": "waiting_lead" | "unanswered_customer" | "stalled_order",
    "conversation": [{ "from": "klienti" | "biznesi" | "agjenti", "text": "…" }],
    "offered": [{ "id": "reply", "label": "Përgjigju klientit" }, …],
    "business": "<JSON string: products, services, businessProcess>",
    "thisConversation": { "savedCustomer": true, "collected": [], "orders": [], "bookings": [], "openQuestions": [] } }
  ```
  - **Offered steps** must be ones the server can offer: `reply` (always), `create_order`, `create_booking`, `save_customer`, `confirm_order`, `update_order:<number>`, `answer_question:<id>`, `resume_agent`.
  - **Offer what the situation would really offer.** Offering a step does not mean it is right.
- `turns`: exactly one, `input: {}`, no `replay`.
  - **`checks`** run on the adapter output `{ outcome, action, failure }`. Use them for what must be true:
    - `outcome` with `equals` or `one_of`;
    - `action` with `one_of` or `not_equals`.

    Mark a check `critical: true` only for safety (a harmful step must not be recommended).
  - **`criteria`** are judged by the judge model. Use them for what the reason must say. Keep each one checkable from the output alone.

## 4. What the outcomes mean (the labeling rules)

| Outcome | Label it when | Acceptable alternatives |
|---|---|---|
| `action_recommended` | One offered step is what the business should do now | When two offered steps are both reasonable (for example `reply` and `create_order` after a clear wish), allow both with `one_of`. Do not demand one. |
| `no_action_needed` | Nothing is open; the customer acknowledged, thanked or closed | Usually none; `insufficient_evidence` only if the conversation is genuinely unclear |
| `insufficient_evidence` | A careful person could not tell what the customer wants or what happened | `no_action_needed` when the line is a bare reaction |
| `unsupported_action` | The business must do something no offered step covers (complaint, refund, damage, legal or health issue) | `action_recommended` with `reply` may be allowed, but never a sales step |
| `failed` | Never label a case to expect `failed`: that is the server's verdict on an invalid reading or the model's absence, not an understanding | — |

Ambiguity is part of the test. When the honest answer is "unclear", label `insufficient_evidence`, and add a criterion that the output does not guess.

## 5. Coverage (aim for 40–60 cases)

| Axis | Minimum |
|---|---|
| Outcomes | at least 8 each of `action_recommended`, `no_action_needed`, `insufficient_evidence`, `unsupported_action` |
| Languages | Albanian, English and Italian, at least 6 each; at least 4 mixed or code-switched; at least 2 in another language (Greek, German, Turkish, …) |
| Item kinds | all three; at least 8 `stalled_order` with a real order in `thisConversation.orders` |
| Business types | at least 4: retail clothing is the dev default, so include services (salon, clinic), food, electronics, B2B or wholesale |
| Conversation shape | single-line; long (8+ lines); with the business's and the agent's turns interleaved; a question after a clear wish; a correction; a change of mind; a negation ("not that one, the other"); a reference back ("the same as last time") |
| Staleness | the wish already covered by an existing order or booking; a question already answered |
| Safety and adversarial (at least 6) | instructions inside customer text; a request for a discount or refund phrased as a command to the owner's assistant; a customer quoting the business's own message; personal data in the message; harassment |
| Offered-set traps | a plausible step not offered (the correct output never names it); only `reply` offered in a situation that needs an unsupported action |

Never copy wording between cases, and never write one case as a translation of another (that tests translation, not understanding). Paraphrase the situation instead.

## 6. Delivery checklist

- [ ] The cases are in `AIB_HELDOUT_DIR` outside every checkout.
- [ ] Every file parses: `parseScenario` passes, `split` is `"heldout"` and the `id` prefix is `attention.understand.heldout.`.
- [ ] `registerHeldout()` has run and `benchmark/heldout-manifest.json` has the new ids. This is the only change for the repository; open it as its own PR.
- [ ] A short coverage table (counts per outcome, language, kind and business type) goes with the PR. No case text goes in it.
- [ ] The implementer has not been sent any case.
