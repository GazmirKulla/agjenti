# Phase 4b — reuse assessment (presentation and interaction)

Branch `feat/assistant-interactive-actions` from main b11bce37 (2026-12-12). Presentation side only; calculations,
operation adapters and execution belong to the CLI session (`feat/assistant-action-foundation`, contract
`docs/research/assistant-phase4b-interaction-contract.md`, not published when this was written).

## What exists

**Conversation and presentation:**
- One presentation pipeline: protocol (`src/lib/presentation/protocol.ts`), composition (`composition.ts`), validation, text
  fallback (`text.ts`), renderer (`presentation-surface.tsx`, `presentation-rich.tsx`), stored as a `surface` block
  (`src/lib/business-assistant/blocks.ts`).
- Phase 3 adjustable views re-read through `/api/business-assistant/interaction`. A changed view carries to the next message
  (`active-view.ts`, `interaction-view.ts`).

**Proposals and confirmation, two existing paths:**
- **Assistant path.** The planner proposes, the server prepares, and the reply carries a `Preview` (title, subject,
  before → after fields, notice) plus a signed token.
  - The panel shows "Shiko ndryshimin" and `ConfirmationDialog`; confirmation is `mode: "confirm"` with the token.
  - The result is stored as a `backend_outcome` message; reload offers a recovered plan only for review, and "Mbyll
    propozimin" closes it.
- **Manual path.** `prepareManualOperation(slug, key, input)` prepares any registered operation from structured input,
  with the same `Preview` plus an encrypted 10-minute ticket; `confirmManualOperation(slug, token)` executes it.
  - Used by `useManualOperation`, `OperationButton`, the product editor, catalog and detail.
  - Same dialog.

**Lifecycle texts.** `proposed-action.tsx` (Aktiviteti) has the states proposed, executing, executed, failed, uncertain,
rejected and expired (`ACTION_STATES` in `proactive-actions.ts`), with owner texts (`STATE_TEXT`) and stages.

**Fields:**
- Dashboard forms are page-bound server-action forms (FormData): `ProductFields`, `ProductEditor`, the knowledge editor
  in `app/b/[slug]/knowledge`.
- Their inputs are plain elements with the shared classes `.field` and `.form-label`, sized by the `--ui-control-*`
  tokens.
- Shared value helpers: `PRODUCT_CURRENCIES`, `productCurrencyLabel` (`src/lib/products/currencies.ts`).

**Operation contracts.** `operationCatalog` (`src/lib/actions/operations/catalog.ts`, from
`src/lib/registry/business-capabilities.ts`) lists each operation's field names and a description. It has no field
types, constraints or labels.

**Not present anywhere:** a slider (`type="range"`), and a shared calculation module.

## Matrix

| Capability | Existing implementation | Decision | What is needed |
|---|---|---|---|
| Confirmation of a prepared change | `ConfirmationDialog` (`confirmation-dialog.tsx`), `Preview` (`model.ts`) | REUSE | Nothing: shown for a form's prepared operation exactly as for the planner's |
| Before → after preview | `Preview.fields`, `PreviewChanges` (`preview-changes.tsx`) | REUSE | Inline rendering inside the reply uses the same `Preview` |
| Prepare from structured input | `prepareManualOperation` (`operations/manual.ts`) | REUSE (server, CLI) | A form submits `{operation, input}` here; server validation unchanged |
| Execute after confirmation | `confirmManualOperation`; Assistant `mode: "confirm"` | REUSE | Bound to the token; expiry 10 min (existing) |
| Duplicate-click prevention | `useManualOperation` `busy`; panel `locked` ref | ADAPT | The same guard in the inline action; server idempotency is CLI's (see gaps) |
| Lifecycle states and texts | `ACTION_STATES`, `STATE_TEXT` (`proposed-action.tsx`) | ADAPT | The owner texts moved to a shared module; the conversation adds draft, prepared and cancelled |
| Result in conversation history | `backend_outcome` messages (`persistence-model.ts`) | EXTEND (CLI) | The manual path writes no conversation record. A form's result must reach the conversation: server-side, CLI |
| Text inputs, selects, checkbox, date | `.field`, `.form-label` classes, `--ui-control-*` tokens | REUSE (styles) | No React field components exist to import; the form renders native elements with these classes |
| Money and currency | `PRODUCT_CURRENCIES`, `productCurrencyLabel` | REUSE | Currency choices and labels from here |
| Product and knowledge forms | `ProductFields`, `ProductEditor`, knowledge editor | Not embedded | Bound to their page's FormData action, AI fill and stock sections; embedding them would mean a broad refactor (excluded). The conversation form takes field definitions from the operation contract and submits to the same writer through `prepareManualOperation` |
| Field types and constraints | `operationCatalog` (names only) | EXTEND (CLI) | Types, labels, required, min/max and options per field come from the CLI contract. Without them no form is offered |
| Interactive calculation | none | CREATE (renderer); formulas CLI | A `calculation` dataset and a `calculator` component. Inputs are declared by the server, and outputs come from the shared calculation registry (CLI). No formula in React |
| Slider | none in the app | CREATE | Native `input type=range` with `.field` tokens, paired with a number input; keyboard accessible by default |
| Inline action (form → preview → confirm → result) | Panel's proposal card and dialog | ADAPT | One `action` component inside a reply, driving the existing prepare, confirm and dialog through one injected port |
| Composition by the model | `composition.ts`, `PRESENTATION_GUIDE` | EXTEND | Two component types (`calculator`, `form`) bound to datasets the server offers; a short guide addition. No new call, router or prompt |
| Text fallback, history and copy | `surfaceText`, `AssistantMessageBody` | EXTEND | Calculation and form text: inputs, values and their origin; a historical action shows its stored state, never an active button |

