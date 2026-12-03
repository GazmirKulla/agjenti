# Architecture diagrams — Agjenti.app (commit 6016d885, second pass; first pass 78e7c89c)

Legend for every diagram: **[static]** = drawn from the dependency-cruiser graph (`dependencies.json`); **[inferred runtime]** = read from source code, not visible to static analysis; **[proposed]** = recommendation, does not exist.

Rendered Graphviz files (generated from `metrics.json` / `dependencies.json` by the audit script; `.dot` sources sit beside them):

| File | Kind | Content |
|---|---|---|
| `layers.svg` | static | Layer-to-layer import counts |
| `module-dependencies.svg` | static | `src/lib` modules, edges with ≥ 3 imports; red = pair imports both ways |
| `agent-core-dependencies.svg` | static | Agent Core neighbourhood, all edges, dashed = type-only |
| `cross-domain-bidirectional.svg` | static | Only module pairs that import each other |
| `hotspots.svg` | static | Highest fan-in / fan-out / transitive-impact files |

## 1. High-level application architecture [static counts, inferred grouping]

```mermaid
flowchart TB
  subgraph Entry["Entry points (199 Next.js files)"]
    P["Pages / layouts<br/>src/app/**/page.tsx"]
    A["84 API routes<br/>src/app/api/**/route.ts"]
    W["Webhooks: Meta, POK"]
    C["15 cron routes"]
    MW["middleware.ts"]
  end
  UI["src/components (UI)"]
  subgraph LIB["src/lib — 58 modules, 30 of them in ONE runtime strongly connected component (42 at first pass)"]
    CORE["Agent Core<br/>conversations · orchestration · agents · workflows · knowledge"]
    BA["Business Assistant<br/>business-assistant · actions/operations"]
    DOM["Domains<br/>products · catalogs · orders · calendar · campaigns · discovery …"]
    INF["Infrastructure<br/>supabase · tenant · ai · tracking · runtime"]
  end
  DB[("Self-hosted Supabase<br/>196 migrations, SQL RPCs, claim_* queues")]
  OAI["OpenAI Responses API"]
  EXT["Meta Graph · WhatsApp · Google Calendar · POK · ZANA"]
  P -->|210| UI
  P -->|286| LIB
  A -->|373| LIB
  UI -->|382| LIB
  W --> A
  C --> A
  CORE <--> DOM
  CORE <--> BA
  BA <--> DOM
  INF -. "no runtime back-edges left;<br/>2 type-only: runtime→workflows, tracking→orchestration" .-> CORE
  LIB -->|"service-role client, 247 files (0 in components, 54 in app)"| DB
  LIB -->|"model port lib/ai/model.ts; 26 files still call the SDK directly"| OAI
  LIB --> EXT
```

## 2. Functional module dependency graph [static]

See `module-dependencies.svg`. Summary: 121 modules (lib + app + components), 812 module edges. File-level runtime cycles: **0**. Module-level strongly connected components: **2** — 30 lib modules with runtime imports only (43 when type-only imports count), and 19 UI modules. Module pairs that import each other: **58**, of which **52** at runtime both ways (44 inside `src/lib`); first pass: 64 / 58 / 56 and a 42-module lib component.

## 3. Agent Core dependency graph [static]

See `agent-core-dependencies.svg`. Notable edge counts (production imports):

```mermaid
flowchart LR
  conv[conversations] -- 15 --> orch[orchestration]
  orch -- 10 --> conv
  orch -- 15 --> wf[workflows]
  wf -- 7 --> orch
  agents -- 10 --> conv
  conv -- 11 --> agents
  orch -- 13 --> agents
  agents -- 5 --> orch
  agents -- 7 --> ai
  wf -- 12 --> cap[capabilities]
  cap -- "5 (type-only)" --> wf
  conv -- 18 --> ig[instagram]
  ig -- 2 --> conv
  orch -. "inside the module" .-> dom["turn domains<br/>order · booking · booking change · service · order status · provision<br/>(orchestration/*-domain.ts, listed in domain-list.ts)"]
```

`ai → agents` (5 imports at first pass) is gone: model roles moved into `ai/model-roles.ts`.

## 4. AI message-processing pipeline [inferred runtime]

