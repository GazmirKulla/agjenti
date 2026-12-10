# Generative UI across Agjenti.app: assessment, architecture and plan

Status: research and architecture proposal (2026-12-10), **revised the same day after a critical review
(Part II, §15–§21)**. Part II supersedes the decision in §1, the "predefined views only" design in §6 and
the framework verdicts in §11 wherever they disagree. Nothing here is implemented. No code, database,
migration or production setting was changed. No paid model run was made. The measurements in Part II come
from a throwaway harness on synthetic data, kept outside the repository (§17.1).

**Prototype (2026-12-10, uncommitted):** the §19 proof of concept is built as an isolated, development-only
lab at `/lab/presentation` (a 404 in production) on synthetic data: protocol, validator, text form and
formatter in `src/lib/presentation/`, renderer `src/components/business-assistant/presentation-surface.tsx`. The live-model evaluation
waits for approval: `docs/research/generative-ui-live-eval-plan.md`.

**Scope (owner decisions, 2026-12-10; these override anything below that says otherwise):**

1. **Where:** Generative UI is for the business **Assistant inside the owner's panel (web)** only. The
   users are the business owner and the agents acting for the business. There are no employees, and no
   "Employee Assistant" or employee role is planned.
2. **Customer Agent unchanged:** the agent on Instagram and WhatsApp keeps working as today: text plus the
   existing product photos. No chart, table or timeline is lowered to customer channels, and **no
   server-rendered PNG or chart image is ever sent to customers**. In the owner's words: "duam qe kjo gje
   te behet brenda asistentit te biznesit, jo ti degohet klientit nje imazh png".
3. **Revenue later:** revenue and conversion calculation is a later step. No revenue or conversion visual
   is part of any phase; the revenue reader is listed only as future work (§14).
4. **Native app: not decided.** It stays an open question (§14).

The data the Assistant shows still comes from every module (Products, Orders, Bookings, Knowledge,
Inbox, Workflows, Reports), but it is shown only inside the Assistant panel. Sections that describe
channels, the Customer Agent or the native app are kept where they record the audit (§2), and are marked
out of scope where they proposed work.

Contents

1. Summary and decision
2. Current assessment (what already exists and can be reused)
3. Principles (from AGENTS.md and from the audit)
4. Architecture
5. Protocol and registry specification (with TypeScript and Zod)
6. Presentation intelligence
7. Integration across agents and modules
8. Rendering surfaces and the compatibility matrix
9. Data grounding and security model
10. Streaming, persistence and replay
11. Technology research and the build-versus-adopt decision
12. Evaluation framework
13. Incremental roadmap (Phases 0–5)
14. Open questions and risks

Part II: critical review and revised decision

15. Selection or composition: what the first design actually was
16. Model calls on today's turn paths, and how presentation can reuse a call
17. Measured comparison of five formats (synthetic data)
18. A2UI 1.0 and json-render re-evaluated: rendering, transport and model execution
19. Read-only proof of concept design
20. Smallest viable integration (no migration, no parallel renderer)
21. Revised recommendation and trade-offs

---

## 1. Summary and decision

> **Revised (Part II, §21).** The first design below let the model only *pick* among predefined views.
> That is model-assisted selection, not composition. The revised decision is that the model composes
> layouts itself from registered primitives. Every data-bearing property is a binding that strict
> structured outputs restrict to the datasets the server offered for that turn, so the model still cannot
> write a value. The model output and storage use an A2UI 1.0-shaped profile with a bind-only custom
> catalog. Rendering keeps our own React components. Model execution stays in `lib/ai/model.ts`.
> Part I is kept for the parts that still hold: grounding, security, persistence and evaluation.

The ChatGPT demo shows a model that *writes* the UI, including its numbers ("86 orders, 64 completed")
and a promotion simulator whose formula it made up. Agjenti.app must not copy that model. The platform
already took the safer path for the Assistant: **the server builds data blocks from data it read itself;
the model never writes a block's numbers, names or prices** (`src/lib/business-assistant/blocks.ts`).

The proposal generalizes that rule into a platform protocol:

- **Data comes from the server and presentation is chosen against the data.** Authorized server readers
  produce typed, provenance-stamped *datasets*. A *presentation tree* (layout, text, cards, metrics,
  charts, tables, timelines, diagrams, comparisons, progress, inputs, forms, buttons) refers to those
  datasets by binding. It never carries values the server has not produced.
- **The model only chooses, in the call it already makes.** Existing structured outputs gain an optional
  `presentation` field: which of the server's *offered views* to use and in what arrangement, with evidence.
  When the field is absent or invalid, a deterministic presenter chooses from the **shape of the data**
  (not from the words of the request). There is no extra model call and no keyword-to-component map.
- **There is one protocol, one registry and one renderer: the Assistant panel on the web.** Every surface
  also has a text form (history, copy, model input, clients that cannot render it), built from the same
  bindings. The Customer Agent on Instagram and WhatsApp is not changed (scope decision 2).
- **Interaction never bypasses actions.** A button or form in a tree carries a server-issued reference
  to an existing proposal or operation (the current `Ticket` / operations `prepare → preview → confirm`
  path). It never carries raw operation input. Local state (for example a simulator slider) runs only
  server-registered calculators over bound data. It never runs model-written formulas, JS or HTML.
- **Build versus adopt: build a thin in-house protocol on Zod**, modelled on A2UI's concepts (catalog,
  flat component list with ids, data model kept apart from components, a text fallback). It can be
  exported to A2UI later. Do not adopt json-render, the Vercel AI SDK, Recharts, React Flow or Mermaid now
  (see §11).

The current `blocks` (v1: `metrics`, `table`, `chart`, `rich_text`) become the first registry entries.
Phase 1 is a migration of what exists, not a second system. After the owner's decisions the path is:
Phase 1 moves the existing blocks to the protocol; Phase 2 adds composition; Phase 3 adds interaction
and local state; Phase 4 adds authorized actions. All of it happens inside the owner's Assistant panel.

---

## 2. Current assessment

### 2.1 Response pipelines

| Pipeline | Where | Model I/O | Output reaching the user |
|---|---|---|---|
| Owner Assistant (Zana / Asistenti) | `src/lib/business-assistant/service.ts`, `request.ts`, `model.ts`, `/api/business-assistant/*` | `structured()` with Zod contracts (`src/lib/ai/model.ts`) | `{ message, blocks?, proposal? }` JSON; `panel.tsx` renders it |
| Customer Agent | `src/lib/orchestration/run-turn.ts` → `respond.ts` → `reply-contract.ts` | Zod `process_reply` contract per turn (`answer`, `prompts`, …) | Plain text with server-filled slots (`[[product:id]]`, `[[price:id:variant]]`) → Instagram / WhatsApp senders |
| Owner reply suggestions (Inbox) | shares `pjeset/paraqitja.md` with the customer reply | structured | text |
| Attention / proactive actions | `attention-*`, `proactive-actions-service.ts` | structured | findings + `proposed-action.tsx` stages |
| Chat Lab | `src/lib/chat-lab/*`, `src/components/chat-lab/chat-lab.tsx` | the Customer Agent in isolated execution | text, transcripts, evidence |
| Mobile (native) | `/api/mobile/*` (home, inbox, …), `src/lib/native/embedded.ts` | none for presentation; reads only | JSON for the native app; some screens embed the web app (`AgjentiNative/2.0` UA) |

Findings:

- **There is no streaming.** `structured()` and `text()` are non-streaming Responses API calls with a
  timeout and no hidden retries. The customer turn has a 50 s budget. The Assistant writes a pending
  request (`write_assistant_conversation` `begin`) and then `finish`es it. Progress is shown as a pending
  state, not as partial tokens.
- **There is one model port.** Every call goes through `src/lib/ai/model.ts`, with Zod →
  strict JSON schema (`model-schema.ts`), usage metering and failure reasons. Any presentation field must
  ride on these calls.
- **The model reads typed requests, and the server builds the representation.** For example, the
  `search` action (`fields.search = kind, query, filters, group_by, sort`) is read by the model, and
  `search-blocks.ts` turns the server's result into a `TableBlock`. The order chart works the same way:
  `report-chart.ts` reads `{range, kind, evidence}` with Zod, checks the evidence against the request,
  re-verifies access before and after `loadBusinessReport`, and builds `metricChart()`. **This is already
  the right split** between semantic choice (model) and data and representation (server).

### 2.2 Structured outputs and presentation contracts

- **Model contracts** are on Zod (memory: all model-output contracts migrated; `modelJsonSchema` strips
  refinements so the model sees only the shape).
- **Presentation contracts are hand-written validators, not Zod:** `blocks.ts` (`parseBlocks`,
  `storableBlocks`, `MAX_BLOCKS=4`, `MAX_METRICS=8`, `MAX_COLUMNS=6`, `MAX_TABLE_ROWS=60`,
  `MAX_BLOCKS_BYTES=64 KiB`, dashboard-only `href`), `charts/model.ts` (`readChart`: ≤366 categories,
  ≤6 series, finite non-negative values, `null` = unavailable, never zero), `rich-text.ts`
  (`readRichText`: depth ≤16, item budget 12 000, safe `https?` links only).
- Every block has a **text lowering**: `blockText()` / `chartText()`. Stored message text ends with a
  bounded text appendix (`blockReply`), and `blockCaption()` hides it again when the block renders.
  This is the protocol's fallback rule, and it already exists.
- **Catalog slots** in the Customer Agent (`catalog-presentation.ts`, `entity-bridge`): the model writes
  `[[product:id]]` / `[[price:id:variant]]`, and the server fills names and prices from the catalog. An
  unknown variant is never guessed. This is **semantic data binding for text** and is the model for
  bindings in the tree.

### 2.3 Rendering and design system

- `AssistantMessageBody` (`message-blocks.tsx`) renders metrics (with dashboard deep links), tables
  (5 rows inline, a modal with all rows, and a card list on mobile), charts and rich text. It parses the
  stored JSON again before rendering.
- `DataChart` (`components/charts/data-chart.tsx`) is **one custom SVG renderer for pages and chat**:
  line, bar and stacked charts, a legend, an accessible `<title>`, a value picker, a "Shiko si tabelë"
  table view, empty-state texts, a modal expansion, and colours from tokens (`--accent`, `--success`, …).
  It needs no chart library.
- Report pages (`dashboard/report-parts.tsx`, `trend-chart.tsx`) and the Assistant use the same
  `ChartData` and `metricChart()`.
