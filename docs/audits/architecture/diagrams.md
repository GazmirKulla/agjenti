# Architecture diagrams — Agjenti.app (commit 78e7c89c)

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
  subgraph Entry["Entry points (198 Next.js files)"]
    P["Pages / layouts<br/>src/app/**/page.tsx"]
    A["84 API routes<br/>src/app/api/**/route.ts"]
    W["Webhooks: Meta, POK"]
    C["15 cron routes"]
    MW["middleware.ts"]
  end
  UI["src/components (UI)"]
  subgraph LIB["src/lib — 58 modules, 42 of them in ONE strongly connected component"]
    CORE["Agent Core<br/>conversations · orchestration · agents · workflows · knowledge"]
    BA["Business Assistant<br/>business-assistant · actions/operations"]
    DOM["Domains<br/>products · catalogs · orders · calendar · campaigns · discovery …"]
    INF["Infrastructure<br/>supabase · tenant · ai · tracking · runtime"]
  end
  DB[("Self-hosted Supabase<br/>193 migrations, SQL RPCs, claim_* queues")]
  OAI["OpenAI Responses API"]
  EXT["Meta Graph · WhatsApp · Google Calendar · POK · ZANA"]
  P -->|209| UI
  P -->|283| LIB
  A -->|384| LIB
  UI -->|389| LIB
  W --> A
  C --> A
  CORE <--> DOM
  CORE <--> BA
  BA <--> DOM
  INF -. "back-edges: supabase→runtime, ai→agents,<br/>tenant→ai/businesses, tracking→actions" .-> CORE
  LIB -->|"service-role client, 253 files"| DB
  LIB -->|"35 files call it directly"| OAI
  LIB --> EXT
```

## 2. Functional module dependency graph [static]

See `module-dependencies.svg`. Summary: 121 modules (lib + app + components), 821 module edges. File-level runtime cycles: **0**; module-level strongly connected components: **2** (42 lib modules; 19 UI modules); module pairs that import each other: **64** (56 inside `src/lib`).

## 3. Agent Core dependency graph [static]

See `agent-core-dependencies.svg`. Notable edge counts (production imports):

```mermaid
flowchart LR
  conv[conversations] -- 14 --> orch[orchestration]
  orch -- 6 --> conv
  orch -- 14 --> wf[workflows]
  wf -- 7 --> orch
  agents -- 10 --> conv
  conv -- 18 --> agents
  orch -- 15 --> agents
  agents -- 5 --> orch
  agents -- 8 --> ai
  ai -- 5 --> agents
  wf -- 11 --> cap[capabilities]
  cap -- "5 (type-only)" --> wf
  conv -- 18 --> ig[instagram]
  ig -- 2 --> conv
```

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
  participant Ad as Tool adapters<br/>order · booking · provision
  participant Re as respond.ts<br/>composeProcessReply
  Meta->>Meta: verify x-hub-signature-256
  Meta->>Q: enqueue message (dedupe on external ids)
  Q->>In: claimed batch (lease)
  In->>In: dedupe, connection lookup, customer, voice transcription
  In->>Co: processAgentTurn(params: 38 optional fields)
  Co->>Ctx: load versions, modules, grounding (parallel)
  Co->>RT: runProcessTurn(state, event, env, lease)
  RT->>RT: recover running/unknown effects (reconcile)
  RT->>Int: interpret() → Observation
  Int-->>RT: parseObservation() validated, evidence must be in message
  RT->>Tr: transitionCustomer(state, event, observation)
  Tr-->>RT: Transition (state, notices, prepared actions)
  RT->>RT: commitProcessCheckpoint(expectedRevision) — idempotent replay
  RT->>Ad: executePreparedAction (claim → execute → finish, max 4)
  Co->>Re: composeProcessReply(notices, context)
  Re-->>Co: reply + presented catalog refs
  Co-->>In: AgentTurnResult
  In->>In: deliver, record capability events after commit
```

## 5. Cross-domain coupling [static]

See `cross-domain-bidirectional.svg`. Strongest bidirectional pairs (a→b / b→a imports):

| Pair | a→b | b→a |
|---|---:|---|
| agents ↔ conversations | 10 | 18 |
| orchestration ↔ workflows | 14 | 7 |
| conversations ↔ orchestration | 14 | 6 |
| actions ↔ business-assistant | 6 | 11 |
| actions ↔ products | 6 | 10 |
| capabilities ↔ workflows | 5 (type) | 11 |
| agents ↔ ai | 8 | 5 |
| agents ↔ orchestration | 5 | 15 |
| orchestration ↔ orders | 4 | 8 |
| items ↔ products | 2 | 18 |

## 6. Critical dependency hotspots [static]

See `hotspots.svg` and the tables in the main report.

## 7. Current vs recommended boundaries [proposed]

```mermaid
flowchart TB
  subgraph Current["Current (static)"]
    direction LR
    cInf["infra: supabase · ai · tenant · tracking · runtime"] <--> cDom["42 lib modules, one SCC"]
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
