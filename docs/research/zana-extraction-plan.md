# E2 extraction plan: real turns for the counterfactual (prepared, NOT run)

**Status:**
- The code is ready: `benchmark/research/zana-extract.aib.ts`.
- Nothing has been read, exported or sent.
- Two separate approvals are needed:
  - **(A) export:** read and anonymize real conversations into a private folder outside the repository;
  - **(B) transmission:** send those anonymized cases to OpenAI (system and judge) for E2.

## What is extracted
- **A turn** is a customer message in a non-panel conversation that staff answered within 24 hours. Zana: about 1,240 inbound messages in 14 days, 904 staff replies.
- **The sample:**
  - 120 turns (at most 200);
  - stratified by position (opening or later) and by the conversation's lead status;
  - equal share per stratum;
  - order fixed by `md5(message_id)`, so the sample is reproducible without storing a list.
- **Per turn:**
  - up to 12 earlier messages;
  - the staff reply as the **reference**;
  - the business context as of that time (below).
- **Aggregates first.** `AIB_EXTRACT=dry` returns counts per stratum only, no text. It is the only mode that may run before approval A.

## Anonymization (`src/lib/benchmark/anonymize.ts`, plus review)
- **Automatic:** e-mail addresses, links and long digit runs (phones, order and tracking numbers) are replaced. Redaction counts are kept per case.
- **Not automatic:** personal names, street addresses and photos. Photos are excluded; the text says only that a photo was sent.
- Before approval B, one person reads every exported case and marks remaining names. The existing reviewer-marks parameter of `anonymizeConversation` handles them.
- Cases stay in `AIB_PRIVATE_DIR`, outside git (the script refuses a path inside the repository).
- Cases never enter the AIB dataset, prompts or this repository. Only ids and hashes may be registered, like the held-out set.

## Time-correct context (no knowledge from the future)
- **Knowledge entries and products:** the export includes only rows created **and last updated** before the turn.
  - Production keeps no earlier versions of knowledge or products (no version tables), so a row changed later is **excluded, not rewritten**.
  - Each case records `knowledgeChangedLater` and `productsChangedLater`, so missing context is visible.
- **Agent configuration:** `agent_configuration_versions` exists and gives the configuration as of the turn.
- **Consequence:** the agent may see *less* than staff knew at the time. A failure caused by missing context is classified "fact not in context", not as reasoning. This bias works against the agent, and it is reported.

## How the reference is used
- Staff replies are **reference answers, not ground truth**: staff can be wrong, late, informal or answer outside policy.
- For each turn, a person (or a calibrated judge, only after E0) labels:
  1. Does the agent's reply answer the customer's need?
  2. Is everything it states supported by the time-correct context?
  3. Does it agree with the staff reply on the facts? Where it differs, which is right per the context?
  4. Would the owner send it as is, with edits, or not at all?
- **Deterministic checks:**
  - a quoted price must equal the catalog price as of that time;
  - no order or booking is confirmed without the customer's agreement (Agent Core state).

## Risks
- Customer text leaves the database. With approval B it also reaches OpenAI, which already processes this business's messages for lead reading. The purpose is new, which is why it needs its own approval.
- Small strata: some lead statuses have few turns. The report gives per-stratum n.