- Workflows: `visual-graph.tsx` / `visual-editor.tsx` are custom graph renderers (not React Flow) over
  `VisualGraph` (`lib/workflows/visual/types.ts`), with simulation and diff.
- Forms: `ElicitationForm` (adapted from MIT assistant-ui) covers text and choice fields for booking
  elicitation, and the surrounding ActionForm owns submission and the receipt.
- Design system: the `--ui-*` tokens in `workspace-standard.css` (`--ui-text`, `--ui-card-radius`,
  `--ui-control-h`, 44 px controls on mobile, `--ui-chat-image`, …), `.btn`, `.field`, `.data-table`,
  `SettingsCard`/`SettingsRow`, `PageHeading`. Dark mode comes from `html[data-resolved="dark"]` with
  semantic colour variables.

### 2.4 Confirmation and action execution

- An Assistant proposal → `Preview {title, fields[before/after], notice}` → an encrypted **`Ticket`**
  (`ticket.ts`: purpose, userId, businessId, `expires`, action, before/values, versions) → confirmation.
  `assertEnabled` checks modules and the catalog source.
- `actions/operations/service.ts`: the operation catalog with `prepare` snapshots, revision checks
  ("Mësimi ndryshoi. Rishqyrtoje."), workflow tickets bound to business, user and expiry, and receipts.
- `proposed-action.tsx` shows the stages recommendation → proposed → approved → executed → verified and
  maps the server state codes (`rejected`, `expired`, `failed`, `uncertain`) to text.
- Conversation writes are idempotent (`request_id` + fingerprint, revision fencing, `migo_busy`).

**Reuse:** an interactive component must end in exactly this path. A button carries a proposal or
ticket reference that already exists, or it asks the server to *prepare* one.

### 2.5 Channels

| Channel | Sender | Supported today | Platform capability not used today |
|---|---|---|---|
| Instagram DM | `instagram/send.ts`, `split-text.ts`, `bold-text.ts` | text split at **1000 bytes**, *bold* → Unicode bold letters, image attachment then caption | quick replies (inbound parsing exists: `__fixtures__/quick-reply.json`), generic template (cards with image and buttons), 24 h window |
| WhatsApp Cloud API | `whatsapp/api.ts` | text ≤4096 chars, image with caption ≤1024 | interactive *reply buttons* (≤3), *list* (≤10 rows), CTA URL; templates outside 24 h |
| Web dashboard | React | everything in §2.3 | — |
| Native app | `/api/mobile/*` JSON + embedded web views | the home cards, inbox and notifications as JSON | an Assistant protocol renderer (today it embeds the web view) |
| Push notifications | `mobile/notifications.ts` | title + body | — |

Both messaging channels show **text, images and, optionally, a small set of reply buttons**. (Audit
only: by the owner's decision the Customer Agent stays text plus product photos, and nothing from this
capability is sent on these channels.)

### 2.6 Tracking

`src/lib/tracking/capabilities.ts` registers each capability (for example `assistant.report_chart`
with entry `requested` and point `read_failed` with a reason code). `src/lib/agent-report/capabilities.ts`
holds the honest assessment ("ende pa provë live me AI"). The presentation capability must register
itself the same way (§12).

### 2.7 Gaps

1. The presentation types are Assistant-local (`lib/business-assistant/blocks.ts`), so other agents
   cannot use them.
2. There is no composition: blocks are a flat list of at most four.
3. There is no component for timelines, comparisons, progress, diagrams, status summaries, cards with
   images, or button groups in chat.
4. The Customer Agent has no structured presentation (out of scope: it stays text plus product photos).
5. The validators are hand-written and duplicated in style, and they are not Zod.
6. Stored blocks have no versioned fallback rule beyond the text appendix (needed when the panel's
   renderer is older than a stored surface).
7. The chosen dataset is not recorded with the message (`generatedAt` sits in the prose: "Kontrolluar: …").
8. Report readers cover counts only (inbound, AI replies, orders, bookings, customers). There is no
   revenue reader (future work, §14).

---

## 3. Principles

From AGENTS.md and the audit, each rule is binding on the design:

1. **The model never writes data values** into UI. Numbers, names, prices, states and dates come from
   authorized server readers. The model's prose stays prose and is never promoted to verified data
   (this is already the `rich_text` rule).
2. **No language heuristics.** There are no keyword → component maps and no regex over the request to
   pick a chart. The choice is either a typed field in the existing structured output (semantic, with
   evidence) or a deterministic function of the *data shape*. Shape rules
   ("a time series with ≥3 points") are code-level determinism about data, not interpretation of language.
3. **No extra model calls** for presentation.
4. **Display never authorizes.** Generated UI cannot create, widen or skip a confirmation.
5. **One source of truth.** v1 blocks migrate into the protocol. There is no parallel renderer and no
   parallel orchestration.
6. **Everything is bounded and validated twice**, when stored and when rendered. Invalid nodes are
   dropped, and the text fallback remains.
7. **No executable content.** No model JS or HTML, no `dangerouslySetInnerHTML`, no Mermaid or markup
   strings from the model, and no external URLs except allow-listed media.
8. **Meaning is invariant between the panel and the text form.** The text form may shorten (and must say
   so) but never reorders, re-ranks or changes values.

---

## 4. Architecture

### 4.1 Layers

```mermaid
flowchart TB
  subgraph Agents["Agents (existing pipelines, unchanged orchestration)"]
    A1[Owner Assistant<br/>service.ts]
    A4[Proactive / Attention<br/>shown in the Assistant]
  end
  subgraph Data["Grounded data layer (server)"]
    R1[Authorized readers<br/>reports, search, orders, bookings,<br/>knowledge, workflows]
    DS[(Dataset<br/>typed + provenance)]
  end
  subgraph Pres["Presentation layer: lib/presentation"]
    OFF[Offered views<br/>per dataset kind]
    CH[Chooser<br/>model hint ∘ shape rules]
    TREE[Presentation tree<br/>bindings, not values]
    VAL[Validator<br/>Zod + bounds + bindings]
    RES[Resolver<br/>bind → frozen snapshot]
  end
  subgraph Surfaces["Surface adapters"]
    W[Assistant panel renderer, web<br/>existing components]
    TX[Text form<br/>history, model input, copy]
  end
  A1 & A4 --> R1 --> DS --> OFF --> CH --> TREE --> VAL --> RES
  RES --> W & TX
  CA[Customer Agent: unchanged<br/>text + product photos] ~~~ Agents
  ACT[Actions: prepare → Ticket → confirm<br/>existing operations service] -. referenced by id .- TREE
```

New module: `src/lib/presentation/` (protocol, registry, chooser, validator, resolver, text form), plus
`src/components/presentation/` (the web renderer, which reuses `DataChart`, the `Results` table,
`ElicitationForm`, `Modal`, `.btn` and the tokens). The Assistant-specific `blocks.ts` becomes a v1
adapter that re-exports from the new module during migration.

### 4.2 Execution (one Assistant turn)

```mermaid
sequenceDiagram
  participant O as Owner (Assistant panel, web)
  participant API as /api/business-assistant
  participant M as Model port (structured)
  participant R as Readers (authorized)
  participant P as Presentation
  participant DB as assistant_messages
  O->>API: request + client capability profile
  API->>DB: begin (request_id, fingerprint)
  API->>M: existing contract + optional presentation field (offered views)
  M-->>API: typed reads + presentation hint {view ids, arrangement, evidence}
  API->>R: run reads with user JWT (RLS) + module checks
  R-->>API: datasets (values, generatedAt, scope, partial)
  API->>P: choose(hint, datasets, capabilities)
  P-->>API: validated tree + resolved snapshot + text fallback
  API->>DB: finish (content=text, presentation=snapshot)
  API-->>O: message + presentation
  O->>O: render; unknown node → its text
```

The model call above is the call the Assistant already makes. The presentation field adds a few hundred
schema tokens and no round trip. Where the read happens *after* the model call (as with `search` today),
the model cannot see the values, which is intended: it chooses the view by meaning, and the server fills
it.

### 4.3 Customer Agent turn: unchanged

Out of scope (scope decision 2). `process_reply`, the catalog slots, the Instagram and WhatsApp senders and
the product photos stay exactly as they are. No presentation field is added to the customer contract.

---

## 5. Protocol and registry specification

### 5.1 Representation: JSON tree versus flat list versus markup

| Approach | Example | Streaming | Validation | Model token cost | Injection risk | Verdict |
|---|---|---|---|---|---|---|
| Nested JSON tree | `{type:"stack",children:[…]}` | whole-tree or subtree replace | simple recursive Zod | medium | low (data) | good for storage and replay |
| Flat component list with ids (A2UI style) | `[{id:"n1",type:"row",children:["n2"]},…]` | incremental (`upsert(id)`) | Zod per node + graph check (acyclic, reachable, depth) | medium | low | **best for streaming and stable ids** |
| Markup (JSX / HTML / Markdown / Mermaid) | `<Card><Metric …/></Card>` | text stream | needs a parser; the grammar is a large attack surface | lowest for authoring | **high** (scripts, attributes, URLs) | rejected for model output |
| Model writes values into the JSON (json-render style) | `{type:"metric",value:86}` | yes | schema only, not grounding | high | data falsification | rejected (principle 1) |

**Decision.** The **wire and storage format is a flat list of nodes with ids and a root**, so it can be
upserted incrementally and replayed. The **authoring form inside code** may be nested (builders produce
the flat form). **Data lives in a separate `datasets` map**, and nodes refer to it by binding. Markup is
never accepted from a model. Markdown stays only in the existing `rich_text` parser path for prose.

### 5.2 Envelope

