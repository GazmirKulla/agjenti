# Agjenti.app — Independent Architecture & Dependency Audit

| | |
|---|---|
| Pass | **Second pass**, same brief and same scripts as the first. First pass: commit `78e7c89c`, earlier on 2026-12-03 |
| Commit | `6016d885` (branch `main`, 2026-12-03, 857 commits; 41 commits after the first pass) |
| Working tree | untracked only: `.claude/`, root `architecture.dot/.svg`, `dependencies.json`, `folders.svg`. No tracked changes before this pass |
| Audit artifacts | this file; `docs/audits/architecture/` (`dependencies.json`, `metrics.json`, `function-complexity.json`, `scores.json`, `diagrams.md`, 5 `.dot` + `.svg`), all regenerated |
| Application code changed by this pass | none |

**Evidence labels:** **[V]** verified in source, the graph or a command run in this pass · **[R]** potential risk, plausible but not demonstrated · **[O]** opinion or recommendation. "First pass" numbers are quoted from the earlier version of this report and were measured with the same scripts.

---

## 1. Executive summary

Agjenti.app is still a **layered Next.js monolith with a database-centric core and a hexagonal kernel for the customer agent**. In the 41 commits since the first pass, its main weaknesses changed in kind, not just in degree:

- **[V] The base modules no longer import domain code at runtime.** `supabase`, `ai`, `tenant`, `tracking` and `runtime` have left the module cycle. The runtime strongly connected component (SCC) of `src/lib` went from **42 to 30 of 58 modules**. Module pairs importing each other at runtime went from 58 to **52**. A new pair now fails the build (`scripts/module-pairs.mjs`).
  - What remains is two **type-only** back-edges.
  - Counting type imports, 43 modules are still in one component, and 15 core files are each still reachable from about 65% of production files. Static coupling between domains is unchanged: what was cut was mainly the infrastructure's dependence on them.
- **[V] The coordinator is smaller but not small.**
  - `processConversation` went from 435 lines and complexity 265 to **266 lines and complexity 133**.
  - Its file imports 38 files, down from 50.
  - Orders, bookings, booking changes, services, order status and provisioning are now **turn domains** listed in `orchestration/domain-list.ts`, behind one `TurnDomain` interface.
  - The turn parameters are split into `LiveTurnParams` and `IsolatedTurnParams`.
- **[V] The four other god functions are gone.** These functions now only call named steps:

  | Function | Complexity before | Complexity now |
  |---|---:|---:|
  | `handleInboundMessage` | 153 | 35 |
  | `prepareConfiguration` | 183 | 10 |
  | `prepareOperation` | 153 | 12 |
  | `planRequest` | 124 | 9 |
  | the Assistant route's `handlePOST` | 80 | 8 |

  Each split was preceded by a characterization test or snapshot.
- **[V] The test suite is green and gates the deploy.** `yarn build` runs all of it: 478 files, 3,584 tests passing, 55 skipped, exit 0.
  - Coverage is now measured. Across `src/lib` it is **77.3% of lines and 69.6% of branches**, and the four core modules reach 86.5% / 75.6%.
  - It is weak at the edges: 48% of API route lines, 23% of page lines and 12% of component lines.
  - There is still no CI outside the deploy build.
- **[V] Security posture improved and is now watched.** A daily check records drift in the database privileges: production has **0 app functions open to `anon`**, only the 4 RLS helpers open to signed-in users, and RLS on all 115 public tables, all verified in this pass. A route inventory test covers every `route.ts`. Components no longer use the service-role client.
  - Tenancy still rests on application filters in **247 service-role files**. 54 of them are in `src/app`.
- **[V] What did not move:**
  - 26 files still call the OpenAI SDK directly, including both of the customer agent's own model calls (`interpret.ts`, `respond.ts`).
  - The customer agent's `capabilityRegistry` is still separate from the business-capability registry.
  - There are no correlation ids and still 116 `console` calls.
  - Line density is unchanged: 251 lines over 200 characters in `orchestration` + `conversations`.

**Weighted score: 6.5 / 10, up from 5.75. Structural score from the dependency graph alone: 6.8 / 10, up from 5.2.** A redesign is still not justified. The remaining work is incremental: finish P1-3, P1-4 and P1-5, break the type cycle behind the ~65% reach, and add correlation ids.

---

## 2. Repository baseline

### 2.1 Stack [V]

| Area | Version / choice |
|---|---|
| Runtime / framework | Next.js `^15.5.9` (App Router, `output: "standalone"`), React 19.1.0 |
| Language | TypeScript 5, `strict: true`, path alias `@/*` |
| Database | Self-hosted Supabase (`@supabase/supabase-js ^2.117.2`, `@supabase/ssr`), 196 SQL migrations, invariants in SQL RPCs |
| AI | `openai ^7.26.0`, Responses API, `json_schema strict`, `store: false` (29 sites); one port `src/lib/ai/model.ts` (`structured`, `text`, `completeText`) and the metered client `ai/openai.ts` |
| Validation | `zod ^4` (23 production importers) |
| Integrations | Meta Graph (Instagram, WhatsApp), Google Calendar, POK (via its HTTP API), ZANA. `@nebula-ltd/pok-payments-js 2.1.2` is still declared but no file imports it |
| Tests | Vitest 4.1.11 with `@vitest/coverage-v8`, Playwright 1.64.1, `node --test` e2e isolation suites |
| Architecture tooling | dependency-cruiser 18.9.0 with 9 rules and a baseline of 82 known violations; `scripts/module-pairs.mjs` with 52 known pairs |
| Deployment | Dockerfile → `yarn build` (= the full test suite + `deps:check` + `next build`) on Coolify; `vercel.json` cron entries also present |

### 2.2 Size [V]

| Measure | Now | First pass |
|---|---:|---:|
| `src` files analysed | 1,533 | 1,513 |
| Production files | 1,043 (103.5k lines incl. CSS) | 1,036 |
| Test files | 490 (41.6k lines) | 477 |
| Next.js entry points | 199 | 198 |
| API route handlers (`route.ts`) | 84 (15 cron) | 84 |
| `src/lib` modules | 58 | 58 |
| Functions measured | 9,831 | 9,696 |

### 2.3 Entry points [V]

These are unchanged in kind:

- **Pages and layouts:** server components.
- **84 route handlers.**
- **Middleware:** session refresh.
- **Background work:** SQL `claim_*` queues, driven by cron routes and `after()`.

What changed is how the entry points are checked:

- `src/app/route-access.test.ts` classifies every route by its access check and fails when a handler does not reach it.
- No file under `src/components` uses the service-role client.
- 54 files under `src/app` still do, and the `service-client-in-lib` baseline lists them.

### 2.4 Architectural style — verdict [V]

| Candidate | Fits? | Evidence (second pass) |
|---|---|---|
| Layered | **Yes** | `lib` → UI: 0 edges (`lib-not-to-ui`); `components → app`: 3 |
| Modular monolith | **Partly, improving** | Base modules are gated (`base-not-to-domain`, 0 known violations). The domains still form one runtime SCC of 30 modules, and the median exposure of lib modules with ≥ 5 files is 0.91: callers still reach into module internals |
| Clean / Hexagonal | **In the agent kernel, and now around it** | Kernel: contracts, transition, run-turn, adapters. The coordinator now talks to domains through `TurnDomain`; model calls have a port, but it is used by only part of the code |
| Database-centric | **Yes** | Leases, idempotency, policy, billing and privileges live in SQL |

**Classification:** unchanged. It is a layered monolith with a database-centric core. The hexagonal style has spread from the kernel to the coordinator's domains and to part of the model calls.

### 2.5 Existing enforcement [V]

`.dependency-cruiser.cjs` now has nine rules. Six were there before:

- `no-circular-runtime`
- `lib-not-to-ui`
- `prod-not-to-tests`
- `not-to-unresolvable`
- `not-to-dev-dep`

Four are new:

| Rule | What it enforces | Known violations |
|---|---|---:|
| `base-not-to-domain` | base modules do not import domains | 0 |
| `model-through-port` | no new direct SDK use outside `lib/ai` | 28 |
| `service-client-in-lib` | the service client only in `src/lib` | 54 |
| `reachable-from-app` | no production file that no entry point reaches | 0 |

