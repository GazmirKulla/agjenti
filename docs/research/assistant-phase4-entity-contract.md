# Assistant Phase 4: entity data contract (proposal, 2026-12-12)

Branch `feat/assistant-entity-intelligence` (data and readers). The Desktop session owns the presentation protocol,
the renderer and Phase 4a UX. This document says what the readers hand over, which existing protocol shapes they use,
and the small additive protocol changes proposed for Desktop to accept, change or refuse. **No shared protocol file is
changed on this branch.**

## 1. Ownership and rules

| Concern | Owner |
|---|---|
| `src/lib/presentation/protocol.ts`, `validate.ts`, `composition.ts`, renderers, components | Desktop |
| Readers (`readers.ts`, `reader-contracts.ts`), dataset adapters (`reader-datasets.ts`), analytics catalog and SQL | this branch |

Rules every adapter follows:
- **Server facts only.** Every id, name, number, image and status comes from a server read for the requesting
  business. The model never writes an id, an image, a route or a value; a composition can only bind what is offered.
- **Authorization first.** A reader runs only after the Assistant's own checks: session, membership, role
  (`authorize: "owner" | "operation"`), the module the reader needs, and any switch. Nothing crosses tenants.
- **Minimal personal data.** Customer datasets carry the display name or username. Phone, address and email values
  are not offered; the detail says *which* contact fields exist and who recorded them.