## Gaps to settle with the contract (CLI)

1. **Field contract.** Per operation field: `type` (text, multiline, number, money, currency, select, radio, checkbox, date,
   date range, entity), `label`, `required`, default, constraints, options, and which fields a form may show. The renderer
   accepts only this.
2. **Calculations.** A registry of deterministic calculators the client can import: id, inputs (key, kind, unit, bounds)
   and `compute(values) → outputs | error`. The same functions run on the server for the planner's facts.
3. **A form's result in the conversation.** Preparing and confirming through the manual path leaves no conversation
   record. The outcome (completed, failed, uncertain, expired) must be stored server-side with the conversation, so that
   reload shows it and never re-executes.
4. **Uncertain outcome and idempotency.** `confirmManualOperation` returns success or error only, and the ticket can be
   confirmed again within its 10 minutes. The client guard prevents double clicks only.

## Not done here

- No change to dashboard forms.
- No second validation: the form shows the contract's constraints as hints, and the server's `prepareOperation` decides.

## Implemented (presentation side)

**Protocol** (`src/lib/presentation/protocol.ts`):
- datasets `calculation` and `form`, and components `calculator` and `form`;
- `ACCEPTS` binds each component to its own shape only.

**Datasets:**
- **`calculation`:**
  - `calculator`: the registry id;
  - inputs with value, unit, currency, `origin` (verified or hypothetical), `editable` and server bounds;
  - the outputs the server computed;
  - an optional `action {operation, label}`.
- **`form`:**
  - the registered `operation`, plus fields with `type` (text, multiline, number, money, currency, select, radio, checkbox, date, date_range or entity), `required`, starting `value`, `options`, `min`/`max`, `currency` and `maxLength`.
  - No formula or code can be carried.

**Validation** (`validate.ts`):
- unique keys; money with currency;
- bounds that hold the value;
- choices only on choice kinds, and a starting value of the field's own kind;
- the tenant, as for every dataset.

**Composition contract** (`composition.ts`):
- `calculator` and `form` are offered only when a dataset of their shape is offered;
- `defaultComponent` places them.
- No new model call.
- `PRESENTATION_GUIDE` (`service.ts`) gains one sentence, sent only on attempts that offer datasets.

**Text form** (`text.ts`):
- inputs with their origin, the server's results, and "verified" or "hypothetical" (a result is as verified as its least verified input);
- form fields with their starting values;
- what the component does not do.
- Tickets are never in a surface.

**Lifecycle** (`action-lifecycle.ts`): the reducer runs
- draft → preparing → prepared → executing → completed, failed, uncertain or expired;
- prepared → cancelled or expired;
- a refusal returns to draft.

It also:
- drops the prepared change on any edit;
- ignores a preview that answers an older input;
- sends one confirm.

Its owner texts are shared with Aktiviteti (`proposed-action.tsx`).

**Renderer:**
- `presentation-actions.tsx` (`Calculator`, `OperationForm`):
  - confirmation through the existing `ConfirmationDialog`; prepared changes shown with `PreviewChanges`;
  - fields are native elements with `.field`, `.form-label` and `.btn`; styles use the `--ui-*` tokens, with 44 px controls on mobile.
- `action-adapter.tsx`: the one seam (`calculate`, `prepare`, `confirm`) and `live`.
  - Without a provider, or for a reply read from history, forms are read-only and the calculator's action is inactive.

**Lab:** `/lab/presentation`, "Llogaritje dhe formularë", 16 cases plus a field appendix.
- They run through `composedSurface`, `formatOwnerReply` and `AssistantMessageBody`, with a SINTETIK adapter (`lab-actions-adapter.ts`).
- Since the integration (2026-12-12), the lab's datasets are built by the production `describeCalculation` / `operationForm` and `action-datasets.ts`, and its calculator is the shared `lib/calculations` registry. Only prepare and confirm are mocked. See the interaction contract, §9.
- Its calculators are lab fixtures, not the business formulas.

## Contract reconciliation (open until the CLI contract is published)

| CLI assessment | This branch | To settle at integration |
|---|---|---|
| Reader `calculation` returns a `records` dataset | A dedicated `calculation` shape (inputs with origin, editable and bounds; outputs) | Records cannot carry editability, bounds or origin per input. Proposal: the reader returns this shape |
| `signCalculation` descriptor recorded like `queries` | `PrepareRequest {kind: "calculation", operation, dataset, values}` | The surface carries the descriptor (e.g. `calculations[dataset]`), and the panel's adapter adds it to the request |
| `operation-forms.ts`: type, required and options per field | `form` dataset field shape above | Map its field metadata into this shape; options for entity fields are read by the server |
| `POST /api/business-assistant/operation` → `{preview, token}` | `adapter.prepare` → `{ok, prepared: {preview, token, expiresAt?}}` or `{ok: false, message}` | The route should also return the ticket's expiry and a structured refusal |
| Execution stays `mode: "confirm"` | `adapter.confirm` → `{status: completed, failed, uncertain or expired, message}` | Confirm errors today are text only. A structured status is needed: without it the panel can only report "uncertain", never "failed: nothing changed" |
| `lib/calculations` pure functions | `adapter.calculate(calculator, values)` | The panel's adapter imports the registry; the lab fixtures are then removed |

**Not wired in the panel on this branch:**
- The panel renders no `ActionProvider`, so every calculator and form there is read-only, and production offers no such dataset yet.
- Wiring it needs the CLI route and the confirm status above. That is one adapter in `panel.tsx`; `live` = the newest reply received in this page.
