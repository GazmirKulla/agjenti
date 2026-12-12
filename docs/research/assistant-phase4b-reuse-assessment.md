# Phase 4b reuse assessment (2026-12-12)

**Base:** branch `feat/assistant-action-foundation` from main `b11bce37`, which comes after the reported `620a3fda`.
Main also holds three code commits after it: `c74e7a01`, `eb072ebd` and `8f1574a4`.

**Method:** the execution paths were traced in the code (files and functions below). No model was called.

## 1. What exists today (traced)

| Path | Where | What it already guarantees |
|---|---|---|
| Owner request → planner | `business-assistant/request.ts` `answerMessage` → `service.ts` `planRequest` → `planAttempts` (one structured model call per attempt; repairs on refusal) | One planner and one prompt (`prompts/asistenti/prompti-kryesor.md`). Proposals are a closed set of actions (`model.ts` `fields`). |
| Registered operations | `registry/business-capabilities.ts` (`operation: {fields, description}`) → `actions/operations/catalog.ts` `operationCatalog`, `parseOperation` | One catalog. Unknown keys and fields are refused. The planner reads it as `ownerOperations` (`assistantOperationCatalog`). |
| Prepare (no mutation) | `operations/service.ts` `prepareOperation` | Fresh `operationActor` (session, membership). The external catalog is refused. The current record is read as the `snapshot`. The writer's own parse runs (`product.create` → `parseProductForm`; `knowledge.save` checks; `product.edit` rejects archived). The server builds a before/after `preview`. A new `requestId` is issued. |
| Ticket | `service.ts` (operation branch, ~l.1001) → `ticket.ts` `Ticket`, `openTicket` | Encrypted token (`encryptSecret`) bound to the user, business and action, with a 10-minute expiry. `assertEnabled` checks module and catalog source. |
| Confirm → execute | `request.ts` `confirmChange` → `executeTicket` → `executeOperation` | `claim_business_operation` is idempotent per `requestId` (a second confirm returns the stored result, or "in progress / uncertain"). The receipt goes completed → `uncertain` on failure, never a false success. The writer checks `updated_at`, so a stale or concurrent change is refused. Tracking: `trackAssistantExecution`. |
| History | `persistence.ts` `persistedTurn` | Stores the message, the preview and the plan snapshot, never the token. A reloaded reply cannot be confirmed again. The confirm turn is stored as its own message. |
| Writers | `products/commands.ts` `createProduct`/`updateProduct`, `products/parse.ts` `parseProductForm`, `knowledge/commands.ts` `saveKnowledgeEntry` | The same validation as the manual editors. |
| Field labels | `operations/preview.ts` `fieldLabel`, `previewValue` | Owner-facing names for operation fields. |
| Exact money | `analytics/decimal.ts` (`subtract`, `share`, `sum`, half away from zero) | Pure and client-safe. |
| Order discount semantics | `order_discount` SQL (`per_item` / `order` / `percent`, `round(..., 2)`, never below zero) | The meaning of a discount on an order. |
| Verified numbers | analytics reader `runAnalytics` (catalog SQL, switch, coverage), `product_detail` | Facts with coverage. Unknown is not zero. |
| Signed server descriptors | `interaction-descriptor.ts` (HMAC over business, dataset and args), `interaction-view.ts` | Tamper-proof references to server queries. |
| Rollout | `assistant_surfaces` (per business), `ASSISTANT_INTERACTIONS` (`interactionsOn`), `assistant_analytics` | Compositions, controls and analytics. |

## 2. Matrix

| Capability | Existing | Classification | Change |
|---|---|---|---|
| Understanding the request | planner + prompt | **REUSE** | None. Two short prompt lines (calculations; form instead of serial questions). |
| Operation catalog, input check | `operationCatalog`, `parseOperation` | **REUSE** | None. Forms may only carry an operation's own catalog fields. |
| Field validation | `prepareOperation` → writer parsers | **REUSE** | None. A form submission goes through `prepareOperation` unchanged. |
| Preview, ticket, confirm, execute, idempotency, stale, uncertain | `prepareOperation`, `Ticket`, `executeTicket`, `claim_business_operation` | **REUSE** | None. |
| Form field types and labels | catalog has names only; labels in `fieldLabel` | **ADAPT** | `operation-forms.ts`: input type, required and options per field, only for the three allowed operations, a subset of each one's catalog fields. Presentation metadata only, not validation. |
| Offering a form | operation proposal (`fields.operation = key, input`) | **EXTEND** | Optional third field `form: "true"`. The server answers with a form instead of preparing incomplete input. |
| Submitting a form or applying a calculation without a model | none: tickets are issued only inside the planner turn | **ADAPT** | `operationTicket()` is the existing ticket branch factored out. New route `POST /api/business-assistant/operation` calls `prepareOperation` and returns `{preview, token}`. It never mutates. Execution stays `confirm`. |
| Calculations | none: no calculator, no protocol shape | **CREATE** (small) | `lib/calculations/`: four pure calculators on `decimal.ts` (extended with exact multiply/divide), shared by server and client. |
| Calculation in the planner | reader registry | **REUSE** | Reader `calculation`: verified inputs read by the server (product price and currency; month-to-date order value per currency through `runAnalytics`), hypothetical inputs marked. Its dataset is `records`. |
| Calculation controls | signed descriptors (`interaction-descriptor.ts`) | **EXTEND** | The same HMAC signs a calculation descriptor (`signCalculation`). It is recorded on `ReaderTurn` like `queries`. |
| Calculation → action | `product.edit` + the route above | **ADAPT** | The route recomputes the result on the server from the signed descriptor and the re-read product. It never takes the client's number. |
| Continuity of calculator state | `activeView` (analytics only) | **not in this milestone** | Documented limitation. |
| Rollout | `interactionsOn()` + `surfacesOn()` + `assistant_analytics` (verified inputs) | **REUSE** | No new switch, no migration. |

No major architectural change is needed. Every mutation keeps going through the existing ticket and confirm path.

## 3. Duplication risks avoided

- **No second schema.** Form metadata never validates; `prepareOperation` and the writers do.
- **No second action engine.** The route issues the same `Ticket` the planner issues.
- **No second memory.** Calculator inputs and form drafts are client state. A prepared operation is a 10-minute
  ticket, and only a confirmed one is stored, as today.
- **No formula from the model.** The calculator ids are a closed list, and inputs are typed numbers.
