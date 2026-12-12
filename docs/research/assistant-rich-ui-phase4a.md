# Assistant Phase 4a: rich Generative UI components (2026-12-12)

Branch `feat/assistant-rich-generative-ui` (Desktop session: presentation protocol, validation, composition contract,
renderer, lab). Not merged, not deployed. No model call, no migration, no switch changed. The backend session's
contract proposal (`docs/research/assistant-phase4-entity-contract.md` on `feat/assistant-entity-intelligence`) is
reconciled in §5.

## 1. What was built

All on the existing pipeline: readers → datasets → the answer call's composition contract → `composedSurface` /
`readSurface` → `formatOwnerReply` (stored text) → `AssistantMessageBody` / `PresentationSurface`. No second engine, no
new model call, no keyword routing.

| Component | Binds | What it guarantees |
|---|---|---|
| `donut` | `distribution` with `split: "exclusive"` | Slices only over parts the reader declared exclusive: the contract offers no donut otherwise, the validator refuses one (`donut_not_whole`). Central total ("të paktën" when partial), legend with count and share, choose a part (legend button or slice) to highlight it, `<title>` tooltips, a polite live region, and a "Shiko si tabelë" alternative. |
| `status` (changed) | `distribution` | With `split: "overlapping"` (interests the Agent read) it shows one bar per part and **no total**, and says why. Absent `split`: exactly as before. Evidence label and the reader's coverage note are shown. |
| `collection` | `records` | One dataset as `carousel` (scroll-snap, swipe, arrow buttons, ←/→ keys), `grid` or compact `list`. Stable keys (row id + handle), at most 24 shown, "N nga M" when fewer than the total. Photo or initials (missing link, non-https link, or a link that fails to load). |
| `entity` | `records` + one row | Name, subtitle, status badge, top facts, and each `group` closed under its heading. |
| `checklist` | `checklist` (new shape) | `done` (verified), `pending` (existing open item), `unknown` (could not be read), `suggested` (the Agent's recommendation, listed apart and never a step). Nothing can be ticked or submitted. |
| `progress` | `checklist` | `done / (done + pending + unknown)`; suggestions excluded; unknown counted as not done and named. No steps → "Asnjë hap i përcaktuar". |
| `diagram` (changed) | `graph` | `origin` badge: published process, the platform's fixed cycle, or illustrative. Below 520 px of its own width it becomes a vertical list (each step and where it leads); the drawing stays on wider screens. Text form lists steps joined to nothing. |
| `table`, `comparison`, `plot` (changed) | `records` | Same currency rule, evidence in column labels, dates in the business zone, image fields never printed. |

**Rules shared by renderer and text form** (`src/lib/presentation/fields.ts`):
- *Currency completeness inside a dataset.* Money fields that are one measure in several currencies share
  `measure`; wherever one is picked, all are shown, in the panel and the stored text. (Across datasets the existing
  `completeParts` still applies, extended to collections and entity cards.)
- *Evidence.* `provenance.evidence` labels a whole dataset; a records field may name its own. Declared and AI values are
  labelled in cards, table headers and text ("deklaruar nga klienti", "interpretim i AI-së").
- *Links.* Only when the reader set `linked: true` on the dataset, and only through a fixed table:
  product → `products/<id>`, order → `orders?order=<id>`, knowledge → `knowledge?entry=<id>`. Customers have no page in
  the dashboard yet, so no link. Ids are URL-encoded; no route or URL is ever read from data.
- *Images.* https only, from the reader's own record; anything else shows initials, and the validator refuses an
  image value that is not https (`image_invalid`).

## 2. Protocol changes (all additive and optional; stored surfaces read unchanged)

- `Provenance.evidence?: "verified" | "declared" | "ai_interpretation"`.
- `distribution.split?: "exclusive" | "overlapping"`, `distribution.note?`.
- `records.fields[]`: types `date` and `image`; `role?: "title" | "subtitle" | "status"`; `evidence?`; `measure?`;
  `group?`. `records.groups?`, `records.linked?: true`, `records.note?`. Dataset fields up to 16 (a component still
  picks at most 8).
- New dataset shape `checklist`; new components `donut`, `collection`, `entity`, `checklist`, `progress`.
- `graph.origin?: "published" | "system" | "illustrative"`.
- New validation codes: `donut_not_whole`, `image_invalid`, `date_invalid`, `role_invalid`, `measure_invalid`,
  `group_unknown`, `checklist_invalid`.
- Tokens: `--ui-entity-card`, `--ui-entity-image`, `--ui-donut` in `workspace-standard.css`.

## 3. Model composition contract

`compositionContract` / `answerContract` offer `collection` and `entity` (row handles and field keys as enums),
`checklist`, `progress`, and `donut` **only over exclusive distributions**. `describeOffer` now tells the model a
records dataset's `entity`, whether it has `photos`, its `sections`, a distribution's `split`, a dataset's `evidence`,
a checklist's item count and a graph's `origin`. `PRESENTATION_GUIDE` gained three sentences on when to use slices,
entity cards, collections, checklists and the diagram origin; simple answers stay text as before. The answer schema
grows only when such datasets are offered; today no production reader offers them, so production prompts and schemas
change only by the guide text.

## 4. Lab (synthetic, development only)

`/lab/presentation`, section "Komponentë të pasur (Phase 4a)", cases `r1`–`r11`: the same products as carousel, grid
and list (one photo missing, one link that does not resolve); customer card (ALL + EUR, declared and AI values);
order card (linked); donut with five statuses; overlapping interests (bars without total) and the refused donut over
them; a composed product report (metric, ranking, cards, collapsed donut); a partial currency pick completed; a
readiness checklist with progress; a published diagram beside an illustrative one. Every case goes through
`composedSurface`, `formatOwnerReply` and a JSON round trip (as after a history reload) before `AssistantMessageBody`;
the stored text (what history and copy use) is shown under each reply.

Checked in the browser at 1280 px and 390 px, light and dark. Review screenshots are kept locally in
`docs/research/genui-phase4a-shots/` (not committed). Fixed during the check: status badge crowding card titles,
missing values overflowing, 2-column grids squeezing a checklist on a phone, the diagram showing both list and
drawing, and overlapping interests being summed into a total.

## 5. Reconciliation with the backend contract proposal

| Proposal | Decision here | Adapter work at integration |
|---|---|---|
| P1 image `{src, alt}` with own-storage prefix | Image is a field type with an https **string** value; alt is empty (the name is next to it). Validator checks https; the prefix check is not in the browser validator (it has no Supabase URL and Instagram-imported photos live elsewhere). | Offer only links from the product's stored photos (`productPhotos`), https only; leave out what should not load. |
| P2 navigation by entity | Accepted, with the dashboard's real routes: `orders?order=` (not `?id=`); customers have no detail page, so no link. The reader's guarantee is made explicit: `linked: true`. | Set `linked: true` only where each row id is that entity's own record (order-line rows of one order are fine). |
| P3 evidence class on provenance | Accepted as `provenance.evidence` (`verified` / `declared` / `ai_interpretation`, the classes `readers.ts` already uses), plus a per-field override so one entity card can hold all three, each labelled. | Either keep classes in separate datasets (works) or put them in one customer dataset with `group` + field `evidence` for a single card. |
| P4 `coveredFrom` on provenance | Not added: the reader's `note` carries coverage in the reader's own words (the §19.23 wording), avoiding a second source of that text. | Keep notes. |
| P5 `date`, `status` | `date` accepted (any ISO date or moment, shown as the business's day). Status is a text field with `role: "status"` (badge); tone maps deferred. | Use ISO dates; mark the status field with `role`. |
| Readiness as `steps` | `steps` has no "unknown" and no "suggestion": readiness should be a `checklist`. | Emit `checklist`; `timeline` stays for an order's path. |
| Prices in two currencies as text ("2 200 ALL · 25 EUR") | Prefer two money fields with one `measure`, so the formatter, sorting and completeness apply. | Split per currency with `measure`. |
| Interest classes as records | Fine (rows, not slices). As a distribution it would be `split: "overlapping"`. | — |
| Workflow graph | Add `origin: "published"` (own process) or `"system"` (automatic process). | Set `origin`. |
| §7 `uiContext.activeView` | Not implemented in this branch (the server side is on the backend branch). | Client keeps `{dataset, query, change}` of the latest changed view and sends it with the next message; cleared on reset. |

## 6. Phase 4b extension points (not implemented)

- A checklist item could carry an existing operation reference for `prepare → preview → confirm`; today items have
  none and nothing is clickable.
- Entity cards could offer an action from the operation catalog beside the link; the link table in `fields.ts` is the
  single place routes are defined.
- Forms would be a separate component bound to an operation's input schema, never to free model text.

## 7. Limitations

- No production reader produces `checklist`, `split`, images, roles, `measure`, `linked` or `origin` yet: in
  production the new components cannot be chosen until the adapters (§5) are integrated.
- The model's choice among the new forms is unmeasured (no paid calls in this phase).
- Carousel arrow keys work when the track has focus; there is no roving focus between cards.
- Customer cards have no link (no customer page). The lab's photos are public placeholders.
- The donut colours reuse the five tones; more than five parts repeat colours (the legend and table stay exact).

## Integration status (2026-12-12)

Reconciled in `integration/assistant-phase4a` (audit §19.26). Changes from the provisional decisions above:
- Photos are not "https only": the record's own link, this business's storage folder or the outside link the photo copy
  kept; any other storage folder is refused (`src/lib/products/photo-link.ts`).
- §7 `uiContext.activeView` is implemented on the client (`active-view.ts`, the panel's request).

