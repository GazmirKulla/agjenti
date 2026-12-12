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