On top of these, `scripts/module-pairs.mjs` refuses new mutual module pairs. This pass's run reported *"no dependency violations found (1547 modules, 5033 dependencies cruised) … 82 known violations ignored"* and *"no new mutual module pairs (52 known)"*.

Other gates in `yarn build`:

- the whole Vitest suite, which includes the capability, operation and route-access coverage tests;
- the semantic-fixture discipline.

---

## 3. Verified architecture metrics

Regenerated with `npx depcruise src --output-type json` and the first pass's own scripts. Output: `docs/audits/architecture/metrics.json`.

### 3.1 Graph totals [V]

| Metric | Now | First pass |
|---|---:|---:|
| Modules cruised (incl. npm) | 1,547 | 1,525 |
| Dependencies cruised | 5,033 | 4,910 |
| Internal edges, all (per file pair) | 4,916 | 4,801 |
| Internal edges, production | 3,726 | 3,665 |
| — runtime | 3,273 | 3,227 |
| — type-only | 453 (12%) | 438 |
| — dynamic `import()` | 10 | 11 |
| — re-export | 10 | 11 |
| Average outgoing internal deps per production file | 3.57 | 3.54 |
| Unresolved imports | 0 | 0 |
| Maximum dependency depth | **28** (`app/b/[slug]/agents/process/page.tsx`) | 34 |
| Files at depth ≥ 15 | 118 | 375 |
| npm packages imported by `src` | 14 (`openai` itself by only 3 files) | 14 |

### 3.2 Circular dependencies — three levels

| Level | Now | First pass |
|---|---|---|
| **File, runtime** | **0** SCCs [V] | 0 |
| **File, incl. type-only** | 9 SCCs (22, 6, 4, 3, 3, 2, 2, 2, 2 files). The 22-file one still links `ai/openai.ts`, `ai/usage.ts`, `ai/model-choice.ts`, `runtime/execution-context.ts`, `runtime/isolated-client.ts`, `supabase/service.ts`, `capabilities/*`, `orchestration/contracts.ts`, `catalogs/ranking.ts` and `products/*`. The 6-file one is still `actions/operations/{plans,service}.ts` ↔ `business-assistant/{service,workflow-apply,workflow-service}.ts` ↔ `products/import-service.ts`. A new 4-file one: `process-agent-turn.ts` ↔ `process-conversation-message.ts` ↔ `orchestration/conversation.ts` ↔ `turn-result.ts`, which is types going back to the turn entry. [V] | 9 SCCs |
| **Functional module, runtime** | **30** lib modules in one SCC; 19 UI modules in another [V] | 42 + 19 |
| **Functional module, incl. type-only** | 43 lib modules [V] | 42 |
| **Mutual module pairs** | 58 in all; **52** with runtime imports both ways, 44 of them inside `src/lib` [V] | 64 / 58 / 56 |
| **Layer** | Acyclic except `components → app` (3 edges, unchanged) [V] | same |

Modules outside the runtime SCC now include all of the base: `supabase`, `ai`, `tenant`, `tracking`, `runtime`, `registry`, `crypto`, `http` and `dates`.

**Why the type-inclusive count went up by one while the runtime count fell by twelve.** Two type-only edges still point from base modules into domains:

- `runtime/execution-context.ts` → `workflows/collection-policy.ts`;
- `tracking/process-events.ts` → `orchestration/contracts.ts`.

Through them, the base modules stay in the type graph's large component. These edges do not affect runtime loading, but they do affect type checking, editor navigation and any test selection based on imports.

### 3.3 Infrastructure back-edges [V]

| First-pass edge | Now |
|---|---|
| `supabase → runtime` (`guardIsolatedClient`) | Kept, and now harmless: `runtime` no longer imports any domain at runtime |
| `runtime → calendar`, `runtime → capabilities` | **Gone.** `isolated-run` moved to `orchestration`, `collection-policy` to `workflows` (one type-only import left) |
| `ai → agents` | **Gone.** Model roles live in `ai/model-roles.ts`; the prompt catalog moved to `admin` |
| `tenant → businesses` | **Gone.** Logos are loaded outside the access check |
| `tenant → ai` | Kept (usage attribution). Both are base modules |
| `tracking → business-assistant / actions` | **Gone.** `tracking` reads `registry/business-capabilities.ts`, which imports nothing; one type-only import of `orchestration/contracts` remains |
| `capabilities → actions/agents/calendar`, `dashboard → actions/settings/calendar` | Reduced to 1 import each for `capabilities → actions` and `dashboard → actions/settings/calendar`. These are domain modules, not base modules, so the rule does not cover them |

### 3.4 Orphans and dead code [V]

- **0 production files with no importer** (first pass: 15).
- **4 files reached only by tests**, all deliberate test support:
  - `workflows/visual/legacy-graph.fixture.ts`
  - `actions/operations/manual-surfaces.ts` (the coverage registry)
  - `ai/model-schema.testing.ts`
  - `orchestration/basket-test-support.ts`
- The rule `reachable-from-app` now fails the build on any new orphan.
- Still left: the unused `@nebula-ltd/pok-payments-js` dependency.

### 3.5 Limitations of the graph

These are unchanged from the first pass:

- Only `src/` was cruised. `e2e/`, `scripts/`, the SQL and the `prompts/*.md` files are outside the graph.
- SQL RPC coupling, Next.js file routing, `after()`, cron schedules and HTTP self-calls are invisible to the tool.
- npm packages are excluded from the internal metrics.

Module boundaries are defined as the first folder under `src/lib`, `src/components` or `src/app`. The admin page's own re-measurement (commit `27211fc8`) counted 59 modules and 29 in the component because it also counts `src/lib`'s root files. The numbers in this report all come from the audit script, so they compare with the first pass.

---

## 4. Module-level architecture

### 4.1 Coupling table (top 15 by cross-module edges) [V]

`Ce`/`Ca` = distinct modules depended on / depending. `I` = Ce/(Ce+Ca). Cohesion = internal edges / (internal + outgoing). Exposure = share of the module's files imported from outside it.

| Module | Files | LOC | Ce | Ca | Out | In | I | Cohesion | Exposure |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| components/dashboard | 86 | 9,305 | 37 | 20 | 112 | 201 | 0.65 | 0.48 | 0.62 |
| app/b | 70 | 3,298 | 53 | 1 | 304 | 2 | 0.98 | 0.01 | 0.03 |
| lib/supabase | 5 | 203 | 1 | 64 | 1 | 277 | 0.02 | – | 1.00 |
| lib/conversations | 52 | 4,572 | 26 | 29 | 156 | 121 | 0.47 | 0.32 | 0.71 |
| lib/business-assistant | 46 | 5,184 | 25 | 16 | 159 | 72 | 0.61 | 0.38 | 0.67 |
| lib/products | 39 | 4,495 | 16 | 25 | 83 | 103 | 0.39 | 0.42 | 0.85 |
| lib/agents | 28 | 1,828 | 20 | 22 | 80 | 93 | 0.48 | 0.22 | 0.93 |
| lib/orchestration | 47 | 4,389 | 22 | 14 | 118 | 48 | 0.61 | **0.56** | **0.34** |
| lib/ai | 11 | 551 | **1** | 29 | 3 | 157 | 0.03 | 0.75 | 0.91 |
| lib/tenant | 1 | 103 | 2 | 48 | 3 | 156 | 0.04 | – | 1.00 |
| lib/workflows | 30 | 1,865 | 10 | 18 | 39 | 112 | 0.36 | 0.63 | 0.87 |
| lib/dashboard | 23 | 2,396 | 6 | 33 | 12 | 127 | 0.15 | 0.74 | 0.96 |
| lib/actions | 21 | 1,642 | 20 | 21 | 67 | 65 | 0.49 | 0.33 | 0.86 |
| app/admin | 39 | 3,295 | 23 | 0 | 126 | 0 | 1.00 | 0.21 | 0.00 |
| lib/discovery | 16 | 1,342 | 11 | 22 | 52 | 43 | 0.33 | 0.30 | 0.75 |

Since the first pass:

- `orchestration` grew from 36 to 47 files (the turn domains). Its exposure fell from 0.42 to 0.34: a smaller share of its files is used from outside.
- `ai` now depends on one module, down from 2.
- `agents` shrank from 31 to 28 files. Its exposure went up, because what remained is mostly what others import.

### 4.2 Per-module assessment

| Module | Change since first pass | Assessment |
|---|---|---|
| **orchestration** | Turn domains (`order-domain.ts`, `booking-domain.ts`, `booking-change-domain.ts`, `service-domain.ts`, `order-status-domain.ts`, `business-provision-domain.ts`); `knowledge-gap.ts`; `turn-result.ts`; `isolated-run.ts` moved in | Still the best-designed module. A new kind of customer request is now added in `domain-list.ts`, not in the coordinator. The coordinator still assembles grounding, catalog, campaigns, prospects and memory itself. [V] |
| **conversations** | `handle-inbound.ts` split into named steps; turn params split | Cohesion is still low (0.32): it remains a transport pipeline, an inbox read model and several model side-readers. [V] |
| **agents** | Model routing moved to `ai` | Still a grab bag (cohesion 0.22, exposure 0.93): behaviour, test chat, training and grounding. [V] |
| **business-assistant** | `planRequest` and the route split into steps (`request.ts`) | `service.ts` grew to 1,015 lines because the steps are now named functions, which is fine. It is still in a type-level cycle with `actions/operations` and `products/import-service`. [V] |
| **actions / capabilities / registry** | `registry/business-capabilities.ts` declares each business capability once; `actionCatalog`, `operationCatalog`, the Assistant's actions and tracking derive from it | Two sources remain instead of four: the business registry, and the customer agent's `capabilities/registry.ts` with the turn domains' tool policies. [V] |
| **workflows** | `collection-policy.ts` moved in | Cohesive (0.63). [V] |
| **ai** | `model.ts` port, `model-roles.ts` | Now a true base module (depends only on `supabase`). The port covers 9 migrated call sites; 26 files still bypass it. [V] |
| **tenant** | Logo loading removed | Pure authorization and usage attribution. [V] |
| **tracking** | Reads the registry instead of the Assistant catalogs | Base module. [V] |
| **runtime** | Domain imports moved out | Base module; one type-only import remains. [V] |
| **orders, calendar, knowledge, campaigns, catalogs** | Little change | Still low cohesion and high exposure (§6.7). [V] |

**Verdict:** the infrastructure is now a separate layer that tooling enforces. The domain folders are still **feature folders with interconnected code**: 30 of them form one runtime cycle, and median exposure is 0.91.

### 4.3 Shared modules that are bottlenecks [V]

| File | Fan-in now | First pass |
|---|---:|---:|
| `supabase/service.ts` | 247 | 252 |
| `tenant/access.ts` | 156 | 158 |
| `orchestration/contracts.ts` | 46 | 43 |
| `crypto/tokens.ts` | 46 | 45 |
| `tracking/system-events.ts` | 40 | 39 |
| `runtime/execution-context.ts` | 38 | 35 |
| `ai/prompts/files.ts` | 36 | 37 |
| `ai/model-roles.ts` | 33 | new file |
| `ai/usage.ts` | 32 | 34 |

None of them imports a domain at runtime any more. The first pass's bottleneck argument (their transitive closure includes domain code) no longer holds at runtime. It still holds for types, through the 22-file type cycle.

---

## 5. Agent Core deep audit

### 5.1 Message-processing pipeline [V, runtime order inferred from code]

The steps are unchanged from the first pass:

1. Meta webhook (HMAC);
2. SQL lease queue (`claim_workflow_transport`);
3. `handleInboundMessage`;
4. `processAgentTurn` → dynamic import (`process-agent-turn.ts:118`) → `processConversation` (`orchestration/conversation.ts:43`);
5. context;
6. `interpret.ts`, a Zod-validated observation;
7. `transitionCustomer`, a deterministic transition with an evidence check;
8. `run-turn.ts`: lease, checkpoint with `expectedRevision`, reconciliation, no retry of uncertain effects, at most 4 actions;
9. `respond.ts`;
10. capability events after the commit.

Three steps changed:

- **Step 3:** `handleInboundMessage` (`conversations/handle-inbound.ts`) is now about 97 lines that call named steps: receiver, conversation, stored messages, state, context, voice, and after the turn. Complexity went from 153 to 35. It no longer logs message text; it logs the message id, the participant and the text length.
- **Step 4:** the parameters are a union: `LiveTurnParams` (production: transport, customer identity, knowledge resume) or `IsolatedTurnParams` (previews). Each one refuses the other's fields, and a type test proves it.
- **Step 5:** the coordinator calls `turnDomains(setup)`. Each `TurnDomain` may contribute catalog pins, tool policies, adapters, reads before and after the message is interpreted, and an after-turn hook. The coordinator asks every domain the same questions in the same places.

The latest feature commit (`6ee6c0e7`, several photos per product) is a useful test of the structure. It touched `respond.ts`, `reply-contract.ts`, `turn-result.ts`, `conversations/reply-photos.ts` and `workflow-reply.ts`, but did not edit `conversation.ts`, and it updated `agent-report/capabilities.ts` as AGENTS.md requires. [V]

### 5.2 Questions from the brief

| Question | Answer (second pass) | Evidence |
|---|---|---|
| Business logic separated from LLM reasoning? | **Yes.** In the kernel, as before. In the Assistant, `planRequest` is now a dispatcher over steps: reading context, asking the model, repairing, one handler per kind of answer. Permission checks and persistence are in named steps, not interleaved | `business-assistant/service.ts` (`readPlanning`, `askModel`, `handleProposal`) |
| AI decisions validated before execution? | **Yes, unchanged.** Zod contract, evidence in the message, server-owned identities, approval digests, SQL policy RPC | `interpret.ts`, `transition.ts` |
| Clear boundaries? | **Kernel yes; coordinator better.** The domains have an interface. The coordinator still knows about grounding, catalog retrieval, campaigns and prospect scanning directly | `conversation.ts` (38 imports, down from 50) |
| Domain leakage into orchestration? | **Much less.** `conversation.ts` now mentions bookings 6× and orders 7× (first pass: 51× and 26×). Product and prospect context are still assembled inline | grep counts in this pass |
| Prompts coupled to business modules? | **Less.** The prompt catalog moved to `admin`; `ai` no longer imports `agents` | `ai/` imports only `supabase` |
| Can the AI provider be replaced? | **Not yet.** A port exists (`ai/model.ts`) and a rule stops new direct SDK use, but 26 files still call `responses.create`. Among them are `orchestration/interpret.ts` and `respond.ts`, the customer agent's two model calls, as well as the Assistant's `service.ts`, `reply-suggestion.ts` and `catalogs/retrieval.ts` | `model-through-port`: 28 known violations |
| New capability without touching unrelated modules? | **For a customer request type, mostly yes.** Add a `TurnDomain` and list it; still update `tracking/capabilities.ts` and `agent-report/capabilities.ts`, both required by the coverage tests. **For an Assistant operation:** declare it once in `registry/business-capabilities.ts`; its handler still goes into `actions/operations/service.ts` | `domain-list.ts`, `registry/business-capabilities.ts` |
| Hard-coded behaviour that should be configuration? | Unchanged: numeric policies are constants. The phrase-list rule is respected on the paths read in this pass. Database errors are now read by exact code (`supabase/errors.ts`: SQLSTATE `23505`, exact raised codes), not by substring | P2-4 |
| Duplicate execution paths? | **Unchanged across agents:** the customer agent, the Assistant, panel chat, reply suggestion and the onboarding assistant each assemble context and call the model in their own way | — |

### 5.3 Other Agent Core mechanisms

These are unchanged from the first pass and were re-read only where the code changed:

- **Human handoff:** through `AgentTurnResult.escalation`, with its evidence checked in the customer's message.
- **Missing knowledge:** server-only resumption (`knowledgeResume`). It is still **not tested end to end in a live channel**.
- **Customer memory:** read only for a verified identity (`ownIdentity` is now part of `DomainSetup`).
- **Idempotency:** SQL leases, unique external ids, revision checkpoints and reconciliation.
- **Tenant scope checks** in the coordinator.
- **Test isolation:** the client-level proxy, plus `refuseIsolatedEffect` at 19 external boundaries.
- **Typed errors** throughout. `UploadError` was added, and owner-facing upload errors are now chosen by class, not by text.