- **Evidence classes stay apart.** `records` (written by the system or staff when it happened), `declared` (the
  customer said it, format-checked), `ai_reading` (the agent's interpretation). Different classes are different
  datasets, never one table.
- **Unknown is not zero.** A value whose source does not cover the period is `null` with a note; `provenance.partial`
  is true for any incomplete dataset.

## 2. What exists and is reused unchanged

| Need | Shape | Component |
|---|---|---|
| Entity collection (products, customers, orders, questions) | `records` (`entity`, `fields`, `rows[{handle, id, values}]`, `total`) | `table`, `comparison`, `plot` |
| Entity detail | one `records` row for the entity's own fields, plus `scalar` / `series` / `steps` for its metrics and history | `table`, `metric`, `chart`, `timeline` |
| Workflow structure | `graph` (`nodes[{key,label,kind}]`, `edges`) | `diagram` |
| Readiness checklist, progress | `steps` (`done` / `current` / `pending` / `failed`) | `timeline` |
| Findings and follow-ups by kind | `distribution` (as today) | `status` |

Dataset keys follow `[a-z][a-z0-9_]{0,47}` and are stable for the same read: `products`, `customers`, `orders`,
`product_<8 hex>`, `customer_<8 hex>`, `workflow_<flow>`, `readiness`.

## 3. Readers and adapters on this branch

| Source | Kind | Datasets |
|---|---|---|
| Product search (Step 1a `search` kind `product`) | adapter | `products`: records, entity `product`: name, price (money when one currency, else text), status |
| Customer search (`search` kind `customer`) | adapter | `customers`: records, entity `customer`: name, first recorded |
| Order search (`search` kind `order`) | adapter | `orders`: records, entity `order`: number, status, total (money when one currency, else text), date |
| `product_detail` (new reader) | reader | product record; units ordered and customers who ordered (verified); product interest by evidence class (section 5) |
| `customer_detail` (new reader) | reader | customer record (verified); orders placed and value per currency (verified); declared contact fields present (declared); buying interest (AI reading) |
| `order_detail` (exists) | reader | items, total, path (`steps`) as today |
| `workflow` (new reader) | reader | `graph` of the published process (own visual workflow, or the automatic one) |
| `readiness` (new reader) | reader | `steps`: what the automatic process can do now and what is missing |
| `follow_up`, `discovery` (exist) | reader | unchanged |

## 4. Proposed additive protocol changes (for Desktop to decide)

None is required for the data above to render with today's components. Each makes the entity components better and is
optional and backward compatible.

**P1. Image field type.** `FIELD_TYPES` gains `"image"`. A row value for an image field is an object
`{ "src": string, "alt": string }`, where `src` is checked by the server to be this business's own storage object
(`<SUPABASE_URL>/storage/v1/object/public/product-images/<businessId>/…`). The validator should re-check the prefix
against the dataset's `provenance.businessId`. Until accepted, adapters do not send images.
```ts
// proposed
values: z.record(z.string(), z.union([z.string().max(300), amount, z.null(),
  z.strictObject({ src: z.url().max(500), alt: z.string().max(120) })]))
```

**P2. Navigation by entity, not by URL.** No `href` in datasets. The renderer maps `(entity, id)` to a route from a
fixed table it owns, under the current business slug:
`product → /b/<slug>/products/<id>`, `customer → /b/<slug>/customers/<id>`, `order → /b/<slug>/orders?id=<id>`,
`knowledge → /b/<slug>/knowledge`. A row whose id is not that entity's own (an order line row, whose id is the order)
uses its dataset's `entity`. The server guarantees each row id belongs to the business (it read it).

**P3. Evidence class on provenance.** `Provenance.evidence?: "records" | "declared" | "ai_reading"`. Today the class is
written into the dataset label ("… (interpretim i AI)"), as §19.21 did for analytics.

**P4. Coverage on provenance.** `Provenance.coveredFrom?: string` (ISO date in the business zone): before it nothing
is recorded. Today a scalar carries it in `note` and the reader's fact says it.

**P5. Field types `date` and `status`.** `date` values are `YYYY-MM-DD` strings formatted by the renderer in the
business zone; `status` values are short server labels with an optional tone map on the field
(`tones: Record<string, Tone>`). Today both are `text`.

## 5. Product interest (Workstream B)

Recorded from what the customer agent's committed turn already produced, without any model call:

| Class | Source on the turn | Meaning | Evidence |
|---|---|---|---|
| `presented` | `turn.presentedProducts` (server-rendered catalog reference in the reply) | the agent showed the product | records |
| `referenced` | `referencedProductIds` (the customer shared the business's own post, replied to its story or quoted a product photo; matched by id only) | the customer pointed at the product | records |
| `requested` | an order process instance for the product appeared in the turn's state (`runtime.instances[].productWorkflow.productId`) | the customer started ordering it | ai_reading (product chosen by the agent's reading, checked against the catalog) |

Each row keeps whether the same turn carried buying interest (`with_interest`, AI reading). Ordered products and
units come from orders (`items.units`, `customers.ordering`); no class is a sale and no rate between them is
computed. A product mentioned only in free text is **not** recorded: matching names in text would be a phrase
heuristic, and a reading of it needs a model call.

## 6. Synthetic fixtures

Every fixture below is synthetic (`provenance.synthetic` is omitted because they illustrate production adapters).

**Product collection**
```json
{
  "products": {
    "shape": "records",
    "provenance": { "reader": "assistant.search.product", "businessId": "11111111-1111-4111-8111-111111111111", "generatedAt": "2026-12-12T09:00:00Z", "timezone": "Europe/Tirane", "partial": false },
    "label": "Produktet që përputhen · 3 nga 3",
    "entity": "product",
    "fields": [
      { "key": "name", "label": "Produkti", "type": "text" },
      { "key": "price", "label": "Çmimi", "type": "money", "currency": "ALL" },
      { "key": "status", "label": "Statusi", "type": "text" }
    ],
    "rows": [
      { "handle": "r1", "id": "22222222-2222-4222-8222-222222222221", "values": { "name": "Puzzle me Personazhe", "price": 2200, "status": "Aktiv" } },
      { "handle": "r2", "id": "22222222-2222-4222-8222-222222222222", "values": { "name": "Foto në Puzzle", "price": 2700, "status": "Aktiv" } },
      { "handle": "r3", "id": "22222222-2222-4222-8222-222222222223", "values": { "name": "Kuti dhuratë", "price": 500, "status": "Arkivuar" } }
    ],
    "total": 3
  }
}
```

**Product detail** (record, verified metrics, interest by class)
```json
{
  "product_22222222": {
    "shape": "records", "provenance": { "reader": "assistant.reader.product_detail", "businessId": "11111111-1111-4111-8111-111111111111", "generatedAt": "2026-12-12T09:00:00Z", "timezone": "Europe/Tirane", "partial": false },
    "label": "Puzzle me Personazhe", "entity": "product",
    "fields": [{ "key": "name", "label": "Produkti", "type": "text" }, { "key": "price", "label": "Çmimi", "type": "text" }, { "key": "status", "label": "Statusi", "type": "text" }, { "key": "stock", "label": "Stoku", "type": "text" }],
    "rows": [{ "handle": "r1", "id": "22222222-2222-4222-8222-222222222221", "values": { "name": "Puzzle me Personazhe", "price": "2 200 ALL · 25 EUR", "status": "Aktiv", "stock": "Pa ndjekje stoku" } }],
    "total": 1
  },
  "product_22222222_units": {
    "shape": "scalar", "provenance": { "reader": "assistant.reader.product_detail", "businessId": "11111111-1111-4111-8111-111111111111", "generatedAt": "2026-12-12T09:00:00Z", "timezone": "Europe/Tirane", "partial": false },
    "label": "Njësi të porositura · 30 ditët e fundit", "unit": "count", "value": 32
  },
  "product_22222222_interest": {
    "shape": "records", "provenance": { "reader": "assistant.reader.product_detail", "businessId": "11111111-1111-4111-8111-111111111111", "generatedAt": "2026-12-12T09:00:00Z", "timezone": "Europe/Tirane", "partial": true },
    "label": "Klientë sipas llojit të evidencës · 30 ditët e fundit (regjistrohet nga 20 dhjetor)", "entity": "product",
    "fields": [{ "key": "evidence", "label": "Evidenca", "type": "text" }, { "key": "customers", "label": "Klientë", "type": "count" }],
    "rows": [
      { "handle": "r1", "id": "22222222-2222-4222-8222-222222222221", "values": { "evidence": "Agjenti e paraqiti", "customers": 14 } },
      { "handle": "r2", "id": "22222222-2222-4222-8222-222222222221", "values": { "evidence": "Klienti e tregoi (postim, story, foto)", "customers": 5 } },
      { "handle": "r3", "id": "22222222-2222-4222-8222-222222222221", "values": { "evidence": "Klienti nisi porosinë (interpretim i AI)", "customers": 3 } }
    ],
    "total": 3
  }
}
```

**Customer detail** (verified, declared and AI apart)
```json
{
  "customer_33333333": {
    "shape": "records", "provenance": { "reader": "assistant.reader.customer_detail", "businessId": "11111111-1111-4111-8111-111111111111", "generatedAt": "2026-12-12T09:00:00Z", "timezone": "Europe/Tirane", "partial": false },
    "label": "Ana · regjistri", "entity": "customer",
    "fields": [{ "key": "name", "label": "Klienti", "type": "text" }, { "key": "channel", "label": "Kanali", "type": "text" }, { "key": "since", "label": "Që nga", "type": "text" }, { "key": "orders", "label": "Porosi të bëra", "type": "count" }],
    "rows": [{ "handle": "r1", "id": "33333333-3333-4333-8333-333333333331", "values": { "name": "Ana", "channel": "Instagram", "since": "1 nëntor 2026", "orders": 3 } }],
    "total": 1
  },
  "customer_33333333_value_all": {
    "shape": "scalar", "provenance": { "reader": "assistant.reader.customer_detail", "businessId": "11111111-1111-4111-8111-111111111111", "generatedAt": "2026-12-12T09:00:00Z", "timezone": "Europe/Tirane", "partial": false },
    "label": "Ana · vlera e porosive të bëra", "unit": "money", "currency": "ALL", "value": 6600
  },
  "customer_33333333_declared": {
    "shape": "records", "provenance": { "reader": "assistant.reader.customer_detail", "businessId": "11111111-1111-4111-8111-111111111111", "generatedAt": "2026-12-12T09:00:00Z", "timezone": "Europe/Tirane", "partial": false },
    "label": "Ana · të dhëna që dha vetë klienti", "entity": "customer",
    "fields": [{ "key": "field", "label": "Fusha", "type": "text" }, { "key": "state", "label": "Gjendja", "type": "text" }],
    "rows": [{ "handle": "r1", "id": "33333333-3333-4333-8333-333333333331", "values": { "field": "Qyteti", "state": "E dhënë" } },
      { "handle": "r2", "id": "33333333-3333-4333-8333-333333333331", "values": { "field": "Telefoni", "state": "E dhënë" } }],
    "total": 2
  },
  "customer_33333333_interest": {
    "shape": "records", "provenance": { "reader": "assistant.reader.customer_detail", "businessId": "11111111-1111-4111-8111-111111111111", "generatedAt": "2026-12-12T09:00:00Z", "timezone": "Europe/Tirane", "partial": false },
    "label": "Ana · interesi i fundit (interpretim i AI)", "entity": "customer",
    "fields": [{ "key": "state", "label": "Çfarë pasoi", "type": "text" }, { "key": "at", "label": "Kur", "type": "text" }],
    "rows": [{ "handle": "r1", "id": "33333333-3333-4333-8333-333333333331", "values": { "state": "U bë klient", "at": "3 dhjetor 2026" } }],
    "total": 1
  }
}
```

**Workflow graph**
```json
{
  "workflow_auto_order": {
    "shape": "graph", "provenance": { "reader": "assistant.reader.workflow", "businessId": "11111111-1111-4111-8111-111111111111", "generatedAt": "2026-12-12T09:00:00Z", "timezone": "Europe/Tirane", "partial": false },
    "label": "Procesi: Porosi",
    "nodes": [{ "key": "n1", "label": "Fillimi", "kind": "start" }, { "key": "n2", "label": "Zgjedh produktin", "kind": "step" },
      { "key": "n3", "label": "Konfirmimi", "kind": "confirm" }, { "key": "n4", "label": "Përfundon", "kind": "end" }],
    "edges": [{ "from": "n1", "to": "n2" }, { "from": "n2", "to": "n3" }, { "from": "n3", "to": "n4", "label": "po" }]
  }
}
```

**Readiness checklist**
```json
{
  "readiness": {
    "shape": "steps", "provenance": { "reader": "assistant.reader.readiness", "businessId": "11111111-1111-4111-8111-111111111111", "generatedAt": "2026-12-12T09:00:00Z", "timezone": "Europe/Tirane", "partial": false },
    "label": "Çfarë mund të bëjë Agjenti tani",
    "steps": [{ "key": "orders", "label": "Merr porosi", "state": "done" }, { "key": "orderstatus", "label": "Tregon statusin e porosisë", "state": "done" },
      { "key": "bookings", "label": "Rezervon · mungojnë shërbimet", "state": "pending" }]
  }
}
```

## 7. Interaction continuity (Workstream D): client requirement

The server accepts the view the owner is looking at with the next message, in the existing `uiContext`:
```json
{ "uiContext": { "page": "home", "entryPoint": "home",
  "activeView": { "dataset": "an_3f2a…", "query": { "reader": "analytics", "args": { "metric": "orders.count", "period": "this_month" }, "signature": "<64 hex>" },
    "change": { "period": "last_n_days", "days": 7 } } } }
```
`query` is the signed descriptor already stored in `surface.queries`; `change` is the locally applied change in the
`QueryChange` form the interaction route takes. The server verifies the signature for the business, applies the change
through the same catalog, checks the analytics contract and gives the planner only the checked arguments; it never
takes a value from the client. **Desktop:** when a view is changed, keep `{dataset, query, change}` of the latest
changed view in the panel and send it with the next message; clear it when the view is reset to the original.

## 8. Implementation status on this branch (2026-12-12)

- **Implemented:** the readers and adapters of §3, the product-interest recording and metrics of §5, and the server
  side of §7. Dataset keys are as in §2. Customer and product detail metrics come from `runAnalytics`, so they are
  missing (`reason`), never zero, when the analytics switch or a module is off.
- **For Desktop:** P1–P5 (§4) and the client side of §7. Nothing on this branch depends on them. Until they land,
  images and navigation targets are not sent, and the evidence class is written in labels.

## Integration status (2026-12-12)

Integrated with the Phase 4a presentation protocol in `integration/assistant-phase4a` (audit §19.26):
- readiness emits `checklist`, not `steps`;
- workflow graphs carry `origin`;
- entity records carry roles, `linked`, dates, groups, evidence and currency measures;
- photos travel in `ReaderOutput.media`, never in the planner's facts;
- product-interest coverage starts at the writer's first accepted turn instead of the migration time.

§7 (`uiContext.activeView`) is implemented on the client.
