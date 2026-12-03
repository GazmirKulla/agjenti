# Agjenti.app — Independent Architecture & Dependency Audit

| | |
|---|---|
| Commit | `78e7c89c1b5d8172e4e74916084b231b0a65e989` (branch `main`, 2026-12-03, 816 commits) |
| Working tree | untracked only: `.claude/`, root `architecture.dot/.svg`, `dependencies.json`, `folders.svg`, one plan doc. No tracked changes. |
| Audit artifacts | this file; `docs/audits/architecture/` (`dependencies.json`, `metrics.json`, `function-complexity.json`, `scores.json`, `diagrams.md`, 5 `.dot` + `.svg`) |
| Application code changed | none |

**Evidence labels used below:** **[V]** verified in source, graph or a command run here · **[R]** potential risk, plausible but not demonstrated · **[O]** opinion / recommendation.

---

## 1. Executive summary

Agjenti.app is a **Next.js 15 modular monolith in name, a layered monolith in practice**. It has three layers (`app` → `components` → `lib`) and 58 feature folders under `src/lib`. The layer direction is enforced and clean. The feature folders are **not** independent modules.

- **[V] The file graph is clean; the module graph is one cluster.** There are 0 runtime import cycles between files and 0 unresolved imports. The existing `deps:check` gate also passes. Yet **42 of the 58 `src/lib` modules form a single strongly connected component**, and **58 module pairs import each other at runtime in both directions**. The cluster includes the infrastructure modules (`supabase`, `ai`, `tenant`, `tracking`, `runtime`). In practice, almost any domain can reach almost any other.
- **[V] The core execution design is good.** The customer-agent turn goes through one coordinator. The model's reading is a Zod-validated observation whose evidence must literally appear in the customer's message. State changes come from a deterministic transition function. Side effects go through SQL leases, revision-checked checkpoints, idempotent replay and a "never retry an uncertain effect" rule (`src/lib/orchestration/run-turn.ts:45-104`). That is above the industry norm for LLM agents.
- **[V] The weak points are concentration and coupling, not missing safeguards.**
  - `processConversation` is one function of 435 lines with an approximate cyclomatic complexity of 265 (`src/lib/orchestration/conversation.ts:56`).
  - The turn API has 38 optional parameters.
  - Order, booking, prospect and provisioning logic is wired directly into the generic coordinator.
  - 35 files construct their own OpenAI client.
  - 253 files use the service-role database client, with tenancy enforced only in application code.
- **[V] Testing is broad but not a release gate.** 472 unit test files run: 3,213 tests pass and 55 are skipped. Vitest still **exits 1** because of 22 unhandled rejections from 3 Assistant test files. The deploy build (`yarn build`) runs only 2 test files. There is no CI configuration in the repository, and coverage is not measured.

**Weighted score: 5.75 / 10. Structural score from the dependency graph alone: 5.2 / 10.** A major redesign is **not** justified. The right next steps are module-boundary rules, splitting the coordinator, a single LLM port, and making the test suite a gate.

---

## 2. Repository baseline

### 2.1 Stack [V]

| Area | Version / choice |
|---|---|
| Runtime / framework | Next.js `^15.5.9` (App Router, `output: "standalone"`, Turbopack dev), React 19.1.0 |
| Language | TypeScript 5, `strict: true`, path alias `@/*` |
| Database | Self-hosted Supabase (`@supabase/supabase-js ^2.117.2`, `@supabase/ssr ^0.12.7`), 193 SQL migrations, logic heavily in SQL RPCs |
| AI | `openai ^7.26.0`, Responses API, `json_schema strict`, `store: false` (40 call sites set it) |
| Validation | `zod ^4` (21 production importers) |
| Payments / integrations | `@nebula-ltd/pok-payments-js 2.1.2`; Meta Graph (Instagram, WhatsApp), Google Calendar, ZANA (hand-written clients) |
| Tests | Vitest 4, Playwright 1.64.1, `node --test` e2e isolation suites |
| Architecture tooling | dependency-cruiser 18.9.0 (`.dependency-cruiser.cjs`, empty known-violations baseline) |
| Deployment | Dockerfile → `yarn build` (Coolify on a VPS); `vercel.json` with 15 cron entries is also present |

There are only 14 runtime dependencies, which is a lean set **[V]**.

### 2.2 Size [V]

| Measure | Value |
|---|---:|
| `src` files analysed | 1,513 |
| Production files | 1,036 (≈ 86k lines TS/TSX; 103k incl. CSS) |
| Test files | 477 (≈ 39.8k lines) |
| Next.js entry points (pages, layouts, routes, middleware) | 198 |
| API route handlers | 84 (15 cron, 2 webhooks) |
| `src/lib` modules | 58 |

### 2.3 Entry points [V]

- `src/app/**/page.tsx|layout.tsx`: server components; 28 of them call `createServiceSupabase` directly.
- `src/app/api/**/route.ts`: 84 handlers. Authentication is spread across many helpers: `getSessionUser`/`requireBusinessAccess`, `transportAccess`, `catalogAccess`, `mobileInboxAccess`, `getRequestUser` + `permittedWrite`, per-business bearer secret (`integrations/[businessId]/order-status`), a share token, and Meta HMAC.
- `src/middleware.ts`: Supabase session refresh.
- Background work: SQL `claim_*` queues (11 distinct RPCs, 15 `for update skip locked` in migrations) driven by cron routes and `after()` continuations.

### 2.4 Architectural style — verdict [V]