### 5.4 Agent Core verdict

- **The kernel** is still genuinely modular.
- **The shell has moved from a god function to a coordinator with plug-in domains.** At 266 lines and complexity 133 it is still large, mainly because grounding, catalog, campaigns, prospects and memory are assembled inline.
- **Extending the agent** now works through structure for request types, and still through checklists for tracking and model calls.
- **The biggest remaining gap is the model port:** the agent's own interpret and respond calls do not use it yet.

---

## 6. Architectural hotspots

### 6.1 Top 15 files by incoming dependencies (production importers) [V]

| # | File | Fan-in | Legitimate? |
|---:|---|---:|---|
| 1 | `src/lib/supabase/service.ts` | 247 | Yes as a factory; the concern is the 247 callers using a client that bypasses RLS (§9) |
| 2 | `src/lib/tenant/access.ts` | 156 | Yes |
| 3 | `src/components/dashboard/icon.tsx` | 64 | Yes |
| 4 | `src/components/dashboard/ui.tsx` | 52 | Yes |
| 5 | `src/lib/workflows/visual/types.ts` | 47 | Yes (contract) |
| 6 | `src/lib/orchestration/contracts.ts` | 46 | Yes (contract); in the 22-file type cycle |
| 7 | `src/lib/crypto/tokens.ts` | 46 | Yes |
| 8 | `src/lib/tracking/system-events.ts` | 40 | Yes |
| 9 | `src/lib/runtime/execution-context.ts` | 38 | Yes; its one type import of `workflows` keeps it in the type cycle |
| 10 | `src/lib/calendar/model.ts` | 37 | Mostly |
| 11 | `src/lib/ai/prompts/files.ts` | 36 | Yes |
| 12 | `src/lib/ai/model-roles.ts` | 33 | Yes (moved from `agents/model.ts`) |
| 13 | `src/lib/ai/usage.ts` | 32 | Yes; now imports only `supabase` |
| 14 | `src/components/dashboard/language.tsx` | 31 | Yes |
| 15 | `src/lib/dashboard/profile/service.ts` | 30 | Yes |

### 6.2 Top 15 files by outgoing dependencies [V]

| # | File | Fan-out | First pass | Comment |
|---:|---|---:|---:|---|
| 1 | `src/lib/business-assistant/service.ts` | 47 | 47 | Now a dispatcher over named steps; its imports are legitimate |
| 2 | `src/lib/actions/operations/service.ts` | 43 | 43 | Operation dispatcher; preparation split, execution (`executePreparedOperation`, complexity 68) not yet |
| 3 | `src/lib/orchestration/conversation.ts` | 38 | 50 | Composition root |
| 4 | `src/components/business-assistant/panel.tsx` | 38 | 38 | UI god component (complexity 102) |
| 5 | `src/lib/conversations/handle-inbound.ts` | 32 | 30 | Composition root, now in steps |
| 6 | `src/lib/conversations/workflow-queue.ts` | 22 | 22 | Queue worker |
| 7 | `src/app/api/business-discovery/route.ts` | 20 | 20 | Route still holds logic |
| 8 | `src/components/workflows/visual-editor.tsx` | 20 | 20 | Editor root |
| 9 | `src/lib/discovery/queue.ts` | 19 | 19 | Job runner (`processDiscoveryStep`, complexity 78) |
| 10 | `src/lib/business-assistant/request.ts` | 19 | new | Logic moved out of the Assistant route (the route itself is no longer in the list) |
| 11 | `src/lib/conversations/reply-suggestion.ts` | 19 | 19 | Second context assembler |
| 12 | `src/app/b/[slug]/layout.tsx` | 19 | 18 | Shell |
| 13 | `src/components/products/detail.tsx` | 19 | 18 | Page component |
| 14 | `src/app/b/[slug]/agents/learn/page.tsx` | 18 | 18 | Page |
| 15 | `src/lib/agents/test-chat/execute-turn.ts` | 17 | 17 | Test-chat entry |

### 6.3 Top 15 modules by cross-domain coupling

See §4.1.

### 6.4 Largest TS/TSX source files [V]

CSS is excluded (`globals.css` is still 5,767 lines).

| File | Lines |
|---|---:|
| `src/lib/business-assistant/service.ts` | 1,015 (was 917; split into named steps) |
| `src/components/dashboard/conversation-panel-controls.tsx` | 911 |
| `src/components/business-assistant/panel.tsx` | 839 |
| `src/lib/products/page-extract.ts` | 766 |
| `src/lib/orchestration/transition.ts` | 723 |
| `src/lib/dashboard/language/messages.ts` | 667 (data) |
| `src/components/calendar/workspace.tsx` | 630 |
| `src/components/landing/landing-hero.tsx` | 615 |
| `src/components/agents/test-chat.tsx` | 572 |
| `src/lib/integrations/zana.ts` | 541 |
| `src/lib/conversations/handle-inbound.ts` | 530 |
| `src/components/products/catalog.tsx` | 529 |
| `src/lib/onboarding/model.ts` | 522 |
| `src/app/admin/businesses/page.tsx` | 501 |

`orchestration/conversation.ts` dropped out of this list: it went from 498 lines to 315. As in the first pass, file size is not the problem. Line density is: 251 lines over 200 characters in `orchestration` + `conversations` (first pass: 247).

### 6.5 Highest-complexity functions [V]

Approximate cyclomatic complexity, measured the same way as in the first pass. Of 9,831 functions, 436 score ≥ 15 and **126 score ≥ 30** (first pass: 430 and 128). Full list: `function-complexity.json`.

| Function | Location | CC | Lines | First pass |
|---|---|---:|---:|---|
| `processConversation` | `src/lib/orchestration/conversation.ts:43` | 133 | 266 | 265 / 435 |
| `VisualWorkflowEditor` | `src/components/workflows/visual-editor.tsx:39` | 133 | 297 | 133 |
| (anonymous parser) | `src/lib/products/import-model.ts:138` | 119 | 138 | 119 |
| `AgentTestChat` | `src/components/agents/test-chat.tsx:29` | 111 | 543 | 111 |
| `BusinessAssistant` | `src/components/business-assistant/panel.tsx:105` | 102 | 734 | 102 |
| `normalizeVisualDraft` | `src/lib/workflows/visual/model.ts:10` | 101 | 49 | 101 |
| `transitionCustomer` | `src/lib/orchestration/transition.ts:456` | 98 | 165 | 98 |
| `validateDefinition` | `src/lib/orchestration/definition.ts:59` | 90 | 45 | 90 |
| `loadConversationContext` | `src/lib/conversations/context.ts:205` | 80 | 266 | 80 |
| `runTestTurn` | `src/lib/agents/test-chat/execute-turn.ts:36` | 79 | 165 | 79 |
| `processDiscoveryStep` | `src/lib/discovery/queue.ts:90` | 78 | 96 | 78 (unchanged) |
| `prepareWorkflow` | `src/lib/business-assistant/workflow-service.ts:58` | 76 | 169 | 76 (unchanged) |
| `retrieveBusinessSources` | `src/lib/catalogs/retrieval.ts:52` | 75 | 272 | 75 (unchanged) |
| `parseAnswers` | `src/lib/onboarding/model.ts:256` | 70 | 182 | 70 (unchanged) |
| `executePreparedOperation` | `src/lib/actions/operations/service.ts:344` | 68 | 104 | 68 (unchanged) |

These functions have left the list:

| Function | Complexity before | Now | Largest step now |
|---|---:|---:|---:|
| `prepareConfiguration` | 183 | 10 | 24 |
| `prepareOperation` | 153 | 12 | 15 |
| `handleInboundMessage` | 153 | 35 | 22 |
| `planRequest` | 124 | 9 | 25 |
| `handlePOST` | 80 | 8 | 13 |

The last five rows were already in the first pass's top 50 with the same complexity; they rise into the top 15 because others left it. Validators and the state machine still legitimately score high.

The remaining debt functions:

- **Orchestration and I/O mixed:** `processConversation`, `loadConversationContext`, `runTestTurn`, `retrieveBusinessSources`, `processDiscoveryStep`, `executePreparedOperation`, `prepareWorkflow`;
- **UI roots:** `AgentTestChat` and `BusinessAssistant`.

### 6.6 Largest transitive change impact [V]

Type-inclusive reach is measured the same way as in the first pass. Each figure is the number of production files that can reach the file, out of 1,043.

| File | Reached by (all imports) |
|---|---:|
| `src/lib/dashboard/modules/types.ts` | 682 |
| `src/lib/registry/business-capabilities.ts` | 677 |
| `src/lib/products/pricing.ts` | 674 |
| `src/lib/actions/catalog.ts` | 669 |
| `src/lib/ai/model-schema.ts` | 669 |
| `src/lib/ai/prompts/files.ts` | 669 |
| `src/lib/catalogs/model.ts` | 668 |
| `src/lib/capabilities/registry.ts` | 667 |
| `src/lib/ai/model-roles.ts` | 666 |
| `src/lib/conversations/process-communication.ts` | 666 |
| `src/lib/workflows/compatibility-prompts.ts` | 666 |
| `src/lib/conversations/understanding/contract.ts` | 666 |
| `src/lib/conversations/understanding/selection-contract.ts` | 666 |
| `src/lib/ai/usage.ts` | 665 |
| `src/lib/ai/model-choice.ts` | 665 |

**The ~65% plateau is unchanged** (first pass: ~650 of 1,036, 63%), because the 22-file type cycle and the 43-module type component still exist.

The runtime-only reach was added in this pass, because the plateau alone overstates the coupling:

- **Base files** are reached by the most files, which is legitimate: `runtime/execution-context.ts` 585, `supabase/service.ts` 579, `ai/usage.ts` 461.
- **Domain contracts** are reached by far fewer: `products/pricing.ts` 156 (first pass 285), `calendar/model.ts` 188 (285), `catalogs/model.ts` 194, `capabilities/registry.ts` 217, `dashboard/modules/types.ts` 293.
- **The median lib file** is reached by 48 files at runtime.

So at runtime the blast radius of a domain change is 15–28% of the app. It is the type graph, and therefore review, type checking and import-based test selection, that still sees ~65%.

### 6.7 Weakest isolation

Lib modules with ≥ 5 files, ranked by low cohesion and high exposure (cohesion / exposure):

| Module | Cohesion | Exposure |
|---|---:|---:|
| `orders` | 0.23 | 1.00 |
| `businesses` | 0.25 | 1.00 |
| `campaigns` | 0.10 | 0.83 |
| `agents` | 0.22 | 0.93 |
| `calendar` | 0.32 | 1.00 |
| `setup` | 0.33 | 1.00 |
| `business-intelligence` | 0.20 | 0.86 |
| `auth` | 0.38 | 1.00 |
| `knowledge` | 0.30 | 0.91 |
| `catalogs` | 0.28 | 0.88 |
| `capabilities` | 0.46 | 1.00 |

This is essentially unchanged from the first pass.

### 6.8 Hotspot judgments

| Hotspot | Legitimate? | Debt now? | Refactor? |
|---|---|---|---|
| `orchestration/conversation.ts` | Composition root | **Medium** (was high) | Continue only when it is touched: move grounding, catalog, campaign and prospect context behind the same domain interface |
| `supabase/service.ts` | Yes | No | No; the `runtime` import is now harmless |
| `handle-inbound.ts` | Yes | Low | No |
| `business-assistant/service.ts` | Yes | Low | No; route its model call through the port (P1-3) |
| `actions/operations/service.ts` | Yes | Medium | `executePreparedOperation` (CC 68) when next touched |
| `transition.ts` | Yes | No | **No** |
| The 22-file type cycle | No | **Yes, structural** | Yes: move the shared types (`ExecutionContext`, collection policy and process contracts used by tracking) into dependency-free type modules (§12, P2-10) |

---

## 7. Code quality and maintainability

| Aspect | Second pass | First pass |
|---|---|---|
| Separation of concerns | 0 components and 54 `src/app` files use the service client; the Assistant route is HTTP-only; 5 Settings pages read through `lib` loaders. Still in routes: `business-discovery/route.ts` (fan-out 20) [V] | 14 components and 28 pages |
| Dependency direction | Base modules → domains: 0 runtime, 2 type-only [V] | 8 edge groups |
| Interface segregation | `LiveTurnParams` / `IsolatedTurnParams` with mutual exclusion proven by a type test; `TurnDomain` with optional hooks [V] | 38-field parameter bag |
| Type safety | `tsc --noEmit` 0 errors; 3 `any`, 50 `as unknown as`, 0 `@ts-ignore`, 14 `eslint-disable` [V] | 3 / 48 / 0 / 13 |
| Runtime validation | Zod in 23 production files (model contracts). HTTP bodies still validated by hand; 112 `JSON.parse` sites [V] | 21 / 118 |
| Error handling | Database errors by exact code (`supabase/errors.ts`); upload errors by class (`UploadError`) [V] | message substrings |
| Duplication | Two capability sources (was four); still several context assemblers for model calls [V] | four registries |
| Configuration | `env.ts` deleted (it was unused); 162 direct `process.env` reads; no startup validation [V] | 164 |
| Dead code | 0 orphans, enforced by `reachable-from-app`; 1 unused npm dependency [V] | 15 + 11 files |
| God objects | `processConversation` (133), `AgentTestChat`, the `BusinessAssistant` panel, `VisualWorkflowEditor`; the four service god functions are split [V] | six |
| Lint | `eslint src`: 0 errors, 11 warnings [V] | 12 warnings |
| Readability | Comments still explain *why*; line density unchanged (251 lines over 200 characters in two folders) [V] | 247 |

---

## 8. Testing and reliability

### 8.1 What was executed in this pass [V]

| Check | Command | Result |
|---|---|---|
| Unit tests + coverage | `vitest run --coverage.enabled --coverage.provider=v8`, `OPENAI_API_KEY` and `SUPABASE_SERVICE_ROLE_KEY` unset | **478 files passed, 7 skipped; 3,584 tests passed, 55 skipped; exit 0**; 13.7 s |
| Full build (deploy gate) | `yarn build` before this pass's push of `6016d885` | Suite + `deps:check` + `next build`: exit 0 |
| Type check | `tsc --noEmit` | 0 errors |
| Lint | `eslint src` | 0 errors, 11 warnings |
| Dependency rules | `depcruise src --ignore-known` and `scripts/module-pairs.mjs` | 0 new violations (82 known); 0 new pairs (52 known) |
| Production database | read-only: `privilege_drift()`, `pg_class.relrowsecurity`, `has_function_privilege` | see §9 |

**Coverage** (v8; lines / branches):

| Scope | Lines | Branches | Untested files |
|---|---:|---:|---:|
| All of `src` | 57.0% | 51.1% | 348 of 973 |
| `src/lib` | **77.3%** | 69.6% | 66 of 557 |
| Four core modules (`orchestration`, `conversations`, `tenant`, `runtime`) | 86.5% | 75.6% | — |
| `lib/orchestration` | 92.7% | 79.9% | 0 |
| `lib/workflows` | 93.9% | 85.1% | 1 |
| `lib/business-assistant` | 90.8% | 81.1% | 0 |
| `lib/conversations` | 79.1% | 69.9% | 1 |
| `lib/tenant` | 76.9% | 68.2% | — |
| `lib/products` | 73.4% | 66.2% | 11 |
| `lib/actions` | 67.9% | 67.5% | 2 |
| `lib/knowledge` | 66.8% | 59.7% | 5 |
| `lib/orders` | 64.2% | 59.5% | 2 |
| `lib/conversation-training` | 60.3% | 48.9% | 2 |
| `lib/calendar` | **48.6%** | 37.9% | 3 |
| `src/app/api` (route handlers) | 48.0% | 43.5% | 48 of 85 |
| `src/app` pages | 23.1% | 22.6% | 95 of 123 |
| `src/components` | 11.8% | 12.5% | 276 of 414 |

**Not executed:** the Playwright and `e2e:*` suites (they need the local Supabase stack), and the 7 `*.live.test.ts` suites (they call the real model).