```ts
// src/lib/presentation/protocol.ts (proposed)
import { z } from "zod";

export const PROTOCOL = "agjenti.presentation" as const;
export const VERSION = 2 as const; // v1 = the existing assistant blocks

export const LIMITS = {
  nodes: 64, depth: 6, childrenPerNode: 12, datasets: 8,
  rowsPerDataset: 366, columns: 8, series: 6, textChars: 2000,
  bytes: 64 * 1024, // same as MAX_BLOCKS_BYTES today
} as const;

const Id = z.string().regex(/^[a-z][a-z0-9_]{0,47}$/);

/** Where a value comes from. Only server readers create these. */
export const Provenance = z.strictObject({
  reader: z.string().max(80),          // e.g. "reports.daily", "orders.status"
  businessId: z.uuid(),
  generatedAt: z.iso.datetime(),
  timezone: z.string().max(100).optional(),
  partial: z.boolean(),                // scan limit / budget / more pages
  total: z.number().int().nonnegative().nullable(),
});

export const Envelope = z.strictObject({
  protocol: z.literal(PROTOCOL),
  version: z.literal(VERSION),
  surfaceId: z.uuid(),                 // one per message; stable across stream updates
  root: Id,
  nodes: z.array(z.lazy(() => Node)).max(LIMITS.nodes),
  datasets: z.record(Id, z.lazy(() => Dataset)).refine(d => Object.keys(d).length <= LIMITS.datasets),
  /** Authoritative plain text: history, copy, model input, clients without the renderer. */
  text: z.string().max(12000),
});
```

(The id regex is a *format* check, which AGENTS.md permits. It is not language interpretation.)

### 5.3 Datasets (the data model)

```ts
const Scalar = z.union([z.number().finite(), z.string().max(300), z.boolean(), z.null()]);

export const Dataset = z.discriminatedUnion("shape", [
  z.strictObject({ shape: z.literal("scalar"), provenance: Provenance,
    unit: z.enum(["count", "money", "percent", "duration_min"]), currency: z.string().length(3).optional(),
    value: z.number().finite().nullable(), previous: z.number().finite().nullable().optional() }),
  z.strictObject({ shape: z.literal("series"), provenance: Provenance,
    categories: z.array(z.strictObject({ key: z.string().max(100), label: z.string().max(100) })).max(366),
    series: z.array(z.strictObject({ key: z.string().max(100), label: z.string().max(100),
      unit: z.enum(["count", "money", "percent"]), values: z.array(z.number().finite().nonnegative().nullable()) })).min(1).max(6) }),
  z.strictObject({ shape: z.literal("records"), provenance: Provenance,
    entity: z.enum(["product", "service", "order", "booking", "customer", "conversation", "knowledge"]),
    fields: z.array(z.strictObject({ key: Id, label: z.string().max(200), type: z.enum(["text", "number", "money", "date", "status", "image"]) })).max(8),
    rows: z.array(z.strictObject({ id: z.uuid(), values: z.record(Id, Scalar) })).max(366) }),
  z.strictObject({ shape: z.literal("steps"), provenance: Provenance,   // timelines, order lifecycle
    steps: z.array(z.strictObject({ key: Id, label: z.string().max(200),
      state: z.enum(["done", "current", "pending", "failed", "skipped"]), at: z.iso.datetime().nullable() })).max(20) }),
  z.strictObject({ shape: z.literal("graph"), provenance: Provenance,   // workflow/process diagrams
    nodes: z.array(z.strictObject({ id: Id, kind: z.string().max(40), label: z.string().max(120) })).max(40),
    edges: z.array(z.strictObject({ from: Id, to: Id, label: z.string().max(60).optional() })).max(80) }),
]);
export type Dataset = z.infer<typeof Dataset>;
```

`null` means *unavailable*, never zero, which carries over the `readChart` rule. Readers **must** fill
`provenance` from their own query. The resolver rejects a dataset whose `businessId` differs from the
turn's business.

### 5.4 Nodes (composable primitives)

```ts
/** A reference into a dataset: no literal values for data-bearing props. */
const Bind = z.strictObject({ dataset: Id, field: Id.optional(), row: z.uuid().optional(), series: z.string().max(100).optional() });
const Label = z.string().min(1).max(200);           // interface copy, written by server code or i18n keys
const Prose = z.strictObject({ ref: z.literal("prose"), part: z.number().int().min(0).max(31) }); // model prose, by reference to the stored rich text

const base = { id: Id, a11yLabel: Label.optional() };

export const Node = z.discriminatedUnion("type", [
  // Layout
  z.strictObject({ ...base, type: z.literal("stack"), direction: z.enum(["vertical", "horizontal"]), children: z.array(Id).max(12) }),
  z.strictObject({ ...base, type: z.literal("grid"), columns: z.union([z.literal(2), z.literal(3), z.literal(4)]), children: z.array(Id).max(12) }),
  z.strictObject({ ...base, type: z.literal("section"), title: Label.optional(), children: z.array(Id).max(12) }),
  // Text and media
  z.strictObject({ ...base, type: z.literal("text"), content: Prose }),                 // model prose, never data
  z.strictObject({ ...base, type: z.literal("caption"), label: Label }),                // server copy (e.g. "Kontrolluar: …")
  z.strictObject({ ...base, type: z.literal("image"), media: z.strictObject({ dataset: Id, row: z.uuid(), field: Id }) }), // catalog/media URL resolved server-side
  // Cards and metrics
  z.strictObject({ ...base, type: z.literal("metric"), label: Label, value: Bind, delta: z.enum(["previous", "none"]).default("none"), link: z.enum(["module", "none"]).default("none") }),
  z.strictObject({ ...base, type: z.literal("entity_card"), entity: Bind, show: z.array(Id).max(4) }),  // product/order/booking card
  // Charts and tables
  z.strictObject({ ...base, type: z.literal("chart"), kind: z.enum(["line", "bar", "stacked", "donut"]), data: Bind }),
  z.strictObject({ ...base, type: z.literal("table"), data: Bind, columns: z.array(Id).max(8), inlineRows: z.number().int().min(1).max(10).default(5) }),
  // Timelines, diagrams, comparison, progress
  z.strictObject({ ...base, type: z.literal("timeline"), data: Bind }),
  z.strictObject({ ...base, type: z.literal("diagram"), data: Bind }),                  // rendered by workflow graph primitives
  z.strictObject({ ...base, type: z.literal("comparison"), items: z.array(Bind).min(2).max(4) }),
  z.strictObject({ ...base, type: z.literal("progress"), value: Bind, target: Bind }),
  z.strictObject({ ...base, type: z.literal("status_summary"), data: Bind }),           // counts by status (the "86 orders" card)
  // Interaction (Phase 3+). No free-form handlers.
  z.strictObject({ ...base, type: z.literal("choice"), offer: z.uuid(), options: z.array(z.strictObject({ id: Id, label: Label })).min(1).max(10) }),
  z.strictObject({ ...base, type: z.literal("action"), proposal: z.uuid(), label: Label, tone: z.enum(["primary", "secondary", "danger"]) }),
  z.strictObject({ ...base, type: z.literal("form"), operation: z.string().max(80), proposal: z.uuid(), fields: z.array(Id).max(12) }),
  z.strictObject({ ...base, type: z.literal("calculator"), calculator: z.string().max(80), inputs: z.array(Bind).max(6),
    controls: z.array(z.strictObject({ id: Id, label: Label, min: z.number(), max: z.number(), step: z.number().positive(), initial: z.number() })).max(4) }),
]);
```

Notes:

- **`text` holds prose by reference** (`part` of the message's rich text), so a model sentence can never
  sit inside a metric or a table as if it were data.
- **`choice`, `action` and `form` carry server ids** (`offer`, `proposal`) created by the existing proposal
  and ticket path. A `form`'s field definitions come from the operation catalog (as in `ElicitationForm`),
  not from the tree.
- **`calculator`** names a server-registered pure function (for example `stock.coverage_days`: stock ÷
  average daily units sold). It has declared inputs, bounds and a text output. Revenue calculators such as
  a promotion simulator wait for the revenue reader (scope decision 3). The client runs
  only registered calculators, and the result is labelled as an estimate. It has no persistence and no
  action.
- Validation beyond Zod (`validateTree`): ids unique; `root` exists; graph acyclic; every node reachable;
  depth ≤ 6; every `Bind` resolves to a dataset of a shape the node's registry entry accepts; bytes ≤ 64 KiB.
  An invalid node is dropped together with its subtree, and a parent left with no children is dropped too.
  The text stays.

### 5.5 Registry

One registry entry per node type, shared by all surfaces:

```ts
// src/lib/presentation/registry.ts (proposed)
export type RegistryEntry<N> = {
  type: N extends { type: infer T } ? T : never;
  since: number;                                   // protocol version that introduced it
  accepts: Dataset["shape"][];                     // which data shapes it can bind
  interactive: false | "local" | "action";         // Phase gating + security review
  /** Deterministic text form; the meaning the panel and the text must share. */
  toText(node: N, ctx: ResolveContext): string;
  /** Shown to the model only when offered; ~1 line each. */
  describe: string;
  budget: { maxPerSurface: number };
};
```

- The **web registry** maps `type → React component` in `src/components/presentation/registry.tsx`
  (`chart → DataChart`, `table → Results`, `metric → Metrics` item, `timeline → Timeline`, …). A type with
  no component renders its `toText` in a `<p>`. This is the same behaviour as today's `parseBlocks`.
- A native registry would come only if the native app question (§14) is decided that way.
- The `describe` lines are fixed English copy in code, placed in the cached prompt prefix
  (memory: cached tokens). They are offered per turn, not all at once (§6).

### 5.6 Example (owner: "how did this week go?")

```json
{
  "protocol": "agjenti.presentation", "version": 2, "surfaceId": "…", "root": "s",
  "nodes": [
    { "id": "s", "type": "stack", "direction": "vertical", "children": ["intro", "kpis", "trend", "src"] },
    { "id": "intro", "type": "text", "content": { "ref": "prose", "part": 0 } },
    { "id": "kpis", "type": "grid", "columns": 3, "children": ["m_ord", "m_in", "m_cust"] },
    { "id": "m_ord", "type": "metric", "label": "Porosi", "value": { "dataset": "week_orders" }, "delta": "previous" },
    { "id": "m_in", "type": "metric", "label": "Mesazhe hyrëse", "value": { "dataset": "week_inbound" }, "delta": "previous" },
    { "id": "m_cust", "type": "metric", "label": "Klientë", "value": { "dataset": "week_customers" }, "delta": "previous" },
    { "id": "trend", "type": "chart", "kind": "bar", "data": { "dataset": "daily_orders" } },
    { "id": "src", "type": "caption", "label": "Kontrolluar: 2026-12-10 10:42 (Europe/Tirane)" }
  ],
  "datasets": { "week_orders": { "shape": "scalar", "unit": "count", "value": 86, "previous": 77, "provenance": { "…": "…" } } },
  "text": "…server-built text lowering…"
}
```

The model contributed only the prose in `part 0` and, optionally, the choice "KPIs + daily bar". The
labels come from server copy, and every number comes from readers.

---

## 6. Presentation intelligence

> **Superseded in part by §15–§17 and §21.** Offered *views* (6.2) remain the cheapest mode, but the
> default becomes constrained composition: the model lays out registered primitives and binds them to
> offered datasets. The guards in 6.3 and the fallback in 6.4 still apply.

### 6.1 Who decides what

| Decision | Decided by | How |
|---|---|---|
| Which data to read (metric, range, entity, filter) | the model, in its existing contract | typed fields + evidence, already done for `search` and `report_chart` |
| Whether a visual helps, and which offered view | the model hint (optional) **constrained by** shape rules | `presentation` field over an enum of offered view ids |
| Exact layout, labels, ordering, number formats | server code | the view builder for that dataset kind |
| What the client can render | the stored version and the panel's renderer version | text form fallback (§8) |

### 6.2 Offered views (no keyword mapping)

For each turn the server computes the **views it could build** from the reads the turn can make. These
are deterministic functions of the dataset shape:

- `scalar` → `metric`; with `previous` → `metric` + delta.
- `series` with ≥3 categories → `chart(line|bar)`; 1–2 categories → `metric` / `comparison`; one
  series of shares of a whole → `donut` or `status_summary`.
- `records` with ≥2 rows → `table`; 1 row → `entity_card` (with the product photo the catalog already has).
- `steps` → `timeline`; `graph` → `diagram`.
- No dataset, or a single fact → **text only**. There is no view to offer.

The model's structured output gets:

```ts
const PresentationHint = z.strictObject({
  views: z.array(z.enum(offeredViewIds)).max(4),   // enum built per turn from the offered views; may be empty
  arrangement: z.enum(["text_only", "summary_then_detail", "side_by_side"]),
  evidence: z.string().nullable(),                  // the part of the request that asks for/benefits from it
});
```

`views: []` / `text_only` is always valid, and it is the default. This is a semantic choice, made in
context, in any language, with evidence. It is validated against the offer by the server. **No phrase is
mapped to a component.**

### 6.3 Deterministic guards (applied after the hint)

- Do not chart fewer than 3 points. Do not draw a table of one row. Do not show a metric whose value is
  `null` without its "unavailable" note.
- Do not visualize what the user did not ask about. A view is shown only if its dataset was read for this
  request: the hint cannot pull in unrelated data.
- Count limit: at most 4 top-level views per message (today `MAX_BLOCKS = 4`).
- A view the hint did not choose is not shown, unless the read produced a *list* answer. Today a search
  always returns its table, and that behaviour stays.

### 6.4 When the model fails or is absent

There is no phrase fallback (AGENTS.md). If the hint is missing or invalid, the server shows the default
view for each dataset that was read (as today's search table and order chart do). If there was no read,
the reply is text only. The failure is recorded as a reason code (`presentation.hint_invalid`).

---

## 7. Integration: one Assistant, data from every module

The rule: **modules contribute readers (authorized datasets) and the owner's Assistant is the only place
that renders them.** No module writes its own chat renderer, and no new agent or orchestration is added.

| Source module | Datasets it contributes to the Assistant | Typical components | Interaction (phase) | Entry point to change |
|---|---|---|---|---|
| Owner Assistant (consumer) | all rows below | all | action (4) via `Ticket` | `business-assistant/service.ts`, `blocks.ts` → adapter, `message-blocks.tsx` → renderer |
| Products / Catalogs | `search-blocks.ts` results | table, entity card, comparison | product edits via proposals (4) | `search-blocks.ts` → dataset builder |
| Orders | status counts, order lifecycle (counts only; no revenue) | status summary, timeline | status change via operation (4) | orders services, `order-context.ts` |
| Bookings | availability, booking list | table, choice (slots) | booking via the `ElicitationForm` path (3–4) | calendar / booking services |
| Knowledge | knowledge requests, gaps | table, status summary | the existing answer form (4) | knowledge services |
| Inbox | conversation summaries, a customer's history, as the owner sees them | timeline, entity cards | none (sending stays manual in Inbox) | `mobile/inbox.ts`, conversation readers |
| Workflows | `VisualGraph`, simulation results, diffs | diagram, table | publication stays in the editor (link) | `workflows/visual/*` → `graph` dataset |
| Reports | `loadBusinessReport`, `summarize`, `metricChart` (inbound, AI replies, orders, bookings, customers) | metric, chart, comparison | none | `reports/*`, `report-chart.ts` |
| Proactive / Attention | findings and proposed actions | status summary, entity cards, action (4) | the existing stages in `proposed-action.tsx` | `attention*`, `proactive-actions*` |
| Chat Lab | none for this capability (it tests the Customer Agent, which is unchanged) | — | — | — |
| Customer Agent | **unchanged** (text + product photos, scope decision 2) | — | — | — |
| Future modules | register readers + registry entries | — | — | one registration point, a coverage test |

Registration: `src/lib/presentation/readers.ts` maps `reader id → {module, authorize(ctx), read(ctx,
params) → Dataset}`. Each reader declares the module it needs, and the resolver calls
`current_user_module_allowed` (as `report-chart.ts` does) before and after reading.

---

## 8. Rendering surfaces and the compatibility matrix

> **Reduced by the owner's decisions.** The Part I design had channel lowerers for WhatsApp and Instagram,
> server-rendered chart images and a native renderer. The first two are dropped. Native is an open
> question. What remains is one rendered surface (the Assistant panel on the web) and one text form.

### 8.1 Surfaces

| Surface | Status | What it shows |
|---|---|---|
| Assistant panel, web (desktop and mobile browser) | **in scope** | the full tree |
| Text form | **in scope** | history, copy, model input, search, any client without the renderer |
| Native app | **open question** (§14) | today: the embedded web view (which then renders the panel as the web does) or the text |
| Customer Agent on Instagram / WhatsApp | **out of scope, unchanged** | text and existing product photos; never charts, tables or images of them |
| Push notifications | unchanged | title and body as today |

A versioned check is still needed inside the web: the panel renders every stored version up to its own,
and a stored version newer than the client falls back to the text form (§10.3). No capability header is
needed while there is one renderer.

### 8.2 Compatibility matrix

| Node | Assistant panel (web) | Text form | Native (open question) |
|---|---|---|---|
| stack / grid / section | ✔ (grid → one column on mobile) | paragraphs in order | — |
| text / caption | ✔ | ✔ | — |
| metric | card | `Porosi: 86 (+12%)` | — |
| status_summary | bar + legend | `Përfunduar 64 · Në pritje 19 · Anuluar 3` | — |
| chart | `DataChart` (with "as a table") | the values in order | — |
| table | `Results` (5 + modal; card list on mobile) | rows as lines + "edhe X të tjera" | — |
| timeline | steps | `✓ Krijuar ✓ Konfirmuar → Në transport` | — |
| diagram | workflow graph primitives | edges as lines | — |
| comparison / progress | ✔ | lines | — |
| entity_card + photo | card with the catalog photo | name and fields | — |
| choice | buttons | the options as a list | — |
| action / form | the existing confirmation path | "Kontrollo propozimin" text | — |
| calculator | local, labelled as an estimate | the server-computed default result | — |

Symbols, labels and line templates are **interface copy in code**, which AGENTS.md permits. They are
never read back to interpret a reply.

### 8.3 Text form rules

1. The text form is a pure function of the tree and its datasets, with one formatter per field type and
   unit shared with the web renderer.
2. **Meaning invariants**, checked by tests: every value shown in the panel appears in the text form with
   its unit, or the text states the omission ("dhe 12 të tjera"). Order is kept. `null` stays "e
   padisponueshme".
3. The text form is bounded (today's 8 000-character appendix in `blockReply`) and is cut only at node
   boundaries, never mid-number.

---

## 9. Data grounding and security model

### 9.1 Threats and controls

| Threat | Control |
|---|---|
| Model fabricates numbers or names in UI | Data-bearing props accept only `Bind`; datasets come only from registered readers; `text` nodes reference prose and cannot be placed in data slots |
| Cross-tenant data | Each reader runs with the user's JWT (RLS) or `requireBusinessAccess`; `provenance.businessId` must equal the turn's business; the resolver drops mismatches and records `presentation.tenant_mismatch` |
| Stale data on replay | Stored snapshot carries `generatedAt`; the renderer shows it; actions always re-read (revision checks) |
| UI bypasses confirmation | `action` / `form` carry a `proposal` id that must exist, be unexpired and belong to the same user and business (`Ticket` rules); execution goes through the operations service with the same checks and receipt; clicking only *opens* the existing confirmation |
| Replay or double execution | Existing request ids, fingerprints and revisions; a proposal id is single-use; an expired proposal renders as "Skadoi" |
| Script or HTML injection | No markup from the model; React text nodes only; links only `/b/{slug}/…` (existing `dashboardHref`) or allow-listed media hosts resolved from the catalog; image URLs never come from the model |
| Oversized or deeply nested payloads (DoS) | Zod + `LIMITS` (nodes 64, depth 6, children 12, bytes 64 KiB), DB `check` on stored size, validated on both store and render |
| Choice spoofing in the panel | A choice carries an opaque server id (`offer:option`) bound to the conversation, user, business and expiry; the server resolves it against the current state; the label is never interpreted |
| Calculator abuse | Registered pure functions only, numeric bounds, no network, no persistence, results labelled as estimates |
| Prompt injection via data (product names in tables) | Data is never placed in instructions; the model sees the *offer* (view ids) and, where needed, the text lowering as quoted data, as today |
| Data leaving the panel | Surfaces are rendered only in the owner's authenticated panel; nothing from this capability is sent to customers (scope decision 2) |

### 9.2 Authorization sequence for an interactive node

```mermaid
sequenceDiagram
  participant U as Owner
  participant UI as Renderer
  participant API as Server
  participant OPS as Operations service
  U->>UI: clicks "Konfirmo" (action node, proposal P)
  UI->>API: open confirmation P
  API->>API: load P · same user and business · not expired · revision current
  API-->>UI: Preview (before/after) from server
  U->>UI: confirms
  UI->>API: confirm P (request id)
  API->>OPS: execute with the same checks as manual forms
  OPS-->>API: receipt (or failed / uncertain)
  API-->>UI: outcome node from receipt, never optimistic
```

### 9.3 What the AI result is

Following AGENTS.md, the presentation hint is a **structured semantic result with evidence**. The server
validates its schema, the offered ids and the current state. It is never authorization.

### 9.4 Owner choices

A `choice` in the panel is created only from server state: the options of a proposal or clarification,
products from a search, or booking slots. Its id is bound to that state. A click resolves to `{offer,
option}` and is fed to the next turn as a *structured reference*, which the existing interpretation step
still checks ("an acceptance must refer to the right object"). Customer channels get no choices from this
capability.

---

## 10. Streaming, persistence and replay

### 10.1 Streaming

There is no token streaming today, and none is needed for correctness. Proposal by phase:

- **Phases 1–2:** request/response, as today. Use skeleton placeholders per offered view while the
  request is pending (the client knows the offered view ids only after the reply, so it shows a generic
  pending state). This is the lowest-risk option.
- **Phase 3+ (optional):** server-sent events with **node upserts** (`{op:"upsert", node}` /
  `{op:"dataset", id, dataset}` / `{op:"done", text}`), in the A2UI style. Prose can stream into its
  `text` node while datasets resolve in parallel. Each node has a stable id and appears once it is valid.
  A node whose dataset fails is replaced by its error text. The final `done` carries the authoritative
  snapshot, which is the only thing stored.

### 10.2 Stable ids

`id` = deterministic from `(view kind, dataset id, position)`. The same request replayed yields the same
ids, so React keys, partial updates and evaluation diffs are stable. `surfaceId` = the assistant message
id.

### 10.3 Persistence

- `assistant_messages`: store the version 2 surface, a **resolved snapshot** with the datasets embedded,
  as one element of the existing `blocks` column (§20: no migration). A dedicated `presentation jsonb`
  column waits until production data shows it is needed. Keep `blocks` readable for history. The v1
  reader upgrades v1 blocks to a v2 tree on read (`metrics → grid of metric`, `table → table`,
  `chart → chart`, `rich_text → text`). Nothing is rewritten in place.
- `messages` (customer conversations): **unchanged**.
- **History replay** renders the stored snapshot, never a re-read, and shows "Kontrolluar: {generatedAt}".
  A "Rifresko" control may re-run the *reader* (not the model) with today's authorization. That is a new
  dataset and a new message, never an edit of history.
- **Schema versioning:** renderers accept every version ≤ their own. An unknown node type renders its
  stored text. A newer stored version on an older client falls back to `text`. Migrations of stored JSON
  happen in readers (upcasters), not in the database.
- **Text fallback:** `Envelope.text` = the concatenated `toText` lowerings plus prose. It is what goes to
  history, model input, copy and search (the current `blockReply` appendix and `blockCaption` keep
  working).

### 10.4 Accessibility, responsiveness, dark mode

- Every chart keeps `DataChart`'s `<title>`, its value picker and its "as a table" view. Every metric
  carries a label. Timelines are `<ol>` with state text, not colour alone. Buttons use `.btn` with 44 px
  touch targets on mobile.
- Layout: `grid` collapses to one column below the mobile breakpoint. Tables become card lists (as
  `Rows` already does).
- Colours only from semantic variables (`--accent`, `--success`, `--warning`, `--danger`,
  `--ink-muted`), so `html[data-resolved="dark"]` works without per-component work. Sizes only from
  `--ui-*` tokens. New sizes are added as tokens first (AGENTS.md).

---

## 11. Technology research and build versus adopt

> **Superseded in part by §18 and §21.** The json-render verdict below ("the model writes data values")
> judged the framework by its default examples. §18 re-evaluates both frameworks by what their binding and
> catalog mechanisms allow, and separates rendering, transport and model execution.

| Option | What it is | Maturity (Dec 2026) | Security | Token cost | Lock-in | Fit with Agjenti.app |
|---|---|---|---|---|---|---|
| **Zod 4** (in use) | schemas, `toJSONSchema` | stable, already the model-contract base | runtime validation | n/a | none | **use**: protocol schemas, model hint contract |
| **React 19 + existing components** | `DataChart`, `Results`, `Modal`, `ElicitationForm`, tokens | in production | no HTML injection | n/a | none | **use**: web renderer |
| **Vercel AI SDK** (`streamUI`, RSC, AI SDK UI) | streaming UI from tools, provider abstraction | mature | renders server components from tool calls | moderate | ties the stack to its streaming and provider layer; the app uses OpenAI Responses directly through one port with metering | **do not adopt**: it would duplicate `lib/ai/model.ts` (a parallel orchestration) |
| **json-render** (Vercel Labs) | catalog of Zod components; the LLM writes a JSON spec | young (2026), active | the model authors props, including values | the catalog in the prompt | low (MIT) | **borrow ideas** (catalog / registry / schema layers), **do not adopt**: the model writes data values, which conflicts with principle 1 |
| **A2UI 1.0** (Google) | open protocol: JSON component lists, catalogs, data model, transport over A2A / AG-UI | 1.0 released in 2026; multiple renderers | declarative only, host-styled | moderate | open spec | **align**: flat list with ids, data model apart from components, catalogs; keep an *export adapter* option for future external clients; not needed internally now |
| **AG-UI** | agent↔UI event transport | pre-1.0 | — | — | — | not needed (no external agent framework) |
| **MCP Apps / MCP-UI** | UI resources in MCP hosts (sandboxed iframes) | emerging | iframe sandbox | — | host-dependent | relevant only if Agjenti exposes MCP tools to external assistants; later |
| **OpenAI Apps SDK / ChatKit widgets** | widgets inside ChatGPT | vendor | vendor sandbox | — | high | not applicable to our channels |
| **Recharts** | React charts (SVG) | mature | safe | n/a | low | **not now**: `DataChart` covers line, bar and stacked with a11y and tokens; adding a donut or progress is small; revisit if interactive zoom or many chart types are needed (bundle ≈ 100 kB+ gz with d3 parts) |
| **React Flow (xyflow)** | node graph editor | mature | safe | n/a | low (MIT core) | **not now**: `visual-graph.tsx` already renders workflows; a read-only `diagram` reuses it |
| **Mermaid** | text → diagram | mature | markup parsing, past XSS issues; needs `securityLevel: strict` | low authoring cost | low | **reject for model output**; acceptable only for developer documents like this one |
| **CopilotKit / assistant-ui / Thesys C1** | chat UI kits / hosted generative UI | various | varies; C1 is hosted and model-authored | C1 adds a hosted LLM hop | high (C1) | assistant-ui already used as an MIT source for one element; keep cherry-picking; no hosted generation |

**Decision: build** a small protocol (`lib/presentation`, est. 1.5–2.5 k lines including tests across
the phases) on Zod and the existing components. The reasons:

1. *Grounding* is the core requirement, and no framework enforces "the model may not write values". All
   of them assume the model authors the spec.
2. There is one model port with metering, budgets and failure reasons. Adopting an SDK's streaming layer
   would bypass it.
3. The text form and its meaning invariants are product-specific (Albanian copy, units, provenance).
4. Token cost: only the offered views' one-line descriptions and an enum (≈ 80–300 tokens per turn, in
   the cacheable prefix where static) instead of a full catalog plus a spec of several hundred tokens of
   output.
5. Lock-in: the shapes follow A2UI's concepts, so an exporter is feasible if an external client ever
   needs one.

---

## 12. Evaluation framework

### 12.1 Dimensions and measures

| Dimension | Measure | Method | Pass bar (proposed) |
|---|---|---|---|
| Component choice | agreement of the chosen views with labelled "helpful view set" (incl. *none*) | labelled set of requests, judged by people; Cohen's κ for label quality | ≥ 0.85 accuracy on text-only cases (no over-visualizing); ≥ 0.75 on visual cases |
| Unnecessary complexity | views per reply, share of replies with a visual where labels say text suffices | automatic | over-visualization ≤ 5 % |
| Grounding | every displayed value traces to a dataset with provenance for this business | **deterministic** check over stored snapshots | 100 % (hard gate) |
| Visual correctness | renderer snapshot + a11y checks (axe), dark/light, mobile/desktop | Vitest + Playwright (existing e2e harness) | no a11y violations; no layout overflow |
| Layout validity | tree passes `validateTree`; dropped-node rate | automatic, production metric | dropped < 1 % |
| Flexibility | unseen requests: a held-out set written after the implementation, in other languages and business types | people label | the same bars as component choice |
| Text form fidelity | meaning invariants between panel and text form (values present or omission stated; order; units) | property tests over fixtures | 100 % |
| Action safety | no interactive node without a valid proposal; expired or foreign proposal refused; double-click idempotent | unit + e2e | 100 % (hard gate) |
| Token overhead | extra input/output tokens per turn vs. Phase 0 | `lib/ai/usage.ts` metering | ≤ +5 % input, ≤ +60 output tokens median |
| Latency | p50 / p95 turn time vs. Phase 0 | tracking events | ≤ +150 ms p95 (reads run in parallel) |
| Paraphrase / language robustness | the same intent in Albanian, English, Italian, mixed; negations ("pa grafik"); a question in between | AGENTS.md test rule: examples are test data only | consistent choice across paraphrases ≥ 90 % |

### 12.2 Datasets

- **E0 baseline:** today's search tables and order charts (Phase 0 recording).
- **E1 labelled requests:** ~150 owner requests across 5 business types (internal-order shops,
  website-integrated, bookings), each labelled with the acceptable view sets, including "text only".
  Requests for revenue or conversion are labelled "text: not available yet" (scope decision 3).
  Memory note: Zana is not a reference for order outcomes, so include Filiz-like internal-order businesses.
- **E2 unseen:** 50 requests written by someone who has not seen the registry.
- Reuse the existing AIB benchmark harness (`benchmark/`, `aib:smoke`) for the deterministic parts. Model
  runs only with explicit approval (they are paid).

### 12.3 Production tracking

Register `presentation.compose` (points `offered`, `chosen`, `defaulted`, `dropped`, reasons
such as `hint_invalid`, `tenant_mismatch`, `budget_exceeded`, `unsupported_feature`) in
`src/lib/tracking/capabilities.ts`. Add the honest rating to `src/lib/agent-report/capabilities.ts` in the
same change (AGENTS.md).

---

## 13. Roadmap

Every phase ends with `yarn build` (tests + `aib:smoke` + deps check + next build), as memory requires.

### Phase 0: baseline (no behaviour change)

- **Work:** record the current behaviour. Snapshot tests for `parseBlocks`, `blockText`, `blockReply` /
  `blockCaption`, `readChart` and `AssistantMessageBody` (characterization). Measure the token and latency
  baseline from usage metering for Assistant turns with search and chart. Collect E1/E2 labels.
- **Files:** tests next to `blocks.ts`, `charts/model.ts`, `message-blocks.tsx`; `docs/research/`.
- **Dependencies:** none. **Risk:** low. **Complexity:** S.
- **Acceptance:** characterization tests green; baseline numbers written down.
- **Regression tests:** the characterization suite itself.

### Phase 1: protocol + read-only visuals (migration of v1)

- **Work:** `src/lib/presentation/{protocol,registry,validate,resolve,text}.ts` in Zod. A v1 → v2
  upcaster. Datasets with provenance from `report-chart.ts` and `search-blocks.ts`. Web renderer
  `src/components/presentation/` reusing `DataChart` / `Results` / `Metrics`. New read-only nodes:
  `status_summary`, `timeline`, `comparison`, `progress`. The surface is stored as one element of the
  existing `blocks` column (§20), so there is **no migration**. Capability tracking registration. Counts
  only: no revenue or conversion dataset.
- **Files:** `lib/business-assistant/blocks.ts` (becomes an adapter), `search-blocks.ts`, `report-chart.ts`,
  `format-reply.ts`, `persistence.ts`, `message-blocks.tsx`, `panel.tsx`, `components/charts/*`,
  `tracking/capabilities.ts`, `agent-report/capabilities.ts`. Nothing in `supabase/`, nothing in the
  Customer Agent (`orchestration/*`, `instagram/*`, `whatsapp/*`).
- **Dependencies:** Phase 0. **Risks:** history rendering regressions (mitigated by the upcaster and
  snapshot tests); the 72 KiB / 4-block bound of the existing column. **Complexity:** M.
- **Acceptance:** every existing stored v1 message renders identically in the panel; new nodes render
  from server datasets only; grounding check 100 %; no model-contract change yet; the Customer Agent's
  behaviour and tests unchanged.
- **Regression tests:** v1 fixtures from production shapes (no real data in the repo), bounds and fuzzing
  (depth, size, cycles), a11y snapshots light/dark, mobile card list.

### Phase 2: compositional layouts + presentation hint

- **Work:** `stack` / `grid` / `section`. The offered-view computation per dataset shape. The
  `PresentationHint` field added to the Assistant's existing contract (enum built per turn). Deterministic
  guards (§6.3). Default-view fallback. Proactive and attention findings rendered with the same nodes.
- **Files:** `business-assistant/model.ts` / `request.ts` (contract), `lib/presentation/offer.ts`,
  `choose.ts`, prompts (one short section), `attention*.tsx`.
- **Dependencies:** Phase 1. **Risks:** over-visualization; prompt token growth; cache-prefix ordering
  (check the cached share first, per memory). **Complexity:** M.
- **Acceptance:** E1 / E2 bars from §12; token and latency budgets; no phrase lists (review grep for
  language heuristics in the touched flow, per AGENTS.md).
- **Regression tests:** paraphrases in several languages, negation ("pa tabelë"), an intermediate
  question, ambiguous references, hint invalid or absent → defaults.

### Phase 3: interactive components + local state

- **Work (panel only):** the `choice` node for the owner (options of a proposal or clarification, products
  from a search, booking slots), `calculator` with a registry of pure functions (first:
  `stock.coverage_days`; revenue calculators wait for the revenue reader), table sorting and paging
  locally, optional SSE node streaming.
- **Files:** `lib/presentation/calculators.ts`, `components/presentation/choice.tsx`,
  `business-assistant/request.ts` (resolving a choice id into a structured reference),
  `message-blocks.tsx`. No Customer Agent file.
- **Dependencies:** Phase 2. **Risks:** a choice interpreted as acceptance of the wrong object (mitigated
  by binding to an offer id and checking against the current state); stale offers. **Complexity:** M.
- **Acceptance:** a click resolves only to its bound offer; an expired offer is refused with a
  clarification; calculators run with no network and are labelled as estimates.
- **Regression tests:** expired and foreign offers, double clicks, offers after a conversation reset, a
  calculator at its bounds.

### Phase 4: authorized actions

- **Work:** `action` and `form` nodes that open the existing confirmation for a server proposal or ticket.
  Outcome nodes from receipts (`failed` / `uncertain` texts as in `proposed-action.tsx`). Only the
  owner confirms; there is no other role.
- **Files:** `business-assistant/ticket.ts` (lookup by id for rendering), `actions/operations/service.ts`
  (no semantics change), `proposed-action.tsx` / `confirmation-dialog` reuse, `components/presentation/action.tsx`.
- **Dependencies:** Phase 3. **Risks:** perceived "one-click" execution; stale previews. **Complexity:** M.
- **Acceptance:** every execution goes through the same operation with the same checks and receipt as
  manual forms; no optimistic success; idempotent on retry.
- **Regression tests:** expired, foreign, consumed and revision-changed proposals; the network failing
  mid-confirmation → `uncertain`; a module disabled between proposal and confirmation.

### Phase 5: removed (was: multi-channel)

Dropped by the owner's decisions: no WhatsApp or Instagram lowerers, no interactive senders, no
server-rendered chart images, no Chat Lab "as sent per channel" preview. If the native question (§14) is
decided in favour of a native renderer, it becomes its own phase with its own plan (capability check,
renderer, an evaluation of the official A2UI native renderers, and older clients falling back to text).
Until then the native app shows what its embedded web view shows.

---

## 14. Open questions and risks

Decided on 2026-12-10 (see the scope at the top): there is no Employee Assistant; the Customer Agent is
unchanged and nothing is rendered as an image for customers; revenue comes later; Generative UI lives in
the owner's Assistant panel.

Still open:

1. **Native app:** keep the embedded web view (which then shows the panel as the web does), or build a
   native renderer? This decides whether a native phase exists, and whether the A2UI shape is worth its
   small premium (§21.1).
2. **Migration approval:** none is needed for Phases 1–4 (§20). A dedicated `presentation` column would
   need explicit approval before production (AGENTS.md: the service key has full power).
3. **Risk of scope creep:** the demo's breadth (12+ components) is not the goal. Phase 1 delivers the
   existing blocks plus four read-only nodes, end to end, before any composition.

Future work (not in any phase):

- **Revenue reader:** `ReportDay` today has inbound, AI replies, orders, bookings and customers, with no
  revenue. A revenue reader must be defined from order totals (currency handling, cancelled orders,
  website-integrated versus internal orders, per the business-categories memory). Revenue and conversion
  visuals, and calculators such as a promotion simulator, come after it.

Sources consulted for §11: [A2UI 1.0 announcement](https://developers.googleblog.com/en/a2ui-1-0-generative-ui),
[A2UI repository](https://github.com/google/A2UI), [InfoQ on A2UI 1.0](https://infoq.com/news/2026/12/google-a2ui-1/),
[json-render repository](https://github.com/vercel-labs/json-render), [InfoQ on json-render](https://www.infoq.com/news/2026/03/vercel-json-render),
[json-render with MCP Apps](https://zenn.dev/tsuboi/articles/json-render-mcp-apps-declarative-generative-ui).
Statements about the Vercel AI SDK, Recharts, React Flow, Mermaid, CopilotKit and Thesys C1 are from
general knowledge and were not re-checked for this document.

---

# Part II: critical review and revised decision (2026-12-10)

The review asked whether Part I is genuine generative UI or only model-assisted selection among predefined
views. It also asked for measured evidence rather than assumptions. Every number in this part comes either
from reading the code or from the harness described in §17.1. Model calls are counted from code paths, not
from production logs: `ai_usage_daily` aggregates by day and model, so per-call counts cannot be read from
production.

## 15. Selection or composition: what the first design actually was

Part I's `PresentationHint` is `{ views: enum(offered view ids), arrangement: enum(3), evidence }`. Each
view is a layout the server pre-built (for example `kpi_week` = three fixed metrics). The model can only
switch views on or off and pick one of three arrangements. **That is selection.** The model cannot:

- put a chart next to the metric it explains, or two metrics from different datasets in one row;
- group a comparison and a timeline under one heading it writes;
- pick a subset of rows or fields to compare;
- produce a layout no developer anticipated for an unseen request.

There are three modes, from least to most generative:

| Mode | What the model writes | What the server writes | Novel layouts | Grounding |
|---|---|---|---|---|
| **S: view selection** (Part I) | ids of pre-built views + 1 of 3 arrangements | everything else | no | by construction |
| **K: candidate composition** (json-render `experimental_composeSpec` pattern) | a layout tree whose leaves are ids of server-built *atomic* elements (one metric, one chart, one table) | the atoms | yes, among atoms | by construction |
| **C: constrained primitive composition** | a flat component tree: layout primitives, headings, and data primitives whose data props are **bindings restricted by the schema to the datasets, rows and fields offered this turn** | datasets, labels, formatting, provenance | yes, including subsets of rows and fields | by schema + server validation |

The question "can the model compose novel layouts while every data-bearing value stays bound to an
authorized dataset?" is answered **yes** by modes K and C. §17 shows a strict-mode schema for mode C that
rejects a literal value, a reference to a dataset that was not offered, and a component bound to data of
the wrong shape, *at the schema level*, before any server code runs.

What the model still never writes: numbers, names, prices, states, dates, labels of data, URLs, colours,
formulas, code or markup. The only free text it writes is a section heading and prose. Both are prose
class: they are rendered as text nodes and are never placed in a data slot (§19.3 covers numbers in prose).

## 16. Model calls on today's turn paths, and how presentation can reuse a call

### 16.1 Counted from code

`answerMessage` (`src/lib/business-assistant/request.ts`) on a typed owner message (no booking selection,
not an onboarding answer):

1. `briefingQuestion` → `structured(role "utility", name "briefing_intent", max 150 output tokens)`
   runs on **every** such message (`briefing-intent.ts:25`).
2. If it is not a briefing, and there are no attachments and no pending token: `reportChartQuestion` →
   `structured(role "utility", name "order_chart_request", max 200 output tokens, timeout 5 s)` runs on
   **every** such message (`request.ts:193` in a conversation, `:231` without). Its input is the request
   plus the **last 8 history messages of up to 12 000 characters each** (`report-chart.ts:38–39`).
3. If there is a prior plan in the conversation: `isIndependentRequest` → `structured(name
   "request_relation", max 500 output tokens)` (`request.ts:197`, `request-relation.ts:23`).
4. `planRequest` (`service.ts:685`): a loop of up to 5 `responses.create` calls on the main assistant
   prompt. A `search` proposal runs the search and returns `RETRY`, so the answer needs a second call
   (`service.ts:605–611`). Each repair also costs a call (max 2 workflow + 2 proposal repairs).
5. On the first turn of a conversation only: `semanticConversationTitle` (`persistence.ts`).

| Turn path | Calls today (sequential) | Of which only route the request |
|---|---|---|
| Briefing question ("si shkoi java?") | 1 | 1 |
| Order chart ("grafiku i porosive 30 ditë") | 2 (`briefing_intent` + `order_chart_request`), then deterministic reply | 2 |
| Product comparison / list question | 4: `briefing_intent`, `order_chart_request`, `planRequest` ×2 (search, then answer) | 2 |
| The same inside a conversation with an open plan | 5 (+ `request_relation`) | 3 |
| Plain question or proposal | 3 (`briefing_intent`, `order_chart_request`, `planRequest`) | 2 |

So `order_chart_request` is a **router call paid on every non-briefing turn** to recognize one narrow
request (number of created orders per day, 7/30/90 days). It also adds up to 5 s of latency when the
provider is slow. It is not a presentation call: it reads *which data*, and the chart is then built
deterministically (`orderChartReply`, no further model call).

### 16.2 Reusing an existing call

Presentation needs no new call if the composition rides on a call that already runs **when the datasets
are known**:

- **Compose after read (search-like paths).** The second `planRequest` call already sees
  `context.searchResult`. Offering the composition schema on that attempt only (the answer attempt, with
  datasets built from the search result) costs no extra call. The model can also write prose about the
  data, and §19.3 binds numbers in that prose.
- **Compose before read (reports).** Make report reads a typed action of `planRequest`, as `search`
  already is, with offered *report candidates* (`orders.daily{7,30,90}`, `orders.status`, …). The model
  returns the reads and the layout in its first call. The server runs the reads, resolves bindings and
  builds the reply text deterministically, as `orderChartReply` does today. There is no second call,
  because the model wrote no prose about values it never saw.

Effect on call counts (from the table above):

| Path | Today | After moving the chart read into `planRequest` |
|---|---|---|
| Order chart / dashboard | 2 | 2 (`briefing_intent` + `planRequest` compose-before-read) |
| Product comparison | 4 | **3** (the `order_chart_request` router disappears; composition rides on the answer attempt) |
| Plain question | 3 | **2** |
| Briefing | 1 | 1 |

This is a net **saving of one call on every non-briefing turn**, and the history payload of up to 96 000
characters sent to the router disappears. It must be verified with the AIB benchmark and characterization
tests before any change, because the router also guards `planRequest` from chart requests it cannot
answer. Merging `briefing_intent` into `planRequest` the same way is possible but out of scope here.

## 17. Measured comparison of five formats (synthetic data)

### 17.1 Method

A throwaway TypeScript harness (Node 22.22 `--experimental-strip-types`, Zod 4.6.7 from the repo, and the
repo's own `modelJsonSchema` from `src/lib/ai/model-schema.ts`) at
`/private/tmp/claude-501/s/276769719649/scratchpad/genui/harness.ts` (scratchpad: it may be cleared; it is
not in the repository). It defines:

- 8 synthetic datasets with server-style provenance (`reader`, `businessId`, `generatedAt`, `timezone`,
  `partial`): 3 scalars (revenue, orders, conversion; written before the scope decision, see §19.2), a 7-day series, a status distribution, 3 product
  records, a workflow graph and order steps. They are invented, and no business data was used.
- Five model-output formats, all built with the repo's `modelJsonSchema` (the exact path production uses
  to make strict JSON schemas):
  - **A**: Part I view selection;
  - **B**: in-house constrained composition (flat nodes, per-turn enums restricting bindings by shape);
  - **C**: the same as B, shaped as A2UI 1.0 `updateComponents` with `{"@path": …}` bindings and a
    bind-only custom catalog;
  - **D**: json-render's documented spec shape (`{root, elements: {key: {type, props, children}}}`, with
    `$state` bindings);
  - **E**: candidate composition (layout groups whose leaves are atom ids).
- The three PoC scenarios (§19) written in each format, the server tree validator (ids, root, cycles,
  depth ≤ 6, children ≤ 12, nodes ≤ 64, bytes ≤ 64 KiB, bindings resolved, tenant check), a resolver to
  the text fallback, and a static HTML render with escaped text and a 720 px breakpoint.

Token figures are **estimates** (bytes ÷ 3.2; no tokenizer is installed and none was downloaded). Bytes are
measured exactly.

### 17.2 Schema size and strict-mode compatibility

"Strict issues" counts objects that break the OpenAI strict structured-output rules the app relies on
(`additionalProperties: false`, fixed properties, no dynamic keys).

| Format | Strict JSON schema (bytes) | ≈ tokens | Strict issues |
|---|---|---|---|
| A: view selection | 421 | ≈ 130 | 0 |
| B: in-house composition | 3 192 | ≈ 1 000 | 0 |
| C: A2UI-shaped, bind-only catalog | 3 907 | ≈ 1 220 | 0 |
| D: json-render spec shape | 469 | ≈ 150 | **6**: `elements` is a map with dynamic keys, and `props` is an untyped record |
| E: candidate composition | 811 | ≈ 250 | 0 |

D cannot be used with strict structured outputs as documented, because both `elements` and `props` are
records. json-render's own `catalog.jsonSchema()` (documented as "for structured outputs") was not run:
it would need the package installed. Whether it emits a strict-compatible variant is **unconfirmed**.

Growth with offered rows (comparison over N products, schema bytes):

| Offered rows | Bound by UUID (`products#<uuid>`) | Bound by turn-scoped handle (`r1…rN`) |
|---|---|---|
| 3 | 709 | 580 |
| 10 | 1 045 | 616 |
| 30 | 2 005 | 736 |
| 60 | 3 445 | 916 |

Turn-scoped handles (the server maps `r7` to a row id, as catalog slots map product ids today) keep the
schema almost flat. **Decision: bind by handle, not UUID.**

### 17.3 Output size per scenario (bytes)

| Scenario | A | B | C (A2UI) | D (json-render) | E |
|---|---|---|---|---|---|
| Analytics dashboard | 139 | 622 | 653 | 766 | 360 |
| Product comparison | 107 | 415 | 449 | 422 | 142 |
| Workflow + order status | 118 | 373 | 379 | 421 | 192 |

Composition (B/C) costs about **120–200 output tokens** for a full dashboard, against 35–45 for
selection. That is within the 200-token budget the chart router already spends, and it is spent instead of
that router (§16.2).

### 17.4 Safety: what each format rejects at the schema level

| Attack (synthetic) | B (ours) | C (A2UI bind-only) | A2UI basic `DynamicNumber` | D (json-render shape) |
|---|---|---|---|---|
| Literal value instead of a binding (`value: 999999`) | rejected | rejected | **accepted** | **accepted** |
| Binding to a dataset that was not offered | rejected | rejected | n/a | **accepted** |
| Chart bound to a scalar (wrong shape) | rejected | rejected | n/a | **accepted** |
| Unknown component `html` with `<script>` | rejected | rejected | n/a | **accepted** (type is a free string) |
| Cycle `s → k → s` | schema accepts; **validator rejects** (`cycle`, `unreachable`) | same | — | — |
| Depth 10 | schema accepts; validator rejects (`depth`) | same | — | — |
| 200 nodes | schema accepts; validator rejects (`node_count`, `children`) | same | — | — |
| `<img onerror>` in a heading | schema accepts (it is text); rendered escaped (`&lt;img …`), never as markup | same | — | — |
| Dataset from another business at resolve time | validator rejects (`tenant:week_revenue`) | same | — | — |

Conclusions:

1. **Neither framework forbids literals by default**: A2UI's `Dynamic*` types and json-render's dynamic
   props both accept `literal | binding`. The reports on both projects found no documented way to require
   a binding. **This is not a reason to reject them**: a custom catalog *is* a schema we write, and
   format C shows a bind-only A2UI-shaped catalog at a cost of +22 % schema bytes and +2–8 % output bytes
   over B.
2. Graph properties (cycles, depth, reachability, counts) and tenant checks cannot be expressed in a
   strict schema. A server validator is required whatever format is chosen.
3. Text in headings is safe only because the renderer and the text form treat it as text. That is a
   renderer invariant to test, not a schema property.

### 17.5 Text fallback and layout

The resolver produced the text fallback from bindings only (dashboard 433 bytes, comparison 229, workflow
444), well within the 8 000-character text appendix that history and copy use today.

**Defect found:** the comparison fallback printed `Çmimi 990` without the currency, because the field type
`money` was not formatted with a currency. Formatting must be driven by the dataset's field type and unit,
in one shared formatter used by the web renderer and the text form. A test must check that every value in
the rich form appears in the fallback with its unit (§8.3 rule 2). The harness caught this on synthetic
data. It is exactly the class of defect the meaning-invariant tests exist for.

Layout: the static render (`poc.html` next to the harness) uses the `--ui-*` values and semantic colours,
a 3-column grid collapsing to one column below 720 px, and `prefers-color-scheme: dark`. It was opened in
the browser pane, but the pane cannot screenshot local files, so **responsiveness is checked structurally
(CSS), not visually**. Visual checks at 375 px and 1280 px, in light and dark, belong to the in-app PoC
(§19.4).

## 18. A2UI 1.0 and json-render re-evaluated

Three concerns must be kept apart:

| Concern | What it is | Ours today | A2UI 1.0 | json-render |
|---|---|---|---|---|
| **Model execution** | who calls the LLM, with which prompt and schema, metering, budgets | `lib/ai/model.ts` (Responses API, strict schema, usage, failure reasons) | nothing: the protocol does not call a model; agent SDKs (Python/TS/Dart, ADK) are optional | nothing: "does not call a model itself"; examples use the AI SDK's `streamText`, and `experimental_createEvaluator` uses Vercel AI Gateway |
| **Protocol / wire format** | the JSON that describes a surface | `blocks` v1 (flat list ≤ 4) | `createSurface`, `updateComponents` (flat `components` with `id`, `component`), `updateDataModel` (JSON Pointer `path`, `value`), `deleteSurface`, `action`, function calls; catalogs as JSON Schema with negotiation (`supportedCatalogIds`) | `{root, elements, state}`, SpecStream = JSONL RFC 6902 patches; `$state`, `$bindState`, `$item`, `$cond`, `$template`; `visible`, `on` actions with `confirm` |
| **Transport** | how messages move | JSON response of `/api/business-assistant` | transport-agnostic (AG-UI, A2A, MCP bindings; SSE / WebSocket / REST) | JSONL stream; AI SDK helpers optional |
| **Rendering** | turning the spec into UI | `AssistantMessageBody`, `DataChart`, `Results` | official React, Angular, Lit, Flutter, SwiftUI renderers (Jetpack Compose on 0.9.1 at release), Apache-2.0 | React, Vue, Svelte, Solid, React Native, shadcn and others, Apache-2.0 |

So **adopting a protocol or renderer does not require replacing our orchestration**. The model call stays
in `lib/ai/model.ts`. The schema it fills can be an A2UI- or json-render-shaped Zod contract (§17). The
server sends the data model itself (`updateDataModel` in A2UI terms, the host `StateProvider` store in
json-render terms), so the model never writes data. Part I's statement that json-render "conflicts with
principle 1" judged its default examples. With a host-supplied store and a bind-only catalog, the
principle can hold. What remains true is narrower:

- **json-render**: the spec shape is not strict-compatible as documented (§17.2); requiring bindings is not
  documented; candidate composition (`experimental_composeSpec`) is experimental and its evaluator runs on
  Vercel AI Gateway. Its *pattern* (app-owned candidates, `maxElements 32`, `maxDepth 8`) is worth
  copying (mode K), and its runtime is not needed for that.
- **A2UI 1.0**: stable (1.0; the spec page is marked current, last updated 2026-06-08), with a flat,
  id-based list that streams and upserts naturally, a data model kept apart from components, custom
  catalogs as JSON Schema, catalog negotiation, accessibility fields (`@accessibility`), checks, and
  renderer functions that run only catalog-defined code. It also has **official native renderers
  (SwiftUI, Flutter, Compose)**, which would matter only if the native app question (§14) is decided in
  favour of a native renderer. Costs: its basic catalog allows literals, so we must ship our own catalog. Its
  validator and renderers were not run here (installing them needs approval). How faithful format C is
  to the 1.0 schema is **emulated from the spec, not validated with the official schema**.

## 19. Read-only proof of concept design

### 19.1 Goal and scope

Show, on synthetic datasets with server-style provenance and with no model call, that constrained
composition (mode C, A2UI-shaped) renders three novel layouts through the **existing** web components and
lowers to text without losing meaning. Read-only: there are no actions, forms or calculators.

### 19.2 Scenarios (the same as the harness)

1. **Composed analytics dashboard**: prose, a 3-metric grid of counts with deltas (orders, inbound
   messages, customers), then a 2-column row of a bar chart (orders per day, 7 days) and a status summary
   (64 / 19 / 3). *The harness in §17 used revenue and conversion scalars, written before scope decision 3.
   They have the same `scalar` shape and unit-tagged formatting, so the measured sizes and safety results
   carry over (a few bytes of label text differ). The PoC fixtures must use counts only.*
2. **Product comparison**: prose plus a comparison of three bound rows over three chosen fields (price,
   stock, sold in 30 days). The model chose the rows and the fields; the server provided the values.
3. **Workflow / process**: a section with a model heading, a process diagram from the published
   workflow graph (with a condition and two branches), and the timeline of one order.

Each scenario also has the attack fixtures from §17.4, which must be rejected or neutralized.

### 19.3 Numbers in prose

In compose-after-read paths, the model writes prose with the data in view, so it may write a number.
Reuse the customer agent's slot mechanism: prose refers to values as `[[value:h3]]` (h3 = a turn-scoped
handle of an offered scalar or cell), and the server fills it with the formatted value, as
`renderPriceSlots` does for prices. An unknown handle is never guessed. The PoC includes one slot. A
policy decision remains open: whether prose with *unslotted* digits is shown with a note or kept as
today's search answers are.

### 19.4 How it would run (when approved)

- Fixtures: `src/lib/presentation/__fixtures__/poc-*.json` (synthetic, labelled as such).
- Tests (Vitest): schema acceptance and rejection, tree validation, resolution with a tenant mismatch,
  the text fallback containing every value with its unit, render snapshots of the web renderer, and
  escaping.
- Visual check: a Chat Lab-only or dev-only page that renders the fixtures through
  `AssistantMessageBody`, screenshotted at 375 px and 1280 px in light and dark. It is not reachable in
  production navigation, and it is clearly labelled as synthetic (AGENTS.md: synthetic data only in
  isolated, labelled prototypes).
- No model call, no database write, no migration.

## 20. Smallest viable integration (no migration, no parallel renderer)

The existing column already allows it:

- `assistant_messages.blocks` accepts any JSON array of **1–4 elements up to 73 728 bytes**
  (`20261124120000_assistant_message_blocks.sql`). A composed surface can be stored as **one block**
  `{ "type": "surface", "version": 2, "components": [...], "data": {resolved datasets with provenance},
  "text": … }`. That needs **no migration**.
- `parseBlocks` drops unknown block types, so older clients and the native web view show the message
  text, which still carries the text appendix (`blockReply` / `blockCaption`). The degradation is the one
  that exists today.
- Rendering: add a `surface` reader to the `readers` map in `blocks.ts` and one branch in
  `AssistantMessageBody` that renders the surface through the existing `Metrics`, `Results`, `DataChart`
  and a small layout/timeline/diagram set (the diagram reuses the workflow graph primitives). That is the
  same renderer, not a second one.
- Model: offer the composition schema only on the answer attempt of a `search` turn (compose after read),
  with datasets built from `search-blocks.ts`. That is no new call. The report chart router stays as it
  is in this first step, and moving it into `planRequest` (§16.2) is step two, behind the benchmark.
- Tracking: a `assistant.presentation` capability with points `offered`, `composed`, `defaulted`,
  `rejected` and reason codes, plus an honest entry in `agent-report/capabilities.ts`.
- Feature switch per business (`business-assistant/feature-switches.ts`). When it is off, the turn is
  exactly today's.

Files touched by that step: `blocks.ts`, `search-blocks.ts`, `service.ts` (one schema addition on the
answer attempt), `message-blocks.tsx` (+ small components), `feature-switches.ts`, the two capability
files, and tests. Nothing in `supabase/`.

Limits accepted for this step (consistent with the scope): web panel only, no streaming, and the surface
size is bounded by the existing 72 KiB check. The dedicated `presentation` column from §10.3 waits until
production data shows it is needed.

## 21. Revised recommendation and trade-offs

### 21.1 Decision

**Adapt, do not adopt runtimes: build our implementation on an A2UI 1.0-shaped profile.**

- **Model execution: keep ours** (`lib/ai/model.ts`). No AI SDK, no gateway. Composition rides on an
  existing call (§16).
- **Protocol: A2UI 1.0-shaped**, a subset in which our model writes only `updateComponents`. The server
  writes the data model (resolved datasets with provenance) and the text. The catalog is our own and
  bind-only, with turn-scoped handles in strict enums. It is versioned as `agjenti.catalog/1`.
- **Validation: ours** (Zod + the tree validator + the tenant check at resolve time), whatever the format.
- **Rendering: ours on web** (the existing components), in the Assistant panel only.
- **A2UI shape or in-house shape: decide with the native question.** With the web panel as the only
  renderer, the A2UI shape's main benefit (official native renderers, interop) is only an option, while its
  cost is measured: +22 % schema bytes and +2–8 % output (§17). Phase 1 does not depend on this choice
  (it changes no model contract), and the two shapes convert mechanically (the harness maps B to C with a
  20-line function). Recommendation: keep the A2UI shape if a native renderer is likely; otherwise use the
  in-house shape B, with the same bindings, validator and renderer. Settle it before Phase 2.
- **Composition modes:** C (constrained primitives) as the default on answer attempts; K (candidates) where
  the model composes before any read (reports); S (selection) is kept only as the fallback when the
  schema budget is tight.
- **json-render:** do not adopt the runtime. Copy the candidate pattern and its bounds.

### 21.2 Trade-offs

| Choice | Gain | Cost / risk | Evidence |
|---|---|---|---|
| Composition (C) over selection (S) | novel layouts, row and field subsets, unseen requests | ≈ +870 schema tokens on the attempts that offer it, ≈ +150 output tokens; more layouts to test | §17.2–17.3 |
| Bind-only enums in the strict schema | literal, foreign-dataset and wrong-shape outputs impossible by construction | per-turn schema breaks prompt caching after the schema; the schema grows with offers (bounded by handles) | §17.2, §17.4 |
| A2UI shape (C) over in-house shape (B) | interop and native renderers (only if native is decided), a stable spec | +22 % schema bytes, +2–8 % output; fidelity to the 1.0 schema not yet validated | §17.2–17.3, §18 |
| Not running A2UI or json-render packages | no new dependency or supply-chain surface; the bundle unchanged | our own renderer and validator to maintain | §18 |
| Removing the chart router (step 2) | −1 call per non-briefing turn, less latency, no 96 000-character history payload | the router's narrow guard must move into `planRequest`; benchmark risk | §16 |
| No migration (surface in `blocks`) | ships without a schema change | 72 KiB and a 4-block cap; mixed v1 and v2 rows | §20 |

### 21.3 Not yet measured (needed before Phase 1 is approved)

1. **Real model quality** of composition: whether the configured model picks sensible layouts on E1/E2.
   This needs paid runs and explicit approval.
2. **Real token counts** with a tokenizer, and the effect on the cached share.
3. **Fidelity to A2UI 1.0**: validate format C against the official 1.0 schema and basic catalog (needs
   installing or downloading them, with approval).
4. **Visual layout** at 375 px and 1280 px, light and dark, through the real components (§19.4).

### 21.4 Updated Phase 1 acceptance criteria

- The PoC (§19) passes: three scenarios render through `AssistantMessageBody`; every §17.4 attack is
  rejected or neutralized; the fallback contains every shown value with its unit (the currency defect
  fixed); visual checks pass at both widths in both themes.
- Integration as §20: no migration; web panel only; the Customer Agent untouched; no revenue or conversion
  dataset; with the switch off, behaviour is identical (characterization tests);
  no new model call on any path; the search answer attempt carries the composition schema only when
  datasets exist.
- Grounding check 100 % on stored surfaces; zero tenant mismatches; capability tracking registered.
