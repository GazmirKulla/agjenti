# Phase 4b interaction contract: calculations, forms and prepared operations (proposal, 2026-12-12)

Branch `feat/assistant-action-foundation`. The reuse assessment is in `assistant-phase4b-reuse-assessment.md`.

| Owned by this branch | Owned by Desktop |
|---|---|
| calculators, the calculation reader, form metadata, the prepare route, signing, execution boundaries | the presentation protocol (`presentation/protocol.ts`, `validate.ts`, `composition.ts`), renderers, interaction UX |

**No shared protocol file is changed here.** Everything below reaches the panel as additive response fields next to the
existing `blocks` and surfaces, until Desktop decides where they live in the protocol.

## 1. Infrastructure reused unchanged

- **Operations:** registered operations (`operationCatalog`).
- **Preparation:** `prepareOperation` (validation through the editors' own parsers; before/after preview).
- **Tickets:** the encrypted `Ticket` (user, business, action; 10 minutes).
- **Execution:** `POST /api/business-assistant {mode:"confirm", token}` → `executeTicket` → `executeOperation`.
  - Idempotent claim per `requestId`.
  - Stale check against `updated_at`.
  - `uncertain` state.
- **History:** the stored turn keeps the preview, never the token.
- **Numbers:** the analytics reader for verified numbers.
- **Signing:** the interaction HMAC for signed descriptors.

## 2. Calculations

Pure functions in `src/lib/calculations/` (client-safe), shared by the server and the renderer. Inputs are decimal
numbers; money is rounded to 2 decimals half away from zero (as `order_discount`), percentages to 1. There is no
currency conversion: a calculation has exactly one currency.

| id | inputs | outputs |
|---|---|---|
| `discount` | `price` (money), `percent` (0–100) | `discount_amount`, `discounted_price` |
| `margin` | `price` (money), `cost` (money, required: never invented) | `gross_profit` (per unit), `gross_margin_percent` (null when price is 0) |
| `target` | `target` (money), `achieved` (money), `average_order` (money, optional), `unit_price` (money, optional) | `remaining` (≥ 0), `orders_needed`, `units_needed` (whole numbers, rounded up; null without their divisor) |
| `quote` | `quantity` (≥ 0), `unit_price` (money), `percent` (0–100, optional) | `subtotal`, `discount_amount`, `total` |

Names stay exact: gross profit is never net profit, and an order value is never realized revenue.

**Descriptor**, on the reader's turn as `turn.calculations[datasetId]`. The planner reply carries it signed as
`calculations: { [datasetId]: descriptor }`. This happens only with composed answers and interactions on, and the descriptor
is not stored with the reply.
```json
{
  "kind": "calculation", "calculator": "discount", "currency": "ALL",
  "inputs": {
    "price":   { "value": 2200, "source": "verified", "editable": false, "label": "Çmimi aktual", "ref": { "type": "product", "id": "44444444-4444-4444-8444-444444444444" } },
    "percent": { "value": 15,   "source": "hypothetical", "editable": true, "label": "Ulja (%)", "min": 0, "max": 100 }
  },
  "outputs": { "discount_amount": 330, "discounted_price": 1870 },
  "apply": { "operation": "product.edit", "field": "price_amount", "output": "discounted_price", "target": "44444444-4444-4444-8444-444444444444" },
  "signature": "<64 hex>"
}
```
- **Recomputing:** the renderer recomputes `outputs` with `calculate(calculator, inputs)` as editable inputs change.
  There is no model call and no server call, and nothing is mutated.
- **What is signed:** the calculator, currency, the verified inputs with their refs, `apply`, and the limits of the
  editable inputs. A changed verified value or `apply` fails the signature.
- **Datasets:** the reader also offers a `records` dataset (input / value / source) for the existing table component.

## 3. Forms

Offered when the planner proposes `operation` with `form: "true"` (several inputs missing) for an allowed operation. The
planner reply carries it signed as `form`, with `message` and no `token`: nothing is prepared yet. Without composed
answers and interactions, the proposal is prepared exactly as before.
The descriptor is built by the server from `operationCatalog` (fields) plus `operation-forms.ts` (input type, required
and options), never from the model. The model may only suggest values for catalog fields.
```json
{
  "kind": "form", "operation": "product.create", "title": "Krijo produktin",
  "fields": [
    { "key": "name", "label": "Emri", "type": "text", "required": true, "value": "Puzzle me foto" },
    { "key": "description", "label": "Përshkrimi", "type": "textarea", "required": false },
    { "key": "price_amount", "label": "Çmimi", "type": "money", "required": false, "currencyField": "currency", "min": 0 },
    { "key": "currency", "label": "Monedha", "type": "select", "required": true, "value": "ALL", "options": [{ "value": "ALL", "label": "ALL" }, { "value": "EUR", "label": "EUR" }] },
    { "key": "is_active", "label": "Publik", "type": "checkbox", "required": false, "value": false }
  ],
  "signature": "<64 hex>"
}
```
- **Field types:** `text`, `textarea`, `number`, `money`, `select`, `radio`, `checkbox`, `date`, `daterange`,
  `entity` (an id the server lists for this business).
- **The signature binds** the business, the operation, the target id (`product.edit`, `knowledge.save` with `id`) and
  the field keys. Values are not signed: they are the owner's input.

**Allowed operations (initial):**
- `product.create`;
- `product.edit` (price, name, description, sku, publish state);
- `knowledge.save`.

**Excluded:** deletions, archive, bulk, removal, messages to customers, payments and workflow publication.

## 4. Prepare route (new, no mutation)

`POST /api/business-assistant/operation?slug=<slug>`, same-origin. Body: one of
```json
{ "form": { "...descriptor..." }, "values": { "name": "Puzzle", "price_amount": 2200, "currency": "ALL" } }
{ "calculation": { "...descriptor..." }, "inputs": { "percent": 15 } }
```
**Checks, in order:**
1. same-origin;
2. interactions on;
3. session;
4. membership of the slug's business;
5. signature;
6. `assistant_surfaces`;
7. allowed operation;
8. values only for the descriptor's fields;
9. `prepareOperation`:
   - fresh actor;
   - module and catalog source;
   - the writer's parse;
   - the current record re-read.

A calculation is **recomputed on the server**:
- the verified price comes from the product re-read now, not the descriptor;
- the editable inputs come from the client, within the signed limits;
- `apply.output` becomes the operation input.

**Response:**
```json
{ "status": "prepared", "preview": { "title": "Ndrysho produktin", "subject": "Puzzle", "fields": [{ "label": "Çmimi", "before": "2200", "after": "1870" }] }, "token": "<encrypted ticket>", "expiresAt": "2026-12-12T12:10:00.000Z" }
{ "status": "invalid", "error": "Vendos emrin e produktit (të paktën 2 karaktere)." }
{ "status": "stale", "error": "Çmimi aktual ndryshoi nga llogaritja: 2300 ALL. Rishiko llogaritjen." }
```
HTTP: 403 for denied or a tampered signature, 404 for off, 400 for invalid.

## 5. Confirmation and results (existing)

`POST /api/business-assistant {mode:"confirm", token}`. Results, as today:
- **success:** `{message, path}`;
- **already completed:** the stored result, with nothing done again;
- **in progress or uncertain:** an error saying to check;
- **expired or another person:** "Konfirmimi ka skaduar…";
- **stale record:** the writer's error.

## 6. States and persistence

| State | Where it lives | On reload |
|---|---|---|
| Calculator inputs | panel only | the stored values (datasets), without controls: descriptors are not stored |
| Form draft | panel only | the empty or suggested form, never submitted |
| Prepared operation | token in the panel (10 minutes) | gone; a new prepare is needed |
| Confirmed or executed | confirm turn stored; receipt `completed` | completed, never runnable again |
| Failed or uncertain | receipt `uncertain`; error turn | shown as is, no false success |
| Expired | ticket expired | refused by `openTicket` |

**A changed form after prepare:** the panel must drop the token and prepare again. Since the token's input is the
prepared input, confirming an old token can only apply the values its preview showed.

## 7. For Desktop

- Render the form and calculation descriptors (proposed protocol homes: a `form` and a `calculation` component, or
  data). Keep the signature opaque.
- Recompute with `calculate()` from `@/lib/calculations`.
- Call the prepare route; show `preview` with the existing confirmation card; confirm with the existing confirm mode.
- Drop the token on any change and on expiry.

## 8. Implementation status on this branch

All of the above is implemented:
- `lib/calculations`;
- `calculation-reader.ts` and the `calculation` reader;
- `operation-forms.ts`;
- the form branch in the planner (`offeredForm`);
- `operationTicket` (factored out of the planner);
- `POST /api/business-assistant/operation`;
- signing through `signDescriptor` / `verifyDescriptor`.

Tracking: `assistant.operation_form` (offered, prepared, off, invalid, stale, denied).

## 9. Integration (2026-12-12, branch `integration/assistant-phase4b`)

The backend (`feat/assistant-action-foundation`) and the presentation side (`feat/assistant-interactive-actions`) were
merged onto the main branch including Gazmir's commits up to 0d61e87f. There is one path for each concern:

| Concern | The one implementation |
|---|---|
| Planner | `planRequest` (no second planner, no keyword routing); forms come from an operation proposal with `form:"true"`, calculations from the `calculation` reader |
| Operations, validation | the operation catalog and `prepareOperation` / `executeOperation` (`lib/actions/operations`) |
| Calculations | `lib/calculations` on the server (reader, prepare route, active view) and in the browser (`registryCalculate`); the lab uses the same registry |
| Descriptor → protocol | `action-datasets.ts`: `calculationDataset`, `formDataset`, `formSurface` (the only conversion; inputs `source` → `origin`, units from `CALCULATOR_SPECS`, money currency from the descriptor or the form's currency field via `currencyField`) |
| Prepare | `POST /api/business-assistant/operation` (unchanged contract) |
| Confirm, execute | the durable confirm turn (`mode:"confirm"` → `persistedTurn` → `executeTicket` → `executeOperation`, idempotent claim) |
| Presentation | `calculator` / `form` components through `ActionProvider`; the panel passes the live reply's signed descriptors; stored replies are read-only |
| Persistence | the conversation store as before: the form is stored as a surface block; descriptors and tickets are never stored |

**Live vs. history.** Only the newest planner reply, identified by its request id, is live. Its signed descriptors stay
in panel state (`liveActions`), never in storage. After a reload, in another conversation or on an older reply, the
same datasets render without controls. Once a change from it is completed or uncertain, the reply refuses to prepare again.

**Structured outcomes.** `lib/actions/operations/outcome.ts` tags an error where the code knows what it means:
- refused before the claim (access revoked, input invalid, claim not obtained) or a ticket of another person or business → `failed`;
- the ticket's time passed → `expired`;
- a claim already running, or a failure after the claim (the receipt is marked uncertain) → `uncertain`.

The confirm route returns `{error, outcome:{status}}`; the stored interrupted message carries `outcome.status`
`failed`/`expired` with neutral text, and otherwise stays "not confirmed". An untagged error is uncertain. Success is
never read from text. The live check at Zana showed that the database accepted an `outcome` only on
`backend_outcome` messages. So these writes were refused (as `read_failed` always had been), and the turn stayed unconfirmed.
The server now stores the text without the outcome when that happens; migration `20261222120000_interrupted_message_outcome`
allows the outcome on interrupted messages.

**Continuity.** A changed calculator reports `{dataset, calculation (signed), inputs (editable only)}` as the active view.
The server (`checkCalculationView`) does four things:
- verifies the signature for this business;
- refuses changed verified inputs;
- recomputes with `lib/calculations`;
- gives the planner the values plus a notice that nothing was changed.

"Apply this discount" after 15% → 25% therefore plans with 25%. The change still only becomes a proposal: the
operation is prepared and previewed, and the owner confirms it. Applying from the calculator itself sends only editable
inputs; the server re-reads the product's price and answers `stale` if it changed.

**Switches.** No new switch or migration. Forms and calculations need both `ASSISTANT_INTERACTIONS=on` and
`assistant_surfaces` for the business (Zana Store and Agjenti today); with either off, the planner prepares operations
exactly as before. Production values are unchanged.

**Evidence.** Everything above is tested deterministically, with the model's output mocked. Visual check in the
synthetic lab: desktop light, 390 px dark. Not shown with a real model or a real business: no paid calls were made.