### 8.2 Assessment

| Kind | Present | Notes |
|---|---|---|
| Unit | Yes, 485 files | Green; gates every deploy |
| Characterization | **New** | Snapshot suites written before each split: 76 configuration scenarios, 83 operation scenarios, 32 Assistant planning scenarios; plus 18 inbound tests and 21 Assistant route tests |
| Integration / e2e | Yes | Unchanged; not run in this pass |
| Architecture tests | Yes, extended | 9 dependency-cruiser rules, the module-pair gate, capability/operation coverage, and the route-access inventory (`src/app/route-access.test.ts`) |
| AI behaviour evals | Yes, opt-in | Unchanged |
| Contract tests | Yes | Zod model contracts with snapshots |
| Concurrency | Partial | Unchanged: e2e only |
| Security / tenant isolation | Yes | e2e isolation suites, the route-access test, and the daily privilege-drift check |

**Remaining reliability gaps [V]:**

1. There is **no CI before merge**. The gate is the deploy build, so a red suite stops a deploy but not a push to `main`.
2. `calendar` (48.6%) and `orders` (64.2%) are thinly tested for modules that make real bookings and orders.
3. Route handlers are at 48% line coverage, and 48 of the 85 route files have no executed lines in unit tests.
4. The e2e suites run only by hand.

---

## 9. Security and operational reliability

| Area | Finding (second pass) | Label |
|---|---|---|
| Multi-tenant isolation | Still in application code: 247 files use `createServiceSupabase`; only 14 use the RLS-bound client. **Improvements:** 0 components, and the 54 `src/app` files are frozen in a baseline that only shrinks. `forBusiness(id)` does not exist yet | [V] structure; [R] leak |
| RLS posture | RLS is enabled on **115 of 115** public tables in production; no policy applies to `anon` (`privilege_drift().anonPolicies` is empty) | [V] |
| Function privileges | `privilege_drift()` in production returns no functions open to `anon` or users and no default function grants. `has_function_privilege` shows 188 functions executable by `anon`; all 188 belong to the `btree_gist` extension and none is `SECURITY DEFINER`. Of the app's functions, only the 4 RLS helpers (`is_business_member`, `is_platform_admin`, `current_user_module_allowed`, `current_user_can_create_product`) are open to `authenticated`. A daily cron records drift to Shëndeti (`system.database_privileges`) | [V] |
| Authorization consistency | Still many access helpers, but `route-access.test.ts` now classifies every route and fails if a handler does not reach its declared check | [V] |
| Webhooks | Unchanged: Meta HMAC; POK re-read from its API; constant-time partner bearer | [V] |
| Service-role key | Server-only; no `"use client"` file imports it | [V] |
| Prompt injection | Unchanged: effects cannot be steered (evidence, server identities, approval digests). **[R]** Reply wording can still be influenced by untrusted knowledge or website text | [V]/[R] |
| AI-generated actions | Unchanged: tool policies, module entitlements, `can_execute_business_action`, approvals. Assistant operations come from one registry | [V] |
| Personal data to the model | Unchanged: `store: false` on 29 sites, no redaction layer | [V] |
| Personal data in logs | The inbound log no longer carries message text. There are 116 `console` calls in production; their content was not reviewed one by one | [V] / [R] |
| Owner-facing errors | Upload routes now show only `UploadError`/`AssistantError` texts; internal messages (e.g. a missing encryption key) no longer reach the browser | [V] |
| Secrets | Tokens encrypted at rest; no startup validation of environment variables | [V] |
| Retries, duplicates, races, recovery | Unchanged and strong | [V] |
| Observability | Capability and system events enforced by test; privilege drift recorded daily; AI usage metered. Still no correlation id across webhook → queue → turn → delivery, unstructured logs, no external error tracker, no alerting found | [V] |

As before, finding no vulnerability is not proof that none exists. The SQL functions and all 84 routes were not reviewed line by line.

---

## 10. Architecture diagrams

`docs/audits/architecture/diagrams.md` holds the seven Mermaid diagrams, updated for this pass and labelled **static**, **inferred runtime** or **proposed**. The Graphviz files below were regenerated from this pass's graph:

- `layers.svg`
- `module-dependencies.svg` (red = mutual pair)
- `agent-core-dependencies.svg`
- `cross-domain-bidirectional.svg`
- `hotspots.svg`

---

## 11. Independent scoring

| Category | Weight | Score | First pass | Confidence | Weighted |
|---|---:|---:|---:|---|---:|
| Architectural design | 12% | 6.5 | 6.0 | high | 0.78 |
| Modularity | 10% | 5.0 | 4.5 | high | 0.50 |
| Separation of concerns | 8% | 6.5 | 6.0 | medium | 0.52 |
| Dependency management | 8% | 8.0 | 7.0 | high | 0.64 |
| Module isolation | 10% | 5.0 | 4.0 | high | 0.50 |
| Code maintainability | 10% | 6.5 | 5.5 | medium | 0.65 |
| Type safety & runtime validation | 7% | 7.5 | 7.0 | medium | 0.53 |
| Testing & reliability | 10% | 7.0 | 6.0 | medium | 0.70 |
| AI Agent Core architecture | 10% | 7.5 | 6.5 | medium | 0.75 |
| Security architecture | 5% | 7.0 | 6.0 | medium | 0.35 |
| Scalability & extensibility | 5% | 5.5 | 5.0 | medium | 0.28 |
| Observability & operational maturity | 5% | 6.0 | 6.0 | medium | 0.30 |
| **Overall** | 100% assessed | | | | **6.49 ≈ 6.5 / 10** (was 5.75) |

**Architectural design (6.5, +0.5).**
- **Positive:** the base layer is now enforced; there are turn domains; one business-capability registry.
- **Negative:**
  - 30 domain modules are still in one runtime cycle;
  - two capability sources remain;
  - the model port is only partly adopted.
- **For ≥ 9:** domain boundaries with public entry points, one capability source, and all model calls through the port.

**Modularity (5.0, +0.5).**
- **Evidence:**
  - runtime lib SCC 42 → 30;
  - mutual runtime pairs 58 → 52, and new ones are refused;
  - median exposure is still 0.91.
- **Why not higher:** the domain modules have no public surfaces; callers reach into internals.
- **For ≥ 9:**
  - no SCC among domains;
  - `index.ts`-style public entry points;
  - a rule against deep imports.

**Separation of concerns (6.5, +0.5).**
- **Positive:** components hold no database access; the Assistant route is thin; the turn parameters are separated.
- **Negative:** 54 app files still query the database; `business-discovery/route.ts` still holds logic.
- **For ≥ 9:** routes and pages call only application services.

**Dependency management (8.0, +1).**
- **Positive:**
  - nine rules gate the build;
  - every baseline only shrinks;
  - the module-pair gate;
  - 0 orphans.
- **Negative:** one unused npm dependency; caret ranges on `next`, `openai` and `supabase-js` (the lockfile mitigates this).
- **For ≥ 9:**
  - the baselines empty;
  - a no-deep-import rule;
  - update hygiene (Renovate or similar).

**Module isolation (5.0, +1).**
- **Evidence:**
  - the base modules are clean at runtime;
  - runtime reach of domain contracts is 15–28%;
  - the type-inclusive plateau (~65%) is unchanged;
  - 11 modules have cohesion ≤ 0.46 with exposure ≥ 0.83.
- **For ≥ 9:**
  - break the type cycle;
  - keep each domain's reach under 25% including types;
  - require public entry points.

**Code maintainability (6.5, +1).**
- **Positive:**
  - four god functions split behind characterization tests;
  - the coordinator halved;
  - dead code removed and kept out.
- **Negative:**
  - 126 functions with complexity ≥ 30;
  - `processConversation` is still at 133;
  - line density is unchanged.
- **For ≥ 9:**
  - the core functions under ~30;
  - formatter-enforced line length.

**Type safety & runtime validation (7.5, +0.5).**
- **Positive:**
  - `strict`, with 0 errors;
  - live and isolated turn types are mutually exclusive, proven by a type test;
  - Zod on every model contract.