| Candidate | Fits? | Evidence |
|---|---|---|
| Layered | **Yes** | `lib` never imports `app`/`components` (0 edges, enforced by the `lib-not-to-ui` rule) |
| Modular monolith | **Nominal only** | 42/58 lib modules in one SCC; no module-level public API (median "exposure" — share of a module's files imported from outside — is 0.84) |
| Clean / Hexagonal | **Partial, inside the process kernel only** | `orchestration/contracts.ts`, `transition.ts`, `run-turn.ts` take adapters (`ToolAdapter`, `processExecutionStore`); everywhere else, domain code calls Supabase and OpenAI directly |
| Database-centric | **Yes, significantly** | Idempotency, leases, policy (`can_execute_business_action`), billing (`apply_billing_payment`) live in SQL RPCs |

**Classification:** a layered Next.js monolith with a database-centric core and an internal hexagonal kernel for the customer-process runtime.

### 2.5 Existing enforcement [V]

`.dependency-cruiser.cjs` defines five rules: no runtime cycles, `lib` must not import UI, production must not import tests, no unresolvable imports, no devDependencies at runtime. The baseline is empty and the check passes: *"no dependency violations found (1525 modules, 4910 dependencies cruised)"*.

The other checks are:

- **Capability tracking coverage:** `src/lib/tracking/coverage.test.ts` and `src/lib/actions/operations/coverage.test.ts`. These run inside `yarn build`.
- **Phrase heuristics:** an AGENTS.md rule against phrase lists. The unit tests use labelled semantic fixtures instead of recognisers (`src/test/semantic-fixtures.setup.ts`).

**There is no rule about module boundaries**, which is why the module-level cluster grew unnoticed.

---

## 3. Verified architecture metrics

The graph was regenerated with `npx depcruise src --output-type json` (`tsPreCompilationDeps: true`). Metrics were computed by the audit script into `docs/audits/architecture/metrics.json`.

### 3.1 Graph totals [V]

| Metric | Value |
|---|---:|
| Modules cruised (incl. 12 npm packages) | 1,525 |
| Dependencies cruised | 4,910 |
| Internal edges (all, de-duplicated per file pair) | 4,801 |
| Internal edges, production only | 3,665 |
| — runtime | 3,227 |
| — type-only | 438 (12%) |
| — dynamic `import()` | 11 |
| — re-export | 11 |
| Average outgoing internal deps per production file | 3.54 |
| Unresolved imports | 0 |
| Maximum dependency depth (longest chain, production) | 34 (`src/app/b/[slug]/agents/process/page.tsx`) |
| Files at depth ≥ 15 | 375 of 1,036 |

### 3.2 Circular dependencies — three levels

| Level | Result |
|---|---|
| **File, runtime** | **0** SCCs [V] |
| **File, incl. type-only** | 9 SCCs (22, 6, 3, 3, 3, 2, 2, 2, 2 files). The largest links `supabase/service.ts`, `runtime/*`, `ai/*`, `capabilities/*`, `workflows/*`, `orchestration/contracts.ts`, `products/*`, `catalogs/ranking.ts`. The 6-file one links `actions/operations/service.ts` ↔ `business-assistant/service.ts` ↔ `products/import-service.ts`. These are harmless at runtime but show that the types are entangled across domains. [V] |
| **Functional module** | **2 SCCs**: 42 `src/lib` modules, and 19 UI modules (`components/*` + `app/b` + `app/onboarding`). The result is identical with runtime-only edges. [V] |
| **Layer** | Acyclic except `components → app` (3 edges: 2 CSS imports, and `components/dashboard/inbox-workspace.tsx → app/b/[slug]/inbox/[conversationId]/thread-client.tsx`). [V] |

Only 16 lib modules are outside the large SCC: `crypto, http, billing, account, home, mobile, team, dates, admin, charts, channels, theme, flows, native, agent-report, (root)`.

### 3.3 Infrastructure back-edges that cause the module cycle [V]

| Edge | Location |
|---|---|
| `supabase → runtime` | `src/lib/supabase/service.ts:2` (`guardIsolatedClient`) |
| `runtime → calendar` | `src/lib/runtime/isolated-run.ts:1` |
| `runtime → capabilities` | `src/lib/runtime/collection-policy.ts:3` |
| `ai → agents` | `src/lib/ai/usage.ts:4`, `ai/complete.ts:2`, `ai/model-choice.ts:1`, `ai/prompts/catalog.ts:1-2` |
| `tenant → ai`, `tenant → businesses` | `src/lib/tenant/access.ts:4-5` |
| `tracking → business-assistant`, `tracking → actions` | `src/lib/tracking/capabilities.ts:1-2` |
| `capabilities → actions/agents/calendar` | `capabilities/registry.ts:1`, `workflow-semantics.ts:4`, `assessment.ts:5` |
| `dashboard → actions/settings/calendar` | `dashboard/modules/visibility.ts:2`, `modules/actions.ts:6`, `management-summary.ts:2` |

The `supabase → runtime` edge is intentional: the test-isolation proxy. Its placement, however, means the lowest-level module depends on a policy module, which depends on `capabilities`, which depends on `actions`, which depends on half of the domain. One edge closes the loop for everything.

### 3.4 Orphans and dead-code candidates [V]

- **15 production files with no importer at all.** These are dead-code candidates; some may be loaded by convention. Examples: `src/lib/env.ts` (an unused `requireEnv`/`optionalEnv` helper, while 164 sites read `process.env` directly), `src/lib/agents/ai-actions.ts`, `src/lib/conversations/execution-receipt.ts`, `src/lib/workflows/order-definition.ts`, `src/lib/workflows/visual/facts.ts`, `src/components/dashboard/billing-checkout.tsx`, `module-placeholder.tsx`, `settings-tabs.tsx`, `src/components/setup/workspace.tsx`, `src/components/training/training-entry.tsx`.
- **11 production files imported only by tests**, for example `src/lib/workflows/execution-policy.ts`, `workflows/linear.ts`, `workflows/field-candidates.ts`, `workflows/visual/actions.ts`, `onboarding/capability-groups.ts`, `actions/operations/manual-surfaces.ts`. These are either test support kept in `src/lib`, or functionality that the runtime no longer uses.

### 3.5 Limitations of the graph

- Only `src/` was cruised. `e2e/`, `scripts/`, `supabase/` (SQL) and `prompts/*.md` (loaded at runtime by `src/lib/ai/prompts/files.ts`) are outside it.
- Dynamic `import()` is counted (11 edges), but the turn coordinator is reached through one: `conversations/process-agent-turn.ts:120`.
- SQL RPC calls (`db.rpc("claim_…")`) create runtime coupling through the database that no static tool sees. The 193 migrations hold a large share of the business rules.
- Next.js file-convention routing, `after()` continuations, cron schedules and HTTP self-calls (`discovery/continue.ts` `workerOrigin`) are runtime links that are invisible to the graph.
- npm packages are excluded from the internal metrics.
- Type-only edges are kept in fan-in/fan-out and module coupling but excluded from the "runtime" variants. Both numbers are reported where they differ.

---

## 4. Module-level architecture

### 4.1 Coupling table (top 15 by cross-module edges) [V]

`Ce`/`Ca` = distinct modules depended on / depending. `I` = Ce/(Ce+Ca). Cohesion = internal edges / (internal + outgoing). Exposure = share of the module's files imported from outside it.

| Module | Files | LOC | Ce | Ca | Out edges | In edges | I | Cohesion | Exposure |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| components/dashboard | 92 | 9,943 | 38 | 20 | 120 | 201 | 0.66 | 0.47 | 0.58 |
| app/b | 70 | 3,345 | 52 | 1 | 305 | 2 | 0.98 | 0.01 | 0.03 |
| lib/conversations | 52 | 4,585 | 26 | 29 | 160 | 118 | 0.47 | 0.30 | 0.69 |
| lib/supabase | 4 | 186 | 1 | 70 | 1 | 269 | 0.01 | – | 1.00 |
| lib/business-assistant | 45 | 4,884 | 23 | 16 | 151 | 78 | 0.59 | 0.37 | 0.69 |
| lib/agents | 31 | 1,846 | 20 | 28 | 81 | 125 | 0.42 | 0.26 | 0.84 |
| lib/products | 38 | 4,421 | 17 | 25 | 81 | 98 | 0.40 | 0.42 | 0.84 |
| lib/tenant | 1 | 112 | 3 | 47 | 4 | 158 | 0.06 | – | 1.00 |
| lib/workflows | 35 | 1,991 | 11 | 19 | 39 | 113 | 0.37 | 0.65 | 0.71 |
| lib/orchestration | 36 | 4,041 | 22 | 13 | 102 | 46 | 0.63 | 0.54 | 0.42 |
| lib/ai | 10 | 529 | 2 | 28 | 8 | 135 | 0.07 | 0.33 | 0.90 |
| lib/dashboard | 22 | 2,362 | 5 | 33 | 10 | 129 | 0.13 | 0.77 | 0.95 |
| lib/actions | 19 | 1,583 | 19 | 22 | 62 | 63 | 0.46 | 0.33 | 0.84 |
| app/admin | 37 | 3,151 | 24 | 0 | 122 | 0 | 1.00 | 0.19 | 0.00 |
| lib/discovery | 16 | 1,342 | 12 | 22 | 52 | 43 | 0.35 | 0.30 | 0.75 |

### 4.2 Per-module assessment

| Module | Responsibility | Assessment |
|---|---|---|
| **orchestration** (Agent Core kernel) | Process contracts, deterministic transitions, turn protocol, adapters, reply composition | The **best-designed module** in the repo: explicit `Snapshot`/`Observation`/`Transition` contracts (`contracts.ts`), pure `transitionCustomer`, a durable store abstraction. Its coordinator `conversation.ts`, however, imports 50 files across 15 modules (orders, bookings, catalogs, campaigns, prospects, discovery, business-profile, training). The kernel is clean; the module boundary around it is not. [V] |
| **conversations** | Inbound transport, queue, customer records, context, inbox reads, reply suggestion, escalation, knowledge requests | Low cohesion (0.30): it is a channel pipeline, an inbox read model and several LLM side-readers in one folder. It is bidirectionally coupled with agents (18/10), orchestration (14/6), instagram (18/2) and calendar. [V] |
| **agents** | Agent configuration, behaviour, model choice, test chat, training | A grab bag: model routing (`agents/model.ts`, imported by `ai/`), test-chat execution, training and grounding. Cohesion 0.26; 84% of files are imported from outside. [V] |
| **business-assistant** | Owner-facing assistant (planning, operations, proposals, briefing) | A separate agent with its own pipeline (`service.ts` 917 lines; `planRequest` complexity 124). It is runtime-cyclic with `actions/operations` via `plans.ts ↔ service.ts ↔ workflow-apply.ts ↔ import-service.ts` (type-level SCC). [V] |
| **actions / capabilities** | Action catalog, operation catalog, capability registry and enforcement | Four overlapping registries: `actions/catalog.ts` (`actionCatalog`), `actions/operations/catalog.ts` (`operationCatalog`), `capabilities/registry.ts`, and process tool policies built inline in `orchestration/conversation.ts`. Plus `business-assistant/model.ts` `actions`. `product.create` is defined in both `actionCatalog` and `operationCatalog` with different fields. [V] |
| **workflows** | Visual editor model, publication, engine state | Reasonably cohesive (0.65). `workflows/visual/types.ts` has fan-in 50 and is a legitimate shared contract. [V] |
| **knowledge** | Knowledge entries, live sources, review | Cohesion 0.30, exposure 0.91: callers reach directly into its internals. [V] |
| **products / items / catalogs** | Catalog, import, pricing, retrieval | `items ↔ products` 2/18 suggests `items` is part of `products` in all but name. `products/pricing.ts` has the second-largest transitive impact (657 dependents). [V] |
| **orders** | Order amendment, external status | Cohesion 0.23, exposure 1.0: every file is used from outside; the order process itself lives in `orchestration/order*.ts`. [V] |
| **calendar** | Booking slots, Google sync | Imported by `runtime` and `dashboard` (lower layers), and bidirectional with `conversations`. [V] |
| **supabase / tenant / crypto / http** | Infrastructure | Small and stable (instability ≈ 0). `tenant/access.ts` (112 lines) is the single authorization source for page-level access; it also triggers AI-usage attribution and logo loading, so a mixed concern. [V] |
| **ai** | OpenAI client wrapper with metering, prompt files, model choice, JSON schema from Zod | A thin wrapper. It **does not abstract the provider**: callers still use `responses.create` shapes directly (35 files). It depends upward on `agents/model.ts` for model roles. [V] |
| **tracking** | Capability events, system events, health | Well conceived (coverage test enforces that every capability/job emits events). Its `capabilities.ts` depends on business-assistant and operation catalogs, which pulls tracking into the cluster. [V] |
| **runtime** | Isolated/test execution context, write guard | A good idea (`AsyncLocalStorage`-style context plus a proxy that refuses writes, `runtime/isolated-client.ts`), implemented as a Supabase proxy that allow-lists 4 read RPCs. [V] |
| **dashboard (lib)** | Panel module visibility, entitlements, i18n messages | `dashboard/modules/types.ts` has the largest transitive impact of all files (665). The entitlement logic sits under "dashboard" but is imported by runtime enforcement code. [V] |

**Verdict:** apart from `orchestration`'s kernel, `workflows` and the leaf infrastructure, the `src/lib` folders are **feature folders containing interconnected code, not independent functional domains**. **[V]**

### 4.3 Shared modules that are bottlenecks [V]

`supabase/service.ts` (fan-in 252), `tenant/access.ts` (158), `crypto/tokens.ts` (45), `orchestration/contracts.ts` (43), `tracking/system-events.ts` (39), `runtime/execution-context.ts` (35), `ai/openai.ts` (36), `ai/usage.ts` (34). Their high fan-in is legitimate. The bottleneck problem is that three of them (`supabase/service.ts`, `ai/usage.ts`, `tracking/capabilities.ts`) import *upward*, so their transitive closure includes domain code.

---

## 5. Agent Core deep audit

### 5.1 Message-processing pipeline [V, runtime order inferred from code]

1. **Webhook:** `src/app/api/webhooks/meta/route.ts` verifies `x-hub-signature-256` (`verifyMetaSignature`/`verifyMetaSignatureAny`), parses Instagram/WhatsApp payloads, stores echoes/receipts/reactions, and enqueues.
2. **Queue:** `conversations/workflow-queue.ts:113` claims via `rpc("claim_workflow_transport")`, an SQL lease with a fragment batch. The comment states there is no fallback to a legacy claim.
3. **Inbound:** `conversations/handle-inbound.ts:58` `handleInboundMessage` (464 lines, complexity 153) deduplicates (`webhook_events.external_event_id` unique; `messages` unique per connection + external id), looks up the connection, decrypts the token, ensures the customer, transcribes voice, and applies the pause/auto-reply rules.
4. **Coordinator:** `processAgentTurn` → dynamic import → `processConversationMessage` → `orchestration/conversation.ts:56` `processConversation`. The comment at `process-agent-turn.ts:118` claims a single coordinator with "no alternate engine". This is **confirmed**: test chat (`agents/test-chat/execute-turn.ts`) and live traffic reach the same function, and isolation is decided by `isIsolatedExecution()`.
5. **Context assembly** (inside the coordinator): process versions (owner's visual flow + automatic process built from products/settings), module entitlements (`runtimeModules`), grounding, catalog retrieval, the calendar, the business profile, campaigns, the prospect scan and customer memory, loaded in parallel. A 38-second deadline is set at `conversation.ts:94`.
6. **Interpretation:** `orchestration/interpret.ts:35` calls OpenAI with `json_schema strict` built from a Zod contract (`ai/model-schema.ts`). The output passes `parseObservation` + `resolveObservation` (line 46); invalid output becomes `InterpretationUnavailable("invalid_output")`, not a guess.
7. **Transition:** `transition.ts:44,61` rejects a fact whose evidence text is not in the current (or an earlier) customer message (`invalid_evidence`). Approvals are tied to a `factDigest` and an expiry; waits record `presentedAt` only from transport.
8. **Execution:** `run-turn.ts`:
   - a lease is required in live mode (`:45`);
   - an unfinished turn for a different event is refused (`:48`, `:72`);
   - effects left `running`/`unknown` by an earlier turn are reconciled through the adapter first;
   - the checkpoint is committed with `expectedRevision`, with replay detection (`:90`);
   - uncertain effects are never retried (`:99`);
   - at most 4 chained actions run per turn (`:104`).
9. **Response:** `orchestration/respond.ts:103` makes a second OpenAI call to compose the reply. Catalog references are rendered by the server and photos are revalidated by the queue before sending.
10. **After commit:** capability events, knowledge-gap notices and escalation are recorded only once the turn commits (`AgentTurnResult.capabilityEvents` doc comment).

### 5.2 Questions from the brief

| Question | Answer | Evidence |
|---|---|---|
| Is business logic separated from LLM reasoning? | **Yes, in the process kernel.** The LLM produces observations; `transitionCustomer` (pure) decides. **Partly elsewhere:** the Business Assistant's `planRequest` mixes model output handling, permission checks and persistence in one 408-line function. | `transition.ts:456`, `business-assistant/service.ts:216` |
| Are AI decisions validated before execution? | **Yes, on the production path.** Zod contract, evidence-in-message check, server-owned identities (`contracts.ts` header: "Model observations cannot supply identities, policies or receipts"), approval digests, SQL policy RPC `can_execute_business_action`. | `interpret.ts:46`, `transition.ts:44`, `conversation.ts` tool policy block |
| Clear boundaries? | **Kernel yes, coordinator no.** `contracts.ts`/`transition.ts`/`run-turn.ts`/`execute.ts` form a clean core. `conversation.ts` is the composition root and knows about every domain. | `conversation.ts` imports 50 files |
| Domain leakage into generic orchestration? | **Yes.** `conversation.ts` mentions bookings 51×, orders 26×, products 29× and hard-wires the tools `orders.status`, `order.create`, `booking.*`, `business.provision`, each with its own module-entitlement expression. Prospect scanning (an Agjenti.app sales feature) is gated by a policy (`prospectScanPolicy`), not hard-coded, which is compliant with AGENTS.md. | `conversation.ts:182-195` |
| Prompts coupled to business modules? | **Moderately.** Prompts are Markdown files (`prompts/`, 8 folders) loaded by `ai/prompts/files.ts`. However, `ai/prompts/catalog.ts` imports `agents/communication-policy` and `agents/training/model`. | `ai/prompts/catalog.ts:1-2` |
| Can the AI provider be replaced? | **Not without broad change.** 35 production files call `responses.create`, 38 construct `new OpenAI(...)`, and they rely on Responses-API specifics (`output_text`, `previous_response_id`, `json_schema strict`). Only metering is centralised. | `grep responses.create` |
| New capability without touching unrelated modules? | **No.** A new process tool requires edits to `conversation.ts` (tool policy + context), an adapter, `tracking/capabilities.ts`, `agent-report/capabilities.ts`, and often `actionCatalog`/`operationCatalog`. The coverage tests ensure nothing is forgotten, which is valuable but is a checklist, not an extension point. | `tracking/coverage.test.ts` |
| Hard-coded behaviour that should be configuration? | Little found in the agent path. Numeric policies are constants: 38 s deadline, 15 min prompt TTL, 4-action budget, 15 s / 18 s model timeouts. The AGENTS.md phrase-list rule is **respected** on the paths searched: every `.includes` on message text in conversations/orchestration/business-assistant is an evidence check. Error handling, however, matches database error *strings* (`handle-inbound.ts:82` `"duplicate key"`, `business-assistant/persistence.ts:23-25` regexes on `migo_*`, `workflows/visual/mutations.ts:95-98`) instead of SQLSTATE/structured codes. | grep results §5 |
| Duplicate execution paths? | **For the customer agent, no** (single coordinator). **Across agents, yes:** the customer agent, the Business Assistant (`planRequest`), the panel chat (`agents/panel-chat/execute.ts`), reply suggestion (`conversations/reply-suggestion.ts`), and the onboarding assistant (`onboarding/assistant-chat.ts`) each assemble context and call the model differently. | file list §4 |

### 5.3 Other Agent Core mechanisms

- **Human handoff / escalation [V]:** handled via `AgentTurnResult.escalation` with evidence verified in the customer message, `notifyStaffOfUnhappyCustomer`, and the `handoff` step kind in contracts.
- **Missing knowledge / resumption [V]:** a turn can be `suspended`; resumption is server-only (`knowledgeResume`, read from the database by the queue's resume job, `process-agent-turn.ts:62`). Memory notes this is **not yet tested end to end in a live channel**; no live-channel test of it was found here either.
- **Customer facts / memory [V]:** `profileMemory` is read only for a verified conversation identity (`ownIdentity` check in `conversation.ts`).
- **Idempotency and concurrency [V]:**
  - SQL leases (`claim_*` + `skip locked`), unique external ids, revision-checked checkpoints, effect reconciliation.
  - This is the strongest part of the system.
  - **[R]** The correctness of the leases is in SQL and was not reviewed line by line.
- **Tenant isolation in the core [V]:** the coordinator rejects state/definitions from another business (`event_scope_mismatch`, `definition_scope_mismatch`). Every read is filtered by `business_id` in application code over the service-role client.
- **Test isolation [V]:**
  - `runtime/isolated-client.ts` proxies the service client: writes and unknown RPCs throw in isolated mode; 4 read RPCs and 1 metering RPC are allow-listed.
  - This is enforced at the client level, so it protects all 253 importers. It is a strong design.
  - **[R]** Raw `fetch` to external APIs is not covered by the proxy; it relies on `refuseIsolatedEffect` being called at each external boundary (seen in `handle-inbound.ts:62`).
- **Error handling [V]:** typed errors (`TransitionError`, `CapabilityEnforcementError`, `InterpretationUnavailable`, `PersistenceError`, `InboundPersistenceError`). Model calls use `maxRetries: 0` with bounded timeouts, and fallbacks are explicit (`debug.source: "ai" | "fallback"`).

### 5.4 Agent Core verdict

The **kernel** (contracts → transition → run-turn → adapters) is genuinely modular, deterministic and testable. The **shell** around it is a single 435-line composition function with 38 optional inputs, wired to every domain and to OpenAI directly. Extensibility is achieved through discipline and coverage tests, not through structure.

---

## 6. Architectural hotspots

### 6.1 Top 15 files by incoming dependencies (production importers) [V]

| # | File | Fan-in | Legitimate? |
|---:|---|---:|---|
| 1 | `src/lib/supabase/service.ts` | 252 | Yes as a factory; the problem is the count of *callers* using an RLS-bypassing client (see §9) |
| 2 | `src/lib/tenant/access.ts` | 158 | Yes |
| 3 | `src/components/dashboard/icon.tsx` | 67 | Yes |
| 4 | `src/components/dashboard/ui.tsx` | 52 | Yes |
| 5 | `src/lib/workflows/visual/types.ts` | 50 | Yes (contract) |
| 6 | `src/lib/crypto/tokens.ts` | 45 | Yes |
| 7 | `src/lib/orchestration/contracts.ts` | 43 | Yes (contract), but sits in a type-only cycle |
| 8 | `src/lib/tracking/system-events.ts` | 39 | Yes |
| 9 | `src/lib/calendar/model.ts` | 38 | Mostly; imported by `dashboard` and `runtime` |
| 10 | `src/lib/ai/prompts/files.ts` | 37 | Yes |
| 11 | `src/lib/ai/openai.ts` | 36 | Symptom of no LLM port |
| 12 | `src/lib/runtime/execution-context.ts` | 35 | Yes |
| 13 | `src/lib/ai/usage.ts` | 34 | Yes, but imports `agents/model` and `supabase` |
| 14 | `src/components/dashboard/language.tsx` | 31 | Yes |
| 15 | `src/lib/dashboard/modules/types.ts` | 30 | Yes, but it is the #1 transitive-impact file |

### 6.2 Top 15 files by outgoing dependencies [V]

| # | File | Fan-out | Comment |
|---:|---|---:|---|
| 1 | `src/lib/orchestration/conversation.ts` | 50 | Composition root of the agent; debt (see §5) |
| 2 | `src/lib/business-assistant/service.ts` | 47 | Assistant god-service |
| 3 | `src/lib/actions/operations/service.ts` | 43 | Operation dispatcher; `prepareOperation` complexity 153 |
| 4 | `src/components/business-assistant/panel.tsx` | 38 | UI god-component (839 lines) |
| 5 | `src/lib/conversations/handle-inbound.ts` | 30 | Inbound pipeline |
| 6 | `src/app/api/business-assistant/route.ts` | 26 | Route contains logic (`handlePOST` complexity 80) |
| 7 | `src/lib/conversations/workflow-queue.ts` | 22 | Queue worker |
| 8 | `src/app/api/business-discovery/route.ts` | 20 | Route contains logic |
| 9 | `src/components/workflows/visual-editor.tsx` | 20 | Editor root |
| 10 | `src/lib/discovery/queue.ts` | 19 | Job runner |
| 11 | `src/lib/conversations/reply-suggestion.ts` | 19 | Second context assembler |
| 12 | `src/app/b/[slug]/agents/learn/page.tsx` | 18 | Page |
| 13 | `src/app/b/[slug]/layout.tsx` | 18 | Shell |
| 14 | `src/components/products/detail.tsx` | 18 | Page component |
| 15 | `src/lib/agents/test-chat/execute-turn.ts` | 17 | Test-chat entry |

High fan-out in composition roots (#1, #5, #7, #13) is **expected**. It becomes debt when the root also contains branching logic, which applies to #1, #2, #3 and #6.

### 6.3 Top 15 modules by cross-domain coupling

See §4.1.

### 6.4 Largest TS/TSX source files [V]

CSS files are excluded (`globals.css` alone is 5,767 lines).

| File | Lines |
|---|---:|
| `src/lib/business-assistant/service.ts` | 917 |
| `src/components/dashboard/conversation-panel-controls.tsx` | 911 |
| `src/components/business-assistant/panel.tsx` | 839 |
| `src/lib/products/page-extract.ts` | 766 |
| `src/lib/orchestration/transition.ts` | 723 |
| `src/lib/dashboard/language/messages.ts` | 667 (data) |
| `src/components/calendar/workspace.tsx` | 630 |
| `src/components/landing/landing-hero.tsx` | 615 |
| `src/components/agents/test-chat.tsx` | 572 |
| `src/lib/conversations/handle-inbound.ts` | 544 |
| `src/lib/integrations/zana.ts` | 541 |
| `src/components/products/catalog.tsx` | 529 |
| `src/lib/onboarding/model.ts` | 522 |
| `src/app/admin/businesses/page.tsx` | 501 |
| `src/lib/orchestration/conversation.ts` | 498 |

File sizes are modest. Line *density* is the real readability issue: 247 lines over 200 characters in `orchestration/` + `conversations/` alone.

### 6.5 Highest-complexity functions [V]

Approximate cyclomatic complexity from the TypeScript AST: 1 + branches, `&&`/`||`/`??`, loops, `catch`. Of 9,696 functions, 430 score ≥ 15 and 128 score ≥ 30. Full list: `function-complexity.json`.

| Function | Location | CC | Lines |
|---|---|---:|---:|
| `processConversation` | `src/lib/orchestration/conversation.ts:56` | 265 | 435 |
| `prepareConfiguration` | `src/lib/agent-configuration/service.ts:95` | 183 | 205 |
| `prepareOperation` | `src/lib/actions/operations/service.ts:94` | 153 | 178 |
| `handleInboundMessage` | `src/lib/conversations/handle-inbound.ts:58` | 153 | 464 |
| `VisualWorkflowEditor` | `src/components/workflows/visual-editor.tsx:39` | 133 | 297 |
| `planRequest` | `src/lib/business-assistant/service.ts:216` | 124 | 408 |
| (anonymous parser) | `src/lib/products/import-model.ts:138` | 119 | 138 |
| `AgentTestChat` | `src/components/agents/test-chat.tsx:29` | 111 | 543 |
| `BusinessAssistant` | `src/components/business-assistant/panel.tsx:105` | 102 | 734 |
| `normalizeVisualDraft` | `src/lib/workflows/visual/model.ts:10` | 101 | 49 |
| `transitionCustomer` | `src/lib/orchestration/transition.ts:456` | 98 | 165 |
| `validateDefinition` | `src/lib/orchestration/definition.ts:59` | 90 | 45 |
| `handlePOST` | `src/app/api/business-assistant/route.ts:58` | 80 | 196 |
| `loadConversationContext` | `src/lib/conversations/context.ts:205` | 80 | 266 |
| `runTestTurn` | `src/lib/agents/test-chat/execute-turn.ts:36` | 79 | 166 |

Validators (`normalizeVisualDraft`, `validateDefinition`, the import parser) legitimately score high: each branch is one rule, so they need no refactor. `transitionCustomer` is the state machine and its complexity is inherent. **`processConversation`, `handleInboundMessage`, `planRequest`, `prepareOperation` and `prepareConfiguration` are the real debt**: they mix orchestration, I/O and policy.

### 6.6 Largest transitive change impact [V]

Each figure is the number of production files that can reach the file, out of 1,036.

| File | Reached by |
|---|---:|
| `src/lib/dashboard/modules/types.ts` | 665 |
| `src/lib/products/pricing.ts` | 657 |
| `src/lib/ai/prompts/files.ts` | 653 |
| `src/lib/actions/catalog.ts` | 652 |
| `src/lib/ai/model-schema.ts` | 652 |
| `src/lib/catalogs/model.ts` | 651 |
| `src/lib/agents/model.ts` | 650 |
| `src/lib/capabilities/registry.ts` | 650 |
| `src/lib/conversations/process-communication.ts` | 649 |
| `src/lib/workflows/compatibility-prompts.ts` | 649 |
| `src/lib/conversations/understanding/contract.ts` | 649 |
| `src/lib/conversations/understanding/selection-contract.ts` | 649 |
| `src/lib/ai/usage.ts` | 648 |
| `src/lib/ai/model-choice.ts` | 648 |
| `src/lib/supabase/service.ts` | 648 |

The flatness of this table, with ~650 for 15 unrelated files, is the signature of the 42-module SCC. A change to product pricing is statically reachable from 63% of the codebase. This matters for build caching, test selection and review, not for runtime behaviour.

### 6.7 Weakest isolation

Lib modules with ≥ 5 files, ranked by low cohesion and high exposure: `orders` (0.23 / 1.00), `campaigns` (0.08 / 0.83), `setup`, `business-intelligence`, `auth`, `knowledge` (0.30 / 0.91), `catalogs`, `agents` (0.26 / 0.84), `ai`, `calendar`, `capabilities`, `actions`.

### 6.8 Hotspot judgments

| Hotspot | Why it exists | Legitimate? | What breaks on change | Debt? | Refactor? |
|---|---|---|---|---|---|
| `orchestration/conversation.ts` | Composition root that also builds tool policies and context per domain | Partly | Every customer turn, live and test | **Yes** | **Yes**: extract per-domain "process plug-ins" (context + tool policy + adapter) behind one interface |
| `supabase/service.ts` | Single service-role factory + isolation guard | Yes | Everything | No (the factory); the `runtime` import placement is | Move the guard behind an injected hook, or move the factory into `runtime`, to break the cycle |
| `handle-inbound.ts` | Channel pipeline | Yes | Every inbound message | Medium | Split into steps (dedupe, resolve, customer, media, dispatch) only when it next changes |
| `business-assistant/service.ts` | Assistant planner | Partly | Every owner request | **Yes** | Yes, after tests are stable |
| `transition.ts` | State machine | Yes | Process correctness | No | **No** |
| `tenant/access.ts` | Authorization | Yes | All pages | Low | Remove the logo/usage side concerns only |

---

## 7. Code quality and maintainability

| Aspect | Finding |
|---|---|
| Separation of concerns | **Good:** `lib` ↔ UI direction; server-owned contracts. **Weak:** 14 server components and 28 pages/layouts query the service client directly; API routes hold logic (`business-assistant/route.ts` `handlePOST` CC 80). [V] |
| Dependency direction | Clean between layers; upward edges from infrastructure into domain (§3.3). [V] |
| Interface segregation | `AgentTurnParams` has 38 optional fields; `AgentTurnResult` carries ~25 fields including `debug`. Test-only inputs (`configurationPreview`, `trainingPreview`, `visualPreview`, `prospectPreview`, `onTrace`) share one type with production inputs, guarded by doc comments ("never accepted from client payloads"), not by types. [V] |
| Type safety | `strict` mode; `tsc --noEmit` passes with 0 errors; 3 `any`, 48 `as unknown as`, 0 `@ts-ignore`, 13 `eslint-disable`. [V] |
| Runtime validation | Zod is used for model contracts (21 files; legacy hand-written copies removed per memory). HTTP bodies are mostly validated by hand (UUID regexes, `typeof` chains); 118 `JSON.parse` call sites in production. [V] |
| Error handling | Typed domain errors in the core. Inconsistent at the edges: database errors are classified by message substring (`"duplicate key"`, `/migo_.../`, `"stale_workflow"`) rather than code. [V] |
| Duplication | Four action/capability registries (§4.2). Several independent context assemblers for model calls. [V] |
| Naming | Mixed Albanian user-facing text and English identifiers, consistently applied. Some module names do not describe their content (`agents` hosts model routing, `dashboard` hosts entitlements). [V] |
| Configuration | `src/lib/env.ts` exists but is unused; 164 direct `process.env` reads; no startup validation of required environment variables. [V] |
| Dead code | 15 unimported files and 11 files imported only by tests (§3.4). [V] |
| Overengineering | Little. The isolation proxy and checkpoint protocol are justified by real requirements. [O] |
| God objects | `processConversation`, `planRequest`, `prepareOperation`, `prepareConfiguration`, `BusinessAssistant` panel, `AgentTestChat`. [V] |
| Framework coupling | Business logic is mostly framework-free. `tenant/access.ts` uses React `cache`; webhooks use `after()`. Acceptable. [V] |
| Database coupling | High and deliberate: Supabase query builder in 253 files plus SQL RPCs for invariants. Replacing Supabase is unrealistic, and also unnecessary. [O] |
| Readability | Very long single lines (a 300+ character line in `conversation.ts`; 247 lines over 200 characters in two folders) are the main day-to-day maintainability cost. Comments are unusually good: they explain *why* and state invariants. [V] |

---

## 8. Testing and reliability

### 8.1 What was executed [V]

| Check | Command | Result |
|---|---|---|
| Unit tests | `vitest run` with `OPENAI_API_KEY` and `SUPABASE_SERVICE_ROLE_KEY` unset | **465 files passed, 7 skipped; 3,213 tests passed, 55 skipped; 22 unhandled errors → exit 1.** Sources: `business-assistant/workflow-planner.test.ts` (16), `catalog-removal.test.ts` (3), `product-import.test.ts` (2+); cause: incomplete Supabase mocks (`createServiceSupabase(...).from is not a function`). Duration 8.4 s. |
| Type check | `tsc --noEmit` | 0 errors |
| Lint | `eslint src` | 0 errors, 12 warnings |
| Dependency rules | `depcruise src --ignore-known` | 0 violations |
| Production DB metadata | one read-only `pg_catalog` / `pg_policies` query (no business rows) | see §9 |

**Not executed:** `next build`; Playwright and `e2e:*` suites (they need the local Supabase stack, `e2e/local.mjs up`); the 7 `*.live.test.ts` suites (they call the real model); coverage (no coverage provider is installed, and adding one needs approval).

### 8.2 Assessment

| Kind | Present | Notes |
|---|---|---|
| Unit | Yes, 472 files | Concentrated where risk is: conversations 51, orchestration 41, business-assistant 39, api routes 33, workflows 24 |
| Integration / e2e | Yes | `e2e/`: Playwright specs, transport, realtime isolation, tenant-customer integrity, recovery gates, process checkpoints; run against a local Supabase |
| Architecture tests | Yes | dependency-cruiser rules; capability and operation coverage tests |
| AI behaviour evals | Yes, opt-in | `*.live.test.ts`, `e2e/semantic-model.test.ts`, `customer-journey-model.test.ts`, `episode-suite.test.ts`; frozen labelled semantic fixtures for unit tests |
| Contract tests | Yes | Zod model contracts with snapshots (memory note) |
| Concurrency | Partial | Checkpoint/lease behaviour in e2e `process-checkpoints.mjs`, `message-transport`; SQL lease correctness not unit-tested in isolation |
| Security / tenant isolation | Yes | `e2e/isolation.test.mjs`, `realtime-isolation.test.mjs`, `tenant-customer-integrity.spec.mjs`, `r4-boundary.spec.mjs` |

**Assertion quality [V, sampled]:** sampled tests assert behaviour and error codes, not implementation (e.g. tracking coverage, run-turn notices). The semantic fixture system fails a test if any observation is unlabelled, which is a strong guard against silent heuristics.

**Main reliability gaps [V]:**

1. The full suite is **not part of the deploy gate**: `yarn build` runs only `test:capabilities` (2 files).
2. The suite currently **fails** (exit 1).
3. There is **no CI configuration** in the repository (no `.github/`). Gating is a manual `yarn build` before push (memory note).
4. **Coverage is unknown.**

---

## 9. Security and operational reliability

| Area | Finding | Label |
|---|---|---|
| Multi-tenant isolation | Enforced in **application code** over the service-role client: 253 files use `createServiceSupabase`, while only 14 use the RLS-bound `createServerSupabase`. Each query must remember `.eq("business_id", …)`. One missing filter is a cross-tenant leak, and RLS will not catch it. Mitigations exist: `requireBusinessAccess`, per-route access helpers, scope checks in the coordinator, e2e tenant-integrity tests. | [V] structure; [R] leak |
| RLS posture | Production: RLS is enabled on **every** public table, and no policy applies to `anon` or `public`, so the public key reads and writes no table. **Correction (2026-12-03, after the audit):** the first version of this row said the migrations never enable RLS on the 6 `marketing_*` tables. That was wrong: `20261116120000_marketing_campaigns.sql` does it in a `do $$` loop that the static check missed. | [V] |
| **Function privileges (found during P0-2)** | Production had drifted from the migrations: `anon`, `authenticated` and `PUBLIC` had `EXECUTE` on all 269 of the app's own functions, 201 of them `SECURITY DEFINER`, and only 6 of those check `auth.role()`. Many take `p_user`/`p_business` as caller-supplied arguments, so the public anon key or any signed-up user could call them through PostgREST `/rpc`. A database built from the migrations opens only 4 harmless functions to `anon`. **Fixed** by `20261203120000_function_execute_server_only.sql`, applied after a `ROLLBACK` dry run: now 0 functions are open to `anon` and only the 4 RLS helpers to `authenticated`. The attack path was not exercised against production. | [V] |
| Authorization consistency | 84 routes use at least 8 different access mechanisms. They are individually sound in the samples read, but no central policy or route-level test asserts that every route is guarded. | [V] / [R] |
| Webhooks | Meta: HMAC SHA-256 verified. POK: the body is untrusted; the payment is re-read from the POK merchant API (`webhooks/pok/route.ts`). Partner callback: constant-time bearer comparison (`integrations/[businessId]/order-status/route.ts:26`). Good. | [V] |
| Service-role key | Server-only; no `"use client"` file imports `supabase/service`. The browser client is used only by login, password reset and realtime. | [V] |
| Prompt injection | Strong structural defence: the model cannot supply identities, policies or receipts; facts need verbatim evidence; effects need server approval digests; prospect captions are kept out of the interpreting call (comment and code in `conversation.ts` `interpretContext`). **[R]** The reply model still sees untrusted knowledge, website and Instagram text and could be steered in *wording*, though not in effects. | [V]/[R] |
| AI-generated actions | Gated by tool policies, module entitlements, `can_execute_business_action` and approvals; Assistant operations require confirmation (`operationCatalog` header). | [V] |
| Personal data to AI provider | Customer messages, names and contact memory go to OpenAI with `store: false`. No redaction layer. The policy decision belongs to the owner. | [V] |
| Personal data in logs | `handle-inbound.ts:94` logs the first 80 characters of every inbound message and the participant id; there are 118 `console.*` calls in production. | [V] |
| Secrets | Tokens are encrypted at rest (`crypto/tokens.ts`, `decryptSecret`); `.env.local` is git-ignored; there is no environment validation at startup. | [V] |
| Retries / duplicates / races | SQL leases, unique external ids, revision checkpoints, no automatic retry of uncertain effects, `maxRetries: 0` on model calls with deadlines. Strong. | [V] |
| Failure recovery | Effect reconciliation in `run-turn.ts`; persisted progress on model failure (AGENTS.md rule, observed in `InterpretationUnavailable` handling). | [V] |
| Observability | Capability and system events with a coverage test that fails the build when a capability, job or queue lacks tracking; Platform Admin health view; per-business AI usage metering (`ai/usage.ts`, `record_ai_usage`). No distributed tracing, no external error tracker, unstructured `console` logs. | [V] |
| AI cost tracking | Per business and per day via metered fetch; cached-token share measured (memory note). | [V] |

The absence of a demonstrated vulnerability here does **not** mean the system is secure. Route-by-route authorization and the SQL functions were sampled, not exhaustively reviewed.

---

## 10. Architecture diagrams

See `docs/audits/architecture/diagrams.md` for Mermaid versions of all seven diagrams, each labelled **static**, **inferred runtime** or **proposed**. The rendered Graphviz files are:

- `layers.svg`: layer imports
- `module-dependencies.svg`: lib modules, red = bidirectional
- `agent-core-dependencies.svg`
- `cross-domain-bidirectional.svg`
- `hotspots.svg`

---

## 11. Independent scoring

| Category | Weight | Score | Confidence | Weighted |
|---|---:|---:|---|---:|
| Architectural design | 12% | 6.0 | high | 0.72 |
| Modularity | 10% | 4.5 | high | 0.45 |
| Separation of concerns | 8% | 6.0 | medium | 0.48 |
| Dependency management | 8% | 7.0 | high | 0.56 |
| Module isolation | 10% | 4.0 | high | 0.40 |
| Code maintainability | 10% | 5.5 | medium | 0.55 |
| Type safety & runtime validation | 7% | 7.0 | medium | 0.49 |
| Testing & reliability | 10% | 6.0 | medium | 0.60 |
| AI Agent Core architecture | 10% | 6.5 | medium | 0.65 |
| Security architecture | 5% | 6.0 | low | 0.30 |
| Scalability & extensibility | 5% | 5.0 | medium | 0.25 |
| Observability & operational maturity | 5% | 6.0 | medium | 0.30 |
| **Overall** | 100% assessed | | | **5.75 / 10** |

**Architectural design (6.0).**
- **Positive:** clear layering; a deterministic process kernel; the database as the guardian of invariants; one coordinator for test and live turns.
- **Negative:** modules are not modules; the composition root holds the domain logic; there are four registries.
- **For ≥ 9:** enforced module boundaries, a plug-in model for process domains, and one capability registry.

**Modularity (4.5).**
- **Evidence:** 42/58 lib modules in one SCC; 58 bidirectional runtime pairs; median exposure 0.84; no public module entry points.
- **Positive:** 16 leaf modules are clean; `workflows` and `orchestration` have reasonable internal cohesion.
- **For ≥ 9:** no module SCCs among domains, `index.ts`-style public surfaces, and dependency-cruiser rules that forbid deep imports.

**Separation of concerns (6.0).**
- **Positive:** `lib` never imports UI; LLM output is separated from decisions.
- **Negative:** pages, server components and route handlers query the database and hold logic; `tenant/access.ts` does metering and logos.
- **For ≥ 9:** routes and pages call application services only.

**Dependency management (7.0).**
- **Positive:** 14 lean runtime dependencies; dependency-cruiser in the build; 0 runtime file cycles; 0 unresolved imports; an empty baseline.
- **Negative:** no module-level rules; caret ranges on the critical `next`, `openai` and `supabase-js` (mitigated by the lockfile).
- **For ≥ 9:** module boundary rules with a baseline, and Renovate-style update hygiene.

**Module isolation (4.0).**
- **Evidence:** transitive impact of ~650 files for 15 unrelated core files; infrastructure back-edges.
- **For ≥ 9:** infrastructure without upward imports; impact radius per domain under 25%.

**Code maintainability (5.5).**
- **Positive:** excellent intent-level comments; small files; strict typing.
- **Negative:** 128 functions with complexity ≥ 30; extremely dense lines; god functions in the two agent pipelines; 26 dead or test-only files; an unused `env.ts`.
- **For ≥ 9:** core functions under complexity ~30, formatter-enforced line length, and dead-code removal.

**Type safety & runtime validation (7.0).**
- **Positive:** `strict`; 0 `tsc` errors; almost no `any`; Zod for every model contract.
- **Negative:** 48 `as unknown as`; HTTP inputs validated by hand; 118 `JSON.parse` sites; process-only fields share public types.
- **For ≥ 9:** schema-validated request bodies on all routes, and split production/test parameter types.

**Testing & reliability (6.0).**
- **Positive:** 3,268 tests, e2e isolation and transport suites, real-model eval suites, a semantic-fixture discipline.
- **Negative:** the suite exits 1; it is not a deploy gate; no CI; coverage unknown; e2e not run in this audit.
- **For ≥ 9:** a green suite gating every deploy, measured coverage of critical paths, and e2e in CI.

**AI Agent Core architecture (6.5).**
- **Positive:** validated observations, evidence checks, leases, checkpoints, reconciliation, isolation proxy, server-owned identities. In isolation these deserve 8+.
- **Negative:** a 435-line / CC 265 coordinator; 38-field parameter bag; provider calls scattered across 35 files; several distinct agent pipelines; extension by checklist.
- **For ≥ 9:** domain plug-ins, an LLM port, and a shared context-assembly service.

**Security architecture (6.0, low confidence).**
- **Positive:** webhook verification, encrypted tokens, server-only service key, RLS on in production, prompt-injection-resistant effect model.
- **Negative:** tenancy depends on 253 files filtering correctly; production privileges had drifted from the migrations (201 definer functions callable by anon, fixed 2026-12-03, nothing yet detects a new drift); authorization logic is distributed; message text in logs.
- **For ≥ 9:** RLS-backed tenant reads (or a tenant-scoped data-access layer), migrations that reproduce production security, a route-auth inventory test, and log redaction.

**Scalability & extensibility (5.0).**
- **Positive:** SQL queues with `skip locked` scale horizontally; the stateless Next.js server.
- **Negative:** adding a domain touches the coordinator and four registries; the 38-second synchronous turn budget sits inside an HTTP or `after()` context.
- **For ≥ 9:** a plug-in domain model and an explicit worker process for turns.

**Observability (6.0).**
- **Positive:** capability and system events enforced by test; a health dashboard; AI cost metering.
- **Negative:** no tracing or correlation id across webhook → queue → turn → delivery; unstructured `console` logs; no alerting found in the repository.
- **For ≥ 9:** structured logs with correlation ids, an error tracker, and alerting on queue lag and failure rates.

### Structural architecture score (dependency analysis only): **5.2 / 10**

| Aspect | Score | Evidence |
|---|---:|---|
| File-level runtime acyclicity | 10 | 0 runtime SCCs, 0 unresolved |
| Layer direction | 8 | lib → UI 0; components → app 3 |
| Module-level acyclicity | 1 | 42/58 lib modules in one SCC |
| Infrastructure purity | 4 | 8 upward edge groups (§3.3) |
| Blast radius / depth | 3 | depth 34; ~650-file impact plateau |

The structural score (5.2) is close to the broader score (5.75). The broader score is higher because the runtime safety design (checkpoints, leases, validation) is better than the static structure suggests.

---

## 12. Prioritized improvement roadmap

Effort in engineer-days (d). "Now" = before the next large feature.

### P0 — Critical risk

| # | Problem | Evidence | Proposal | Benefit | Complexity / regression risk | Effort | When |
|---|---|---|---|---|---|---|---|
| P0-1 | Test suite is red and not a gate | Vitest exit 1 (22 unhandled rejections from 3 files); `build` script runs 2 test files; no CI | Fix the 3 Supabase mocks; add `yarn test` (+ `tsc --noEmit`) to `build` or to a CI workflow | Regressions are caught before deploy | Low / low | 1–2 d | **Now** |
| P0-2 | **Done 2026-12-03.** *Originally: RLS in migrations for `marketing_*` (wrong: those tables were protected).* Real problem found: 201 `SECURITY DEFINER` functions executable by `anon`/`authenticated` in production | `has_function_privilege` on production; function bodies trust `p_user` | `20261203120000_function_execute_server_only.sql`: `EXECUTE` to `service_role` only, 4 policy helpers to `authenticated`, default privileges, self-check | Closes direct `/rpc` access with the public key or a self-registered account | Low / low (all app RPCs use the service client) | 0.5 d | Done |
| P0-3 | Nothing detects privilege drift in production | The drift above went unnoticed | Scheduled check that records to Shëndeti any function open to `anon`/`authenticated` outside the allow-list, and any table without RLS | A future restore or manual grant is caught within a day | Low / low | 1 d | **Done 2026-12-03** (daily `cron/capability-health` reads `privilege_drift()`, recorded as `system.database_privileges`) |

### P1 — High-impact improvements

| # | Problem | Evidence | Proposal | Benefit | Complexity / risk | Effort | When |
|---|---|---|---|---|---|---|---|
| P1-1 | No module-boundary enforcement; 42-module cycle | §3.2–3.3 | Add dependency-cruiser rules with a baseline: (a) `supabase`, `ai`, `tenant`, `tracking`, `runtime`, `crypto`, `http` must not import domain modules; (b) no new bidirectional module pairs. Then remove the 8 back-edge groups: move `guardIsolatedClient` wiring and model-role constants down; let tracking take catalogs via registration | Stops coupling from growing; infrastructure becomes reusable | Medium / low | 3–5 d | **Partly done 2026-12-03**: rules gate the build; `ai`, `runtime`, `tenant` back-edges removed; lib runtime SCC 42 → 31. Open: `tracking` → Assistant catalogs (with P1-5) |
| P1-2 | Coordinator is a god function | `conversation.ts:56` CC 265, 50 imports, inline tool policies per domain | Introduce a `ProcessDomain` interface (`context()`, `toolPolicies()`, `adapters()`) and move orders, bookings, booking-manage and provision into implementations; the coordinator iterates over registered domains. Keep `transition`/`run-turn` untouched | New process capabilities without editing the core; smaller review surface | Medium-high / medium (covered by orchestration tests + e2e process suites) | 5–8 d | **Done 2026-12-03**: `TurnDomain` + six domains in `domain-list.ts`, `knowledge-gap.ts`, `turn-result.ts`; `processConversation` 266 lines, CC 133 (same measure) |
| P1-3 | LLM provider scattered | 35 files call `responses.create`, 38 `new OpenAI` | One `llm` port in `lib/ai` (`structured(schema, input, {timeout, role})`, `text(...)`) that wraps Zod → JSON schema → parse → metering → timeout. Migrate call sites when touched | Provider swap or fallback becomes possible; consistent timeouts, metering and validation | Medium / low-medium | 4–6 d (incremental) | **Partly done 2026-12-03**: `lib/ai/model.ts` (`structured`, `text`); rule `model-through-port` gates new direct SDK imports; 9 call sites moved, 27 files remain in the baseline (incl. `interpret.ts`, `respond.ts`) |
| P1-4 | Tenant isolation depends on every query | 253 service-client files | Short term: a lint or dependency-cruiser rule allowing `createServiceSupabase` only in `lib/**` data modules (not pages/components), plus a route-auth inventory test asserting each `route.ts` calls an approved access helper. Longer term: a tenant-scoped repository (`forBusiness(id)` returning pre-filtered builders) for new code | Fewer places where one forgotten `.eq` leaks data | Medium / low | 3–4 d | **Partly done 2026-12-03**: `src/app/route-access.test.ts` classifies all 90 routes and checks each handler reaches its access check; rule `service-client-in-lib` keeps the service client in `src/lib`. All 15 components moved; 54 page and route files remain in the baseline. Not done: `forBusiness(id)` repository |
| P1-5 | Registry duplication | `actionCatalog` + `operationCatalog` + `capabilities/registry` + inline tool policies; `product.create` in two catalogs | Make one capability registry the source; derive the others | One place to add a capability; fewer contradictions | Medium / medium | 3–5 d | **Partly done 2026-12-03**: `src/lib/registry/business-capabilities.ts` declares each business capability once (title, module, permission, Assistant operation) and imports nothing; `actionCatalog`, `operationCatalog`, the Assistant's actions and their tracking are derived from it, checked against a snapshot of the catalogs before the move. `base-not-to-domain` has no known violations left. Not done: the customer agent's `capabilityRegistry` and the inline tool policies in orchestration |

### P2 — Maintainability

| # | Item | Evidence | Proposal | Effort | When |
|---|---|---|---|---|---|
| P2-1 | Turn API parameter bag | `AgentTurnParams` 38 optional fields | Split into `LiveTurnInput` and `IsolatedTurnInput` (preview/trace fields), discriminated by `mode` | 2 d | **Done 2026-12-03**: `LiveTurnParams` (`production`: transport, customer identity, knowledge resume) and `IsolatedTurnParams` (`test`: previews); each refuses the other's fields, proven by a type test. 15 fields nobody read were removed, among them `canAct`, whose pause recheck lives in the effect functions (`ownership_lost`, checked in production) |
| P2-2 | Inbound pipeline and Assistant planner complexity | `handleInboundMessage` CC 153, `planRequest` CC 124, `prepareOperation` CC 153, `prepareConfiguration` CC 183 | Extract named steps when next modified; no standalone rewrite | 1–2 d each | When touched. **Done 2026-12-03**: `handleInboundMessage` split into named steps (receiver, conversation, stored messages, state, context, voice, after the turn); complexity 161 → 35, no step above 22, behaviour unchanged, 18 characterization tests written before the split. `prepareConfiguration` split into one step per kind of part (13, from a table): complexity 188 → 10, no step above 24; a 76-scenario snapshot (every kind and every refusal) written before the split is unchanged. `prepareOperation` split into reading what each operation acts on (a table of readers), the preview, settings, the configuration review and the restore preview: complexity 156 → 12, no step above 15, an 83-scenario snapshot written before the split. `planRequest` split into reading the context (selections, guides, capabilities, records, products, workflow) and one step per kind of model answer (configuration, automation, import, workflow, search, change), with retries and repairs held in one object: complexity 161 → 9, no step above 25, a 32-scenario snapshot that records what the model is sent on every attempt. Its model call still bypasses the model port (P1-3) |
| P2-3 | Dead and test-only files | 15 + 11 files (§3.4), unused `env.ts` | Delete or move to `src/test`; either use `env.ts` with startup validation of required variables or delete it | 1 d | Now. **Done 2026-12-03**: 24 code files the app never ran were deleted (15 unimported incl. `env.ts`, 7 test-only, and 2 left unimported after them: the retired POK card form and the AI instruction writer), with their stylesheet and prompt; tests that drove real code through dead wrappers now call it directly. Rule `reachable-from-app` fails the build on a production file no page, route, layout or middleware reaches, including one only tests reach. Kept: the server-action coverage registry and three named test helpers. Left: the now-unused `@nebula-ltd/pok-payments-js` dependency |
| P2-4 | Database errors classified by message text | `handle-inbound.ts:82`, `persistence.ts:23-25`, `mutations.ts:95-98` | Use `error.code` (SQLSTATE `23505`) and structured RPC error codes | 1 d | **Done 2026-12-03**: `src/lib/supabase/errors.ts` reads `isUniqueViolation` (SQLSTATE `23505`) and `raisedCode` (the message only when it is exactly a code our SQL raised). 13 files now compare the exact code; the Assistant configuration's longest-substring match became a direct lookup. Each RPC's raised codes were checked in production, so behaviour is unchanged for every real error, while a longer code or a text that mentions one no longer matches. Each site has a test except product stock and the training import's ingest, which the helper's tests cover |
| P2-5 | Logic in routes and pages | `business-assistant/route.ts` `handlePOST` CC 80; 28 pages and 14 components use the service client | Route → application service; pages read through `lib` loaders | ongoing | When touched. **Partly done 2026-12-03** (Admin P2-8): the Assistant route keeps only the HTTP work and calls `src/lib/business-assistant/request.ts`, split into named steps; `handlePOST` CC 80 → 8 (120 → 9 with nested closures), no step above 13, 21 characterization tests written first. The five Settings pages (actions, billing, business, modules, preferences) read through `lib` loaders that keep their business and user filters, with 9 query tests; `service-client-in-lib` known violations 59 → 54. Remaining: 54 files, moved when touched |
| P2-6 | Line density | 247 lines over 200 characters in two folders | Adopt a formatter (Prettier `printWidth`) for new or changed files only, to avoid noisy diffs | 0.5 d | Optional now |
| P2-7 | Personal data in logs | The inbound start log included the first 80 characters | Log only the message ID, participant ID and text length | 0.5 h | **Done 2026-12-03** (Admin P2-5). Regression tests cover messages with and without text. |
| P2-8 | Coverage unknown | Coverage was unmeasured at audit time | Run `yarn test:coverage` with `@vitest/coverage-v8` for `orchestration`, `conversations`, `tenant` and `runtime` | 0.5 d | **Done 2026-12-03** (Admin P2-6). Tests covered 85.65% of lines and 74.51% of branches across the four modules. |
| P2-9 | Upload errors classified by display text | `business-assistant/upload/route.ts:18`, `agent-test/upload/route.ts:35` match `/^(Skedari\|Dokumenti\|…)/` on the message | Give owner-facing errors their own class (like `PersistenceError`) and show only those; everything else gets the generic text | 0.5 d | Found during P2-4. **Done 2026-12-03** (Admin P2-7): owner messages are thrown as `UploadError` (15 throws in the attachment and CSV checks, same texts); the routes show only `UploadError`, plus `AssistantError` for Provo Agjentin's link mode, and the generic text for anything else. Link refusals that the prefix hid now show; "Mungon TOKEN_ENCRYPTION_KEY." no longer reaches the browser. Audio upload codes still get the generic text |

### P3 — Optional

| # | Item | Proposal |
|---|---|---|
| P3-1 | Request tracing | Add a correlation id (webhook event id) through queue → turn → delivery → capability events. Use the existing tracking tables before considering OpenTelemetry |
| P3-2 | Merge `items` into `products` | Bidirectional 2/18 imports; only if `items` has no independent meaning |
| P3-3 | Split `agents` | Move model routing into `ai`, test-chat into `chat-lab`; only when either is touched |

### Do NOT refactor

- `orchestration/transition.ts`, `contracts.ts`, `run-turn.ts`, `execute.ts`: high complexity is inherent to a state machine, the design is sound, and they are well tested.
- The `runtime/isolated-client.ts` approach (fix only its location in the graph).
- The SQL `claim_*` queues, leases and RPC invariants.
- The semantic-fixture test discipline and the capability-coverage tests.
- Validators with high complexity (`normalizeVisualDraft`, `validateDefinition`, import parsers).
- The Supabase choice itself, and file sizes in general: no file is large enough to justify splitting on size alone.

### Tools and libraries

| Tool | Already equivalent in repo? | Recommendation |
|---|---|---|
| dependency-cruiser | Yes, installed and gated | **Extend the rules** (P1-1); no new tool needed |
| Langfuse | Partly: AI usage metering and capability events exist; no prompt or trace viewer | **Defer.** Useful later for prompt/version comparison and trace inspection, but it adds a data processor receiving customer messages (privacy review needed). Correlation ids in the existing tables come first |
| OpenTelemetry | No | **Defer** until there is more than one process or service; structured logs with correlation ids give most of the value now |
| Promptfoo | Partly: live model suites, `e2e/semantic-model.test.ts`, episode suites, frozen fixtures | **Not needed.** The existing Vitest-based evals already cover it; adding Promptfoo would duplicate them |
| Error tracker (e.g. Sentry) | No | **Worth considering** (needs approval): 118 `console` calls and no alerting were found |
| `@vitest/coverage-v8` | No | **Yes**, small and dev-only (needs approval) |
| knip / ts-prune (dead code) | dependency-cruiser orphans cover most of it | Optional |

---

## 13. Audit limitations

- This is a static analysis of `src/` at one commit. SQL functions (193 migrations) were sampled, not reviewed. The runtime coupling through RPCs is not in the graph.
- E2E, Playwright, live-model suites and `next build` were **not** run. Coverage was **not** measured.
- Production interactions: read-only catalog queries (`pg_class`, `pg_policies`, `pg_proc` privileges and function definitions, `pg_default_acl`); no business rows were read. During P0-2, with the owner's approval, one migration was dry-run with `ROLLBACK` and then applied. No function was called with the anon key.
- Route authorization was checked by pattern search plus reading about 10 routes, not all 84.
- Complexity is an approximation (AST branch count), not a certified metric.
- Module boundaries were defined as the first folder under `src/lib`, `src/components` or `src/app`. A different grouping (for example `products + items + catalogs` as one domain) would reduce some bidirectional pairs but not the 42-module SCC, which is closed by infrastructure back-edges.
- No load testing or concurrency fault injection was done. Claims about leases and idempotency rest on code reading.

---

## Final questions

**How mature is Agjenti.app from an engineering perspective?**
It is a capable, carefully reasoned single-team product, at roughly the "early growth-stage startup" level. The runtime safety engineering (checkpoints, leases, evidence validation, isolation) is mature. The structural engineering (module boundaries, release gating, CI, observability) is behind it.

**Is its architecture suitable for long-term development?**
Yes, with corrections. The layering and the process kernel are a good foundation. Left as is, the module-level cluster and the central coordinator will make each new domain more expensive and riskier than the previous one.

**Is the Agent Core genuinely modular and extensible?**
The kernel is. The Agent Core as a whole is not: adding a process capability requires editing the coordinator, the tool-policy wiring and up to four registries. Coverage tests make this safe, not modular.

**Three most important architectural weaknesses:**
1. A module-level dependency cluster (42/58 lib modules), closed by infrastructure modules importing domain code.
2. A god-function coordinator (`processConversation`, CC 265) that holds domain-specific context and tool policy, with a 38-field parameter bag.
3. Tenant isolation that depends on per-query discipline across 253 service-role files, with authorization spread over many helpers and production privileges that had drifted from the migrations (201 definer functions open to anon until 2026-12-03).

**Three strongest architectural decisions:**
1. The LLM only *observes*: Zod-validated observations with verbatim evidence; a deterministic transition decides; the server owns identities, policies and approvals.
2. Durable, idempotent effect execution: SQL leases, revision checkpoints, replay, reconciliation, and no retry of uncertain effects.
3. One execution path for test and live, made safe by a client-level isolation proxy, plus enforced capability tracking.

**Is a major architectural redesign justified?**
No. The foundations are sound. What is needed are targeted structural changes (P1-1 to P1-5), done incrementally behind the existing tests.

**What would become problematic at 10× scale?**
- **Codebase size:** the ~650-file change radius makes reviews, builds and test selection slower, and makes cross-domain regressions likely.
- **Coordinator:** it becomes a merge-conflict and ownership bottleneck.
- **More developers:** per-query tenancy filtering becomes a statistical certainty of an eventual leak.
- **More traffic:** 38-second synchronous turns inside the web process, and `console`-only diagnostics without correlation ids, would make incidents slow to diagnose. Scattered OpenAI calls would make provider outages, rate limits or a model switch a 35-file change.

**What should be improved before introducing additional features?**
P0-1 (green, gating test suite, done), P0-2 (server-only database functions, done), P0-3 (privilege drift check, done), P1-1 (module-boundary rules, at least preventing new back-edges), and P1-4's route-auth inventory test. P1-2 should precede the next new *process* domain.

**How far is it from a production-grade, enterprise-quality AI platform?**
It is production-grade for its current scale and a small team. For enterprise quality it lacks:
- CI-gated releases with measured coverage;
- database-enforced tenant isolation or an equivalent audited layer;
- module boundaries that tooling enforces;
- a provider abstraction with fallback;
- structured telemetry with tracing and alerting;
- documented SLOs.

That is an estimated **3–5 engineer-months** of focused work, mostly incremental. None of it requires discarding the current design.