```mermaid
sequenceDiagram
  autonumber
  participant Meta as Meta webhook<br/>api/webhooks/meta/route.ts
  participant Q as workflow-queue.ts<br/>claim_workflow_transport (SQL lease)
  participant In as handle-inbound.ts<br/>handleInboundMessage
  participant Co as orchestration/conversation.ts<br/>processConversation
  participant Ctx as Context assembly<br/>grounding · catalog retrieval · profile · campaigns · prospect
  participant Int as interpret.ts<br/>OpenAI json_schema strict
  participant RT as run-turn.ts<br/>runProcessTurn
  participant Tr as transition.ts<br/>transitionCustomer (deterministic)
  participant D as Turn domains<br/>domain-list.ts: tools, adapters, context
  participant Re as respond.ts<br/>composeProcessReply
  Meta->>Meta: verify x-hub-signature-256
  Meta->>Q: enqueue message (dedupe on external ids)
  Q->>In: claimed batch (lease)
  In->>In: dedupe, connection lookup, customer, voice transcription
  In->>Co: processAgentTurn(LiveTurnParams | IsolatedTurnParams)
  Co->>D: turnDomains(setup) → tool policies, adapters, pins
  Co->>Ctx: load versions, modules, grounding (parallel)
  Co->>RT: runProcessTurn(state, event, env, lease)
  RT->>RT: recover running/unknown effects (reconcile)
  RT->>Int: interpret() → Observation
  Int-->>RT: parseObservation() validated, evidence must be in message
  RT->>Tr: transitionCustomer(state, event, observation)
  Tr-->>RT: Transition (state, notices, prepared actions)
  RT->>RT: commitProcessCheckpoint(expectedRevision) — idempotent replay
  RT->>D: domain adapters: executePreparedAction (claim → execute → finish, max 4)
  Co->>Re: composeProcessReply(notices, context)
  Re-->>Co: reply + presented catalog refs
  Co-->>In: AgentTurnResult
  In->>In: deliver, record capability events after commit
```

## 5. Cross-domain coupling [static]

See `cross-domain-bidirectional.svg`. Strongest bidirectional pairs (a→b / b→a imports):

| Pair | a→b | b→a | runtime a→b / b→a |
|---|---:|---:|---|
| conversations ↔ orchestration | 15 | 10 | 13 / 4 |
| agents ↔ conversations | 10 | 11 | 7 / 9 |
| orchestration ↔ workflows | 15 | 7 | 8 / 7 |
| orchestration ↔ orders | 6 | 8 | 3 / 5 |
| actions ↔ business-assistant | 6 | 11 | 2 / 9 |
| actions ↔ products | 6 | 10 | 6 / 8 |
| capabilities ↔ workflows | 5 | 12 | 0 / 12 |
| agents ↔ orchestration | 5 | 13 | 4 / 11 |
| business-assistant ↔ products | 8 | 4 | 8 / 1 |
| items ↔ products | 2 | 18 | 2 / 15 |

Gone since the first pass: agents ↔ ai, and every pair with `tenant`, `tracking`, `runtime` or `supabase` on the infrastructure side. `scripts/module-pairs.mjs` (in `yarn deps:check`) fails the build on a new runtime pair; 52 are in its baseline.

## 6. Critical dependency hotspots [static]

See `hotspots.svg` and the tables in the main report.

## 7. Current vs recommended boundaries [proposed]

```mermaid
flowchart TB
  subgraph Current["Current (static, second pass)"]
    direction LR
    cInf["base: supabase · ai · tenant · tracking · runtime · registry<br/>(no runtime imports into domains, gated by base-not-to-domain)"] --> cDom["30 lib modules, one runtime SCC"]
  end
  subgraph Proposed["Proposed — enforced by dependency-cruiser rules, no folder moves needed first"]
    direction TB
    pEntry["app/api · app pages · components"] --> pApp["application services<br/>(conversation turn, assistant request, operations)"]
    pApp --> pDom["domains: products · catalogs · orders · calendar · knowledge · campaigns"]
    pApp --> pCore["agent kernel: orchestration contracts · transition · run-turn"]
    pCore --> pPorts["ports: LLM client · store · tracking sink"]
    pDom --> pPorts
    pPorts --> pInf["infra: supabase · openai · tracking writer"]
  end
```

Rule of the proposal: infrastructure modules have **no** imports into domain modules; domain modules do not import application services; the agent kernel (contracts/transition/run-turn) imports only ports and contracts.