- **Negative:**
  - HTTP bodies are still validated by hand;
  - 50 `as unknown as`;
  - 112 `JSON.parse`.
- **For ≥ 9:** schema-validated request bodies on all routes.

**Testing & reliability (7.0, +1).**
- **Positive:**
  - a green suite that gates the deploy;
  - coverage measured (lib 77% lines, core 86.5%);
  - characterization suites;
  - a route-access inventory.
- **Negative:**
  - no CI before merge;
  - route handlers at 48%, `calendar` at 49%;
  - e2e not automated and not run in this pass.
- **For ≥ 9:**
  - CI on every push with e2e;
  - coverage floors on critical modules;
  - route tests for every write.

**AI Agent Core architecture (7.5, +1).**
- **Positive:**
  - everything from the first pass;
  - the `TurnDomain` plug-ins;
  - split turn parameters;
  - a feature added without touching the coordinator.
- **Negative:**
  - `interpret.ts` and `respond.ts` bypass the model port;
  - context assembly is still partly inline;
  - several agent pipelines assemble context separately.
- **For ≥ 9:**
  - every model call through the port;
  - context sources as domain hooks;
  - one shared context-assembly service.

**Security architecture (7.0, +1; confidence raised from low to medium).**
- **Positive:**
  - privilege drift is closed and checked daily, verified in this pass;
  - RLS on all tables;
  - a route-access test;
  - no service client in components;
  - no message text in logs.
- **Negative:**
  - tenancy rests on filters in 247 files;
  - there is no tenant-scoped data layer;
  - SQL functions and all routes were not exhaustively reviewed.
- **For ≥ 9:**
  - a `forBusiness(id)` data layer, or RLS-backed reads;
  - the `service-client-in-lib` baseline at 0;
  - log redaction.

**Scalability & extensibility (5.5, +0.5).**
- **Positive:** new request types plug in; the SQL queues scale.
- **Negative:** the 38-second synchronous turn still runs inside the web process; Assistant operations still need code in the dispatcher.
- **For ≥ 9:** a dedicated worker for turns, and operation handlers registered next to their capability.

**Observability (6.0, unchanged).**
- **Positive:** privilege drift recorded; capability and system events; AI cost tracking.
- **Negative:**
  - no correlation ids;
  - 116 unstructured `console` calls;
  - no alerting found.
- **For ≥ 9:** correlation ids, structured logs, an error tracker, and alerts on queue lag and failure rates.

### Structural architecture score (dependency analysis only): **6.8 / 10** (was 5.2)

| Aspect | Score | First pass | Evidence |
|---|---:|---:|---|
| File-level runtime acyclicity | 10 | 10 | 0 runtime SCCs, 0 unresolved |
| Layer direction | 8 | 8 | lib → UI 0; components → app 3 |
| Module-level acyclicity | 3 | 1 | 30/58 lib modules in one runtime SCC (43 with types); 52 mutual runtime pairs; new pairs refused |
| Infrastructure purity | 9 | 4 | 0 runtime back-edges; 2 type-only |
| Blast radius / depth | 4 | 3 | depth 34 → 28; runtime reach of domain contracts 15–28%; type-inclusive plateau ~65% unchanged |

The structural score now sits above the broader score (6.8 vs 6.5). The remaining broad deductions are no longer in the graph. They are:

- tenancy by convention;
- the partial model port;
- missing CI and correlation ids;
- thin tests at the edges.

---

## 12. Prioritized improvement roadmap

Effort in engineer-days (d). "Now" = before the next large feature. Rows P0-1 to P2-9 are the first pass's plan with their status as of this pass. Rows marked **(pass 2)** are new findings. The status of each item is also kept in `src/lib/agent-report/architecture.ts` (Platform Admin → Shëndeti i Agjentit → Arkitektura).

### P0 — Critical risk

| # | Problem | Evidence | Proposal | Benefit | Complexity / regression risk | Effort | When |
|---|---|---|---|---|---|---|---|
| P0-1 | Test suite is red and not a gate | Vitest exit 1 (22 unhandled rejections from 3 files); `build` script runs 2 test files; no CI | Fix the 3 Supabase mocks; add `yarn test` (+ `tsc --noEmit`) to `build` or to a CI workflow | Regressions are caught before deploy | Low / low | 1–2 d | **Done 2026-12-03** (`3d583eda`): the mocks are fixed and `yarn build` runs the whole suite; verified green in this pass (3,584 tests). There is still no CI before merge (P1-6) |
| P0-2 | **Done 2026-12-03.** *Originally: RLS in migrations for `marketing_*` (wrong: those tables were protected).* Real problem found: 201 `SECURITY DEFINER` functions executable by `anon`/`authenticated` in production | `has_function_privilege` on production; function bodies trust `p_user` | `20261203120000_function_execute_server_only.sql`: `EXECUTE` to `service_role` only, 4 policy helpers to `authenticated`, default privileges, self-check | Closes direct `/rpc` access with the public key or a self-registered account | Low / low (all app RPCs use the service client) | 0.5 d | Done |
| P0-3 | Nothing detects privilege drift in production | The drift above went unnoticed | Scheduled check that records to Shëndeti any function open to `anon`/`authenticated` outside the allow-list, and any table without RLS | A future restore or manual grant is caught within a day | Low / low | 1 d | **Done 2026-12-03** (daily `cron/capability-health` reads `privilege_drift()`, recorded as `system.database_privileges`) |

### P1 — High-impact improvements

| # | Problem | Evidence | Proposal | Benefit | Complexity / risk | Effort | When |
|---|---|---|---|---|---|---|---|
| P1-1 | No module-boundary enforcement; 42-module cycle | §3.2–3.3 | Add dependency-cruiser rules with a baseline: (a) `supabase`, `ai`, `tenant`, `tracking`, `runtime`, `crypto`, `http` must not import domain modules; (b) no new bidirectional module pairs. Then remove the 8 back-edge groups: move `guardIsolatedClient` wiring and model-role constants down; let tracking take catalogs via registration | Stops coupling from growing; infrastructure becomes reusable | Medium / low | 3–5 d | **Partly done 2026-12-03**: rules gate the build; `ai`, `runtime`, `tenant` back-edges removed; lib runtime SCC 42 → 31. Open: `tracking` → Assistant catalogs (with P1-5) |
| P1-2 | Coordinator is a god function | `conversation.ts:56` CC 265, 50 imports, inline tool policies per domain | Introduce a `ProcessDomain` interface (`context()`, `toolPolicies()`, `adapters()`) and move orders, bookings, booking-manage and provision into implementations; the coordinator iterates over registered domains. Keep `transition`/`run-turn` untouched | New process capabilities without editing the core; smaller review surface | Medium-high / medium (covered by orchestration tests + e2e process suites) | 5–8 d | **Done 2026-12-03**: `TurnDomain` + six domains in `domain-list.ts`, `knowledge-gap.ts`, `turn-result.ts`; `processConversation` 266 lines, CC 133 (same measure) |
| P1-3 | LLM provider scattered | 35 files call `responses.create`, 38 `new OpenAI` | One `llm` port in `lib/ai` (`structured(schema, input, {timeout, role})`, `text(...)`) that wraps Zod → JSON schema → parse → metering → timeout. Migrate call sites when touched | Provider swap or fallback becomes possible; consistent timeouts, metering and validation | Medium / low-medium | 4–6 d (incremental) | **Partly done 2026-12-03**: `lib/ai/model.ts` (`structured`, `text`); rule `model-through-port` gates new direct SDK imports; 9 call sites moved, 27 files remain in the baseline (incl. `interpret.ts`, `respond.ts`) | **Pass 2:** 26 files still call `responses.create`, among them the customer agent's own `orchestration/interpret.ts` and `respond.ts`, which should move next because they carry the most traffic
| P1-4 | Tenant isolation depends on every query | 253 service-client files | Short term: a lint or dependency-cruiser rule allowing `createServiceSupabase` only in `lib/**` data modules (not pages/components), plus a route-auth inventory test asserting each `route.ts` calls an approved access helper. Longer term: a tenant-scoped repository (`forBusiness(id)` returning pre-filtered builders) for new code | Fewer places where one forgotten `.eq` leaks data | Medium / low | 3–4 d | **Partly done 2026-12-03**: `src/app/route-access.test.ts` classifies all 90 routes and checks each handler reaches its access check; rule `service-client-in-lib` keeps the service client in `src/lib`. All 15 components moved; 54 page and route files remain in the baseline. Not done: `forBusiness(id)` repository |
| P1-5 | Registry duplication | `actionCatalog` + `operationCatalog` + `capabilities/registry` + inline tool policies; `product.create` in two catalogs | Make one capability registry the source; derive the others | One place to add a capability; fewer contradictions | Medium / medium | 3–5 d | **Partly done 2026-12-03**: `src/lib/registry/business-capabilities.ts` declares each business capability once (title, module, permission, Assistant operation) and imports nothing; `actionCatalog`, `operationCatalog`, the Assistant's actions and their tracking are derived from it, checked against a snapshot of the catalogs before the move. `base-not-to-domain` has no known violations left. Not done: the customer agent's `capabilityRegistry` and the inline tool policies in orchestration |
| P1-6 **(pass 2)** | No check before merge | No `.github/` or other CI; the only gate is the deploy build, so a red suite stops a deploy but not a push to `main` | A CI workflow running `yarn build` (or tests + `deps:check` + `tsc`) on every push and pull request; the e2e suites against the local Supabase stack nightly | Failures surface before `main`; e2e becomes routine | Low / low | 1–2 d | Now |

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
| P2-10 **(pass 2)** | A 22-file type cycle keeps the ~65% reach | `ai/*`, `runtime/*`, `supabase/service.ts`, `capabilities/*`, `orchestration/contracts.ts`, `catalogs/ranking.ts` and `products/*` form one type-level SCC; type-only back-edges `runtime/execution-context.ts → workflows/collection-policy.ts` and `tracking/process-events.ts → orchestration/contracts.ts` | Move the shared types into dependency-free type files under the base modules, then extend `base-not-to-domain` to type-only imports | 1–2 d | Now: the structural score's largest remaining deduction (Admin P2-9) |
| P2-11 **(pass 2)** | Thin tests where effects happen | Coverage: `calendar` 48.6% lines, `orders` 64.2%, route handlers 48.0% (48 of 85 files with no executed lines) | Tests for each write route and for booking/order effects; a coverage floor for those modules in the coverage config. Not a UI coverage chase | 2–3 d | When those modules are next touched; calendar first (Admin P2-10) |
| P2-12 **(pass 2)** | Remaining god functions with I/O | `processConversation` 133, `loadConversationContext` 80, `runTestTurn` 79, `processDiscoveryStep` 78, `prepareWorkflow` 76, `retrieveBusinessSources` 75, `executePreparedOperation` 68 | Same method as P2-2: characterization first, then named steps; for the coordinator, context sources as `TurnDomain` hooks | 1–2 d each | When touched (Admin P2-11) |
| P2-13 **(pass 2)** | Unused dependency | `@nebula-ltd/pok-payments-js` is declared but imported by no file (left by P2-3) | Remove it from `package.json` | 0.1 d | Now (Admin P2-12) |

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
| dependency-cruiser | Yes, installed and gated with 9 rules | **Keep extending** (P2-10: type-only imports in `base-not-to-domain`); no new tool needed |
| Langfuse | Partly: AI usage metering and capability events exist; no prompt or trace viewer | **Defer.** Useful later for prompt/version comparison and trace inspection, but it adds a data processor receiving customer messages (privacy review needed). Correlation ids in the existing tables come first |
| OpenTelemetry | No | **Defer** until there is more than one process or service; structured logs with correlation ids give most of the value now |
| Promptfoo | Partly: live model suites, `e2e/semantic-model.test.ts`, episode suites, frozen fixtures | **Not needed.** The existing Vitest-based evals already cover it; adding Promptfoo would duplicate them |
| Error tracker (e.g. Sentry) | No | **Worth considering** (needs approval): 116 `console` calls and no alerting were found in this pass |
| `@vitest/coverage-v8` | **Yes, installed since the first pass** | In use; this pass measured all of `src` with it |
| knip / ts-prune (dead code) | dependency-cruiser orphans cover most of it | Optional |

---

## 13. Audit limitations

- **Scope.** This is static analysis of `src/` at commit `6016d885`, using the same scripts and module definition as the first pass, so the numbers compare directly. It is not a line-by-line review:
  - the SQL functions (196 migrations) were sampled;
  - routes were checked through the route-access inventory test and by reading the routes that changed.
- **Not run:**
  - the e2e and Playwright suites;
  - the live-model suites;
  - load or fault-injection tests.

  `next build` ran as part of the `yarn build` before this pass's push, not as a separate audit step.
- **Production access** was read-only and covered only database metadata:
  - `privilege_drift()`;
  - `pg_class.relrowsecurity`;
  - `has_function_privilege` with the extension owner of each function.

  No business rows were read, and nothing was written.
- **Complexity** is an AST branch count, not a certified metric. The splits in P2-2 lowered the complexity of the named functions; the total across their steps is not smaller.
- **This pass partly grades its own work.** Most of the changes it measures were made in the same session as the first pass. The numbers come from scripts that are unchanged since the first pass, but the scores are judgment and should be read with that in mind.

---

## Final questions

**How mature is Agjenti.app from an engineering perspective?**
- It is a careful single-team product. Its runtime safety engineering is mature.
- Its structural engineering has caught up noticeably in one day of focused work:
  - base modules are enforced;
  - every baseline only shrinks;
  - the suite is green and gates the deploy;
  - coverage is measured.
- It is still behind on CI, domain boundaries and observability.

**Is its architecture suitable for long-term development?**
Yes. The base layer is now protected by rules, and the coordinator has an extension point. The domain cluster (30 modules) and tenancy by convention are the two things that will still make growth more expensive.

**Is the Agent Core genuinely modular and extensible?**
More than before:
- **New request types** plug in as `TurnDomain`s, and the last feature did not touch the coordinator.
- **Model calls are not modular yet.** The agent's own interpret and respond calls still use the SDK directly.
- **Context sources** other than the domains are still assembled inline.

**The three most important architectural weaknesses now:**
1. **Tenant isolation by per-query discipline** in 247 service-role files, with no tenant-scoped data layer.
2. **The domain cluster:**
   - 30 lib modules in one runtime SCC;
   - a 22-file type cycle that keeps every core change visible to ~65% of the code;
   - median exposure 0.91.
3. **A partial model port:** 26 files, including the customer agent's core calls, still depend on the OpenAI SDK directly. There is also no correlation id across the pipeline.

**The three strongest architectural decisions:**
1. The model only *observes*: Zod-validated observations with verbatim evidence; deterministic transitions; identities, policies and approvals owned by the server.
2. Durable, idempotent effects: SQL leases, revision checkpoints, reconciliation, and no retry of uncertain effects.
3. Architecture rules that gate the build with baselines that only shrink, together with capability, route-access and privilege-drift checks. Improvements stay, and regressions fail.

**Is a major architectural redesign justified?**
No. That was the answer at the first pass, and this pass shows why. The largest structural problems shrank substantially through small, test-first changes, with no redesign.

**What would become problematic at 10× scale?**
- **Tenancy:** per-query tenant filters across many more files and developers.
- **Code changes:** the ~65% type-level change radius.
- **Turn processing:** 38-second synchronous turns inside the web process.
- **Diagnosis:** incidents without correlation ids.
- **Provider risk:** a provider outage or model switch while 26 files bypass the port.

**What should be improved before introducing additional features?**
1. CI before merge (P1-6).
2. The customer agent's model calls through the port (P1-3).
3. Breaking the type cycle (P2-10).
4. Removing the unused dependency (P2-13).

A new kind of customer request should be a `TurnDomain`. A new business capability should be one entry in the registry.

**How far is it from a production-grade, enterprise-quality AI platform?**
It is production-grade for its current scale. For enterprise quality it still lacks:
- CI-gated merges with e2e;
- an audited tenant data layer or RLS-backed reads;
- domain boundaries with public entry points;
- a complete provider abstraction with fallback;
- structured telemetry with correlation ids and alerting;
- documented SLOs.

The estimate drops from 3–5 to roughly **2–4 engineer-months**, still incremental.
