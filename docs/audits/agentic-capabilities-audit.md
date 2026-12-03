# Agjenti.app: audit of next-generation agentic capabilities

Date: 2026-12-03. Commit: `9664f6ae`. Type: research and proposal only. No code was changed and nothing was installed.
Companion reports: `docs/audits/architecture-audit.md` (the structural audit, P0–P3) and `src/lib/agent-report/capabilities.ts` (capabilities by module).

## 0. Summary for decision

1. **The Agent Core already follows the most important pattern in current guidance.** The model only observes. Each fact needs a quote from the customer's message and is validated with Zod. The server owns the state machine, tool policy, approvals, leases, checkpoints and effect reconciliation. Anthropic and OpenAI now describe this split between the model and a deterministic harness as the job of the harness. Do not replace it with a generic agent framework: no evidence supports that, and the core's guarantees would be lost.
2. **The largest real gaps are evaluation and observability, not new agent features.** About 20 real-model suites exist, but they are opt-in, they run by hand and nothing aggregates their results. Nothing scores production conversations, and no correlation ID follows a message end to end. Without a benchmark, none of the other 12 capabilities can be shown to help. **First priority: an Intelligence Benchmark built from what already exists.**
3. **Already present under other names, worth extending:** Dreams-like consolidation (conversation training, knowledge requests, source refresh, all approved by the owner), progressive disclosure (`TurnDomain`, modules and the automatic process), durable execution (`claim_*` queues, leases, checkpoints, outbox) and generative UI (validated `blocks`, previews with before and after, action plans).
4. **Genuinely missing, with customer value:** customer follow-up within the channel's rules ("the Agent never comes back to the customer"), an independent grader for live replies, image understanding in live channels, and long-term customer memory beyond contact fields.
5. **Mostly complexity at this stage:** a general multi-agent orchestrator, exposing an MCP client to tenants, and adopting vendor-hosted Managed Agents, Dreams or Outcomes. The stack is OpenAI, and tenant data and approval rules would leave our boundary. Adopt the patterns; don't adopt the hosted services.

## 1. Method and evidence

- Code read: `src/lib/orchestration/*` (run-turn, transition, contracts, persistence, turn-domains, automatic-process, interpret, respond, knowledge-gap), `src/lib/ai/*` (model port, roles, usage), `src/lib/capabilities/registry.ts`, `src/lib/registry/business-capabilities.ts`, `src/lib/business-assistant/*` (blocks, action-plan, attention, briefing), `src/lib/conversation-training/*`, `src/lib/knowledge/*`, `src/lib/conversations/profile.ts`, `src/lib/tracking/*`, the queues in `supabase/migrations` and the real-model suites (`e2e/*-model.test.ts`, `e2e/episode-suite.test.ts`, `src/lib/**/*.live.test.ts`).
- Existing self-assessments used as input, not as proof: `agent-report/architecture.ts` and `agent-report/capabilities.ts`.
- No production data was queried for this audit. Where a value needs production numbers (the cached-token share, turn latency, grader agreement), the roadmap says what to measure. No figure is invented.

### External references (read 2026-12-03)

| # | Source | What it contributes |
|---|---|---|
| A1 | Anthropic, *Building effective agents* (Dec 2024) | Workflows vs agents; start simple; evaluator–optimizer |
| A2 | Anthropic, [*Effective context engineering for AI agents*](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) (Sep 2025) | Smallest set of high-signal tokens; just-in-time retrieval; compaction; note-taking; sub-agents that return condensed results |
| A3 | Anthropic, [*Equipping agents for the real world with Agent Skills*](https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills) (Oct 2025; open standard Dec 2025) | Three-level progressive disclosure: metadata, then the body, then bundled files |
| A4 | Anthropic, [*Effective harnesses for long-running agents*](https://anthropic.com/engineering/effective-harnesses-for-long-running-agents) and [*Harness design for long-running apps*](https://anthropic.com/engineering/harness-design-long-running-apps) | Progress artifacts across sessions; planner, generator and evaluator; agents skew positive when grading their own work; retest harness assumptions as models improve |
| A5 | Anthropic, [*Writing effective tools for agents*](https://anthropic.com/engineering/writing-tools-for-agents) (Sep 2025) | Few, namespaced tools; meaningful, token-efficient results; evaluate tools with agents |
| A6 | Anthropic, [*How we built our multi-agent research system*](https://www.anthropic.com/engineering/multi-agent-research-system) (Jun 2025) | Orchestrator and workers gain +90.2% on research evals but use about 15× the tokens of chat; it suits breadth-first, parallel work |
| A7 | Anthropic, [*Demystifying evals for AI agents*](https://anthropic.com/engineering/demystifying-evals-for-ai-agents) (Jan 2026) | An eval harness is separate from the agent harness; it evaluates the model and harness together |
| A8 | Anthropic, [*The components of agent memory*](https://www.anthropic.com/engineering/components-of-agent-memory) (Nov 6, 2026) | Four layers: transcripts, notes, representations such as wikis, and injected context. Dreaming is offline consolidation. On CL-Bench, Opus 5.5 scored 0.655 stateless vs 0.838 with a memory store. A wiki rose from 13% to 48% of graded criteria over 128 sessions |
| A9 | Claude Platform docs, [Dreams](https://platform.claude.com/docs/en/managed-agents/dreams) | Research preview. Reads a memory store plus 1–100 sessions and writes a *new* store; the input store is never modified. Review happens before the new store is attached. Not eligible for ZDR |
| A10 | Claude Platform docs, [Define outcomes](https://platform.claude.com/docs/en/managed-agents/define-outcomes) | Beta. A grader in a separate context scores against a markdown rubric item by item. Results: satisfied, needs_revision or max_iterations_reached. `max_iterations` defaults to 3 (max 20) |
| A11 | MCP, [2026-07-28 specification](https://blog.modelcontextprotocol.io/posts/2026-07-28/) | Stateless core. MRTR replaces server-initiated elicitation and sampling. Tasks moved to the `io.modelcontextprotocol/tasks` extension (poll `tasks/get`). Credentials are bound to the issuing server. DCR is deprecated in favor of CIMD |
| A12 | MCP, [SEPs index](https://modelcontextprotocol.io/seps) and [ext-skills](https://github.com/modelcontextprotocol/ext-skills) | The Skills-over-MCP extension is Beta; the specification post does not list it among core extensions |
| A13 | MCP, [MCP Apps](https://blog.modelcontextprotocol.io/posts/2026-01-26-mcp-apps/) (Jan 2026, SEP-1865) | `ui://` resources rendered in sandboxed iframes over JSON-RPC; standardizes OpenAI Apps SDK patterns |
| O1 | OpenAI, [Trace grading](https://developers.openai.com/api/docs/guides/trace-grading) and [Agents SDK: integrations and observability](https://developers.openai.com/api/docs/guides/agents/integrations-observability) | Grade the end-to-end trace, not only the output; spans for model calls, tools and guardrails |
| O2 | OpenAI, [Compaction](https://developers.openai.com/api/docs/guides/compaction), [Background mode](https://developers.openai.com/api/docs/guides/background) | Server-side compaction works with `store=false`. Background mode stores data temporarily *even under ZDR* |
| O3 | OpenAI, *A practical guide to building agents* (2025) | Start with a single agent; add guardrails and human intervention; split into multiple agents only when the logic or tool overload requires it |

Secondary sources (blogs) were used only to find the primary pages above. Unverified claims from them, such as Harvey's "6×" or the GA dates, are not used.

## 2. What the architecture already guarantees (preserve)

| Guarantee | Where | Why it matters for every recommendation below |
|---|---|---|
| The model observes and the server decides; each fact carries evidence | `orchestration/contracts.ts` (`Observation`, `Fact.evidence`), `transition.ts`, `observation-contract.ts` | Any new "intelligence" must produce *observations*, never effects |
| Tool policy per tool and version (`effect`, `approval`, `allowed` by module) | `ToolPolicy`, `TurnDomain.tools()` | Progressive disclosure and MCP tools must enter through this, not around it |
| Lease, revisioned checkpoint, outbox, effect reconciliation (`reconcile`) and no unsafe retry | `run-turn.ts`, `persistence.ts`, `claim_*` SQL | This is durable execution: extend it, don't replace it with Temporal or similar |
| A single model port with strict schema, no hidden retries, typed failures and metering | `ai/model.ts` (26 files still bypass it: architecture P1-3) | The benchmark, grader and memory jobs all need this port |
| A capability registry plus tracking that is checked by a coverage test | `registry/business-capabilities.ts`, `capabilities/registry.ts`, `tracking/*` | Each new capability is registered and tracked, as AGENTS.md requires |
| Learning only through owner approval | conversation-training `apply.ts`, knowledge proposals, `knowledge_requests` | The consolidation pattern exists; keep human review as the gate |
| No phrase lists for meaning (AGENTS.md) | Semantic fixtures in tests only (`src/test/semantic-fixtures.setup.ts`) | A grader or memory consolidator must also be semantic and structured |

## 3. Capability matrix

Legend: **Exists** / **Partial** / **Missing**. Value, intelligence gain and complexity are rated H, M or L. "Bench" is how the Intelligence Benchmark (§5) would measure it.

| # | Capability | State | Customer value | Intelligence gain | Complexity | Recommendation |
|---|---|---|---|---|---|---|
| 1 | Agent harness architecture | **Exists**, strong | H (already delivered) | — | — | Keep. Finish the model port (P1-3) and correlation ID (P3-1) |
| 2 | Skills and progressive disclosure | **Partial** (server-side) | M | M | M | Extend `TurnDomain` with on-demand context; no file-based skills |
| 3 | Dynamic context engineering | **Partial** | H | H | M | Context budget per turn, ordering for the cache, condensed history |
| 4 | Memory consolidation ("dreams") | **Partial** (business level) | H | H | M | Extend training and knowledge requests into a scheduled, reviewed consolidation job |
| 5 | Durable agent execution | **Exists** for effects; **Partial** for the turn | M | L | M | Move the turn out of the web process onto the existing queue |
| 6 | Long-running tasks and checkpointing | **Exists** (training, discovery, live sources) | M | L | L | Standardize progress and resume contract; no new engine |
| 7 | Outcome-based agents and independent evaluation | **Missing** at runtime; **Partial** in tests | H | H | M | Offline grader first, then a sampled live grader; never a gate on effects |
| 8 | Proactive intelligence | **Partial** (owner side only) | H | M | M–H | Customer follow-up inside channel windows, owner approved |
| 9 | MCP client and server | **Missing** | L–M now | L | H | Defer the client. Consider a read-only owner MCP server later |
| 10 | MCP Tasks, elicitation and skills | **Missing** (the concepts exist internally) | L | L | H | Map internal concepts to MCP only if #9 goes ahead |
| 11 | Generative UI and human–agent collaboration | **Exists**, good | M | L | L–M | Extend blocks to customer-agent outcomes (Inbox, Kreu); keep "display only" |
| 12 | Multi-agent orchestration | **Partial** (role split) | L | L–M | H | Don't build an orchestrator. Allow bounded parallel sub-reads only where a benchmark proves it |
| 13 | Intelligence benchmark and continuous eval | **Partial** (suites exist, no aggregation) | H (indirect) | H (enabler) | M | **Do first.** Unify suites, persist scores, run nightly, add a production sample |

## 4. Capability by capability

### 4.1 Agent harness architecture: exists, keep

- **Exists.** `runProcessTurn` gives one protocol for isolated and live turns. It recovers persisted work *before* interpreting again, reconciles running or unknown effects within a deadline, keeps `pendingTurn` with an event digest, and allows a bounded second reading (`reread`) that can only add facts. `TurnDomain` keeps the coordinator ignorant of orders and bookings. The automatic process is generated from business settings, so new behavior is a setting rather than a node the owner must draw (AGENTS.md).
- **Partial.** `interpret.ts` and `respond.ts`, the Agent's own model calls, still call OpenAI directly (architecture P1-3). `processConversation` still has complexity 133, and grounding, catalog, campaigns and prospects are gathered inside the coordinator. Turns run synchronously in the web process for up to about 38 s.
- **Missing.** An end-to-end trace (webhook → queue → interpret → transition → respond → send) under one ID.
- **Extend?** Yes, and this is the base for every item below. A4 advises retesting harness assumptions as models improve. An example here is `reread`: the benchmark should show whether the second reading still earns its latency.
- **Value / intelligence.** No direct user feature. It is the prerequisite for measuring and changing anything else safely.
- **Reliability, latency, cost.** Moving the two calls onto the port gives uniform timeouts and metering for the main path, with neutral cost.
- **Security.** Already strong: live mode requires a lease, and the isolated client is a proxy for tests. Nothing to loosen.
- **Complexity.** Low to medium; P1-3 and P3-1 are already planned.
- **Bench.** Turn success rate, p50 and p95 latency per stage, and unknown-effect rate from traces.

### 4.2 Agent Skills and progressive disclosure: partial, extend server-side

- **Exists.** This is progressive disclosure decided by the server rather than the model. A domain contributes tools only when the business's modules allow them (`allows(modules, …)`) and the definitions use them (`usesTool`). The automatic process offers only *ready* capabilities (`automaticReadiness`, with reasons). Prompts are separate files per role (`prompts/agjenti-i-klienteve`, `asistenti`, …).
- **Partial.** Domain *context* is loaded eagerly. Grounding reads knowledge, products and services for every turn (`conversation.ts:144`), ranked and then limited. Nothing equivalent to "load a skill body only when relevant" (A3, level 2) exists for, say, booking rules on a turn that is about delivery.
- **Missing.** File-based skills (SKILL.md) for the customer agent. **Not recommended.** A3 skills assume a model with filesystem or code execution that decides what to read. Here the server must decide what a tenant's agent may see, and a skill authored by a tenant is a prompt-injection surface (A3 itself warns to install skills only from trusted sources).
- **Extend?** Yes. Give each `TurnDomain` a *summary* (level 1: one line describing what it can do, always present) and a *detail* loader (level 2: rules, fields, policies), called only when the first interpretation names that domain or when a process instance of that domain is active. This is the same two-pass pattern that `reread` already uses.
- **Value / intelligence.** Medium. Fewer distracting tokens is A2's "context rot" argument, and it matters more as businesses enable more modules.
- **Reliability, latency, cost.** Fewer input tokens on most turns. It risks a second call, so the design must reuse the existing single interpretation and must not add a routing call.
- **Security.** Neutral to positive: the server still decides what is loadable per tenant.
- **Complexity.** Medium. It touches `TurnDomain`, `interpret` and the context assembly.
- **Bench.** Accuracy at the same or better level with fewer input tokens per turn. Run the episode suite with eager vs on-demand context.

### 4.3 Dynamic context engineering: partial, high value

- **Exists.** Ranked grounding before limiting (`processGroundingContext`). Server-verified live facts with `[[fact:…]]`/`[[calc:…]]` placeholders filled by the server (the model never writes the number). Short codes (`p1`, `w1`) mapped by the server to IDs; this fixed a one-in-three confirmation failure (capabilities report, Nov 28). Training examples are dropped, not failed, when unresolvable. `cached_tokens` has been metered since Dec 2.
- **Partial.** In `interpret.ts` the customer message comes *before* the business context, so only the instructions form a shared cacheable prefix (memory note `cached-tokens`). History is passed as `HistoryEntry[]` without compaction or a budget. "Several agents gather context each in their own way" (architecture audit, Agent Core).
- **Missing.** A per-turn **context budget** with an explicit manifest (which sources, how many tokens, and why). Also missing: a single shared context assembler for the customer agent, the Assistant and the reply suggestion.
- **Extend?** Yes:
  1. A context manifest recorded in the trace: source → tokens → included or truncated. This makes A2's "smallest high-signal set" measurable.
  2. Order stable content first (instructions, then business context, then history, then message) once the cached-token share has a few days of data. **Measure first**, per the memory note.
  3. Condense history beyond N turns into a server-held summary of *facts already in the snapshot* plus the last k messages. The snapshot already holds the authoritative facts, so condensing can be lossless for state. OpenAI server-side compaction (O2) works with `store=false`, but it is opaque (an encrypted item) and cannot be audited, so prefer our own condensation.
- **Value / intelligence.** High. Long chats and large catalogs are where the live failures happened: repeated price lines, ISO dates.
- **Reliability, latency, cost.** Likely lower cost from more cache hits and fewer tokens. Condensation risks losing nuance: benchmark it.
- **Security.** Context is already tenant-scoped. Keep the manifest free of message text, since logs must not hold customer text (P2-5).
- **Complexity.** Medium.
- **Bench.** Cached-token share, input tokens per turn, and accuracy on long-conversation episodes (≥ 15 turns) vs short ones.

### 4.4 Memory consolidation and Dreams-like mechanisms: partial, extend

- **Exists, at business level.** This is already a "dream" loop with a human gate:
  - **Conversation training:** `threadsToAnalyse` → `extractBatch` (4 in parallel, checkpointed) → `consolidate` (the AI only groups IDs and writes no data) → suggestions → owner applies them via `applySuggestion` through the existing writers, with revisions.
  - **Knowledge requests:** a gap becomes `knowledge_requests`, the owner answers with scope business, customer or dismiss, and the customer is resumed.
  - **Source refresh:** a weekly comparison proposes new, changed and stale knowledge. Live sources are verified against the page.
  - This matches A8's layers: transcripts → notes (suggestions) → representation (knowledge entries) → injected context (grounding). It also matches A9's key safety property, because consolidation writes a *new* proposal and never edits the live store directly.
- **Partial, at customer level.** `conversation_profiles` keeps only validated contact fields: name, phone, email, city, address.
- **Missing.**
  - Durable customer memory beyond contacts, such as preferences, past orders as context, or "asked about size M last week".
  - Consolidation of *agent* lessons: what the agent got wrong and how the owner corrected it.
  - Merging duplicates or contradictions across knowledge entries on a schedule. Today the source refresh does part of this, and the capabilities report notes that merging loses original evidence.
- **Extend?** Yes, with two jobs on the existing `claim_*` pattern:
  1. **Business consolidation (weekly).** Inputs: knowledge entries, closed knowledge requests, owner takeovers (staff replies after the agent stopped), and grader failures (§4.7). Output: *proposals* in the existing review flow (merge, replace or new), each with evidence references. Do not use vendor Dreams: it is a Claude-only research preview, not eligible for ZDR, while our stack is OpenAI and approval must stay in our own review UI.
  2. **Customer memory (per conversation close).** A structured `customer_notes` table keyed by business and customer. Each note has evidence (message ID and quote) and an expiry, and is shown to staff in the Inbox. Notes are injected only for the same business, and only facts with evidence are kept. This would be a new tenant-scoped table with RLS.
- **Value / intelligence.** High. A8's CL-Bench gain (0.655 → 0.838 for the same model) is the strongest published evidence for any capability in this list. Applied here: fewer repeated questions, and knowledge that stops drifting.
- **Reliability, latency, cost.** These are offline jobs, so no turn latency. Cost is bounded by batch size, as training already does.
- **Security.** Customer memory is personal data: it needs retention and deletion. Include it in the existing account and customer deletion flow (`cron/account-deletions`) and in data export. It must never be shared across businesses, even for the same person.
- **Complexity.** Medium. The business job reuses training and review. Customer memory needs a migration, RLS, deletion and UI.
- **Bench.** Same episodes with and without memory: repeated-question rate and facts correct. Proposal acceptance rate by the owner is the signal of the consolidator's precision.

### 4.5 Durable agent execution: exists for effects, partial for the turn

- **Exists.** `claim_workflow_inbound`/`_batch`/`_transport` and 12 other `claim_*` queues with `skip locked`, leases and expiry. A revisioned checkpoint is committed in the same transaction as dispatch claims and effect receipts. An outbox sends only after a durable receipt. Unknown effects are reconciled before reinterpreting. These are the same properties that durable-execution engines (Temporal, Restate, or OpenAI's Temporal integration) sell: idempotent steps, resumable state and exactly-once effects through receipts.
- **Partial.** The turn itself runs inside the web request for up to about 38 s (architecture audit, "Scaling"). A crash mid-turn is recovered by the lease and checkpoint, but at the cost of web capacity.
- **Missing.** Nothing critical.
- **Extend?** Yes: run turns in a dedicated worker process consuming the same queue. **Don't adopt Temporal or similar.** It would duplicate the checkpoint store and create two sources of truth (AGENTS.md), with no failure mode we have that it would fix. OpenAI background mode (O2) stores data temporarily even under ZDR and adds polling: no benefit here.
- **Value.** Medium. Webhook acknowledgements get faster and burst handling improves.
- **Complexity.** Medium. It is a deploy change plus a worker entry point; the logic is unchanged.
- **Bench.** Queue latency p95 and lease-expiry or retry counts from `system-events`.

### 4.6 Long-running tasks and checkpointing: exists, standardize

- **Exists.** Conversation training (`AnalysisCheckpoint`, partial batches retried), business discovery, catalog indexing, prospect scans and live-source reads, each with its own claim, checkpoint and tracking.
- **Partial.** Every job defines its own progress shape, so the owner sees progress differently in each place. A4's lesson, that a progress artifact lets a fresh worker continue, is already applied but not uniformly.
- **Extend?** Light: a shared `JobProgress` contract (phase, done/total, last error code, resumable) that the Assistant and Kreu read uniformly. No new engine.
- **Value / complexity.** Medium value for owner trust, low complexity.
- **Bench.** Not about intelligence: track job completion rate and stuck jobs (already in Health).

### 4.7 Outcome-based agents and independent evaluation: missing at runtime, high value

- **Exists.** Deterministic validators are a *stronger* evaluation than a grader for anything checkable: Zod contracts, evidence quoted from the message, ID verification, and `settleKnowledgeGap` refusing an empty reply. The opt-in real-model suites compare against expected outcomes.
- **Missing.** An independent judgement of *reply quality* that the validators cannot check: did the reply answer the question, contradict a source, invent a price, or keep the tone the owner trained? A4 and A10 both state that agents skew positive when grading their own work, and a separate context fixes this.
- **Design, extending existing parts.**
  1. A **rubric per business**, generated from its configuration: modules, behavior settings, tone from the training style, and the missing-knowledge mode. Criteria must be checkable yes/no with evidence (A10 practice). Examples: "every price stated appears in grounding or liveFacts" and "doesn't ask again for a field already in the profile".
  2. A **grader** on the model port under the `utility` role, with its own context (no reply instructions). Its output is a Zod verdict: per criterion, pass, fail or unclear, with evidence quotes from the reply and the sources.
  3. **Offline first**, in the benchmark (§5). Then a **sampled production run** after sending: an observation recorded in tracking, shown in Health, and feeding §4.4 consolidation.
  4. **Never** a synchronous gate on customer effects and never an authorization (AGENTS.md: model output is not authorization). A pre-send "revise once" loop (A10 `needs_revision`) is possible later only for no-effect replies, and only if the benchmark shows a gain larger than the added latency.
- **Value / intelligence.** High. It surfaces live failures that are discovered by hand today, such as "the reply repeated the price" (Nov 28).
- **Reliability, latency, cost.** Offline and sampled, so no turn latency. Cost is bounded by the sample rate.
- **Security.** The grader reads one business's sources and one reply. Store verdicts and evidence by reference, and keep customer text out of logs.
- **Complexity.** Medium.
- **Bench.** Grader agreement with human labels (Cohen's κ) on a labelled set *before* trusting it. Then: pass rate per criterion over time and per model.

### 4.8 Proactive intelligence: partial (owner side only)

- **Exists.** For the owner: the attention monitor (observations only, never an executor), the daily briefing, knowledge-gap notices with 24 h deadlines, and lead-without-reply notices. For the customer: booking reminders (`cron/booking-reminders`) and campaigns, which only the owner confirms (`manualByDesign`).
- **Missing.** This is the single largest customer-value gap in the capabilities report: "the Agent doesn't come back to the customer" when an order or booking is abandoned. Also missing: replies to comments on posts, and out-of-hours expectation messages.
- **Design.**
  - An abandoned process instance (`waiting_input` older than X) becomes a **follow-up candidate** with a reason code.
  - The server checks the channel window deterministically: Meta's 24 h standard window, plus the platform's tags or templates outside it. It also checks the owner's setting and frequency caps.
  - The model only drafts the message, from the snapshot. The send uses the existing outbox.
  - Default: propose to the owner. The owner can then enable automatic follow-up as a business setting, not as a workflow node (AGENTS.md).
- **Value.** High: directly recovers revenue.
- **Intelligence gain.** Medium.
- **Risk.** Channel policy and spam perception. Caps and windows must be code, not prompt.
- **Security.** A per-business setting; no cross-tenant signal.
- **Complexity.** Medium to high, because of channel policy, templates for WhatsApp and the owner setting UI.
- **Bench.** Offline: draft quality via the grader rubric. Production: recovery rate (follow-ups → completed orders) vs a holdout, plus opt-out and block rates.

### 4.9 MCP client and server: missing, mostly defer

- **Client (agents calling tenant-configured MCP servers).** This would let any business plug external tools into a customer-facing agent. Current blockers:
  - Tenant isolation of credentials. A11 now binds credentials to the issuing server, but storage and rotation are ours.
  - Prompt injection from tool results, in a customer-facing agent.
  - Effects that bypass `ToolPolicy`, approvals and `reconcile`.
  - The spec moved to a stateless core with MRTR only in July 2026, so the ecosystem is in transition.

  Integrations today are a few known providers (Meta, Google, POK), each with real reconciliation. **Recommendation:** no client now. If one is needed later, every MCP tool must be wrapped as a `ToolPolicy` with `effect`, `approval`, version and a reconcile adapter, and treated as untrusted output.
- **Server (exposing Agjenti to the owner's own AI clients).** A read-only server (orders, bookings, inbox summaries, briefing) is plausible owner value, and low risk if it reuses the existing operation layer and the user's JWT and RLS. Write operations would go through the same `prepareOperation` → preview → confirm path, which maps naturally to MRTR or elicitation. **Value is speculative until owners ask.** Park it as P3 and validate demand first.
- **Complexity.** High, because of OAuth (CIMD per A11), audits and per-tenant scopes.

### 4.10 MCP Tasks, elicitation and skills: missing (concepts exist)

- The concepts already exist internally: `claim_*` jobs ≈ Tasks (poll a status), the Assistant's preview and confirm ≈ elicitation, and modules and domains ≈ skills.
- These only become relevant if §4.9's server goes ahead. Then: Tasks (`tasks/get` polling) for training and discovery, MRTR input requests for confirmations, and no Skills-over-MCP (Beta, A12).
- **No standalone value; don't build ahead of §4.9.**

### 4.11 Generative UI and human–agent collaboration: exists, extend modestly

- **Exists, and matches the A13 and Apps SDK principles.**
  - `blocks.ts`: metrics, tables and charts are built by the server from data it read. The model never writes numbers, names or prices. Blocks are validated on store *and* on display. Display never authorizes.
  - The Assistant shows previews with before and after, and `ActionPlan` with registry-assessed readiness.
  - Reply suggestions in the Inbox open a prefilled form; the owner sends.
  - The staff takeover stops the agent.
- **Partial.** Reply suggestions exist only on web (not native) and are not yet tested live. Customer-agent outcomes (orders left midway, unanswered messages) aren't visible to the owner (capabilities report, "the owner doesn't see the Agent's success").
- **Extend?** Yes, by adding block types fed by tracking and grader data: an "Agent outcome" card in Kreu and the Inbox. Don't add MCP Apps iframes: the app is first-party and doesn't need a sandboxed third-party UI.
- **Value.** Medium to high for owner trust. **Complexity.** Low to medium.
- **Bench.** Not about intelligence. Track the suggestion acceptance and edit rate as a quality signal.

### 4.12 Multi-agent orchestration: partial (role split), don't expand

- **Exists.** Separate roles (`customer`, `assistant`, `utility`) and separate prompts. Parallel batches in training (4 in parallel) and discovery. Isolated test turns.
- **Assessment.** A6's gain comes from breadth-first research with parallel sub-searches, at about 15× the tokens. A customer turn is the opposite: short, sequential and latency-bound, with one authoritative state. O3 advises splitting agents only when the logic or tools overload one agent, and the `TurnDomain` design already solves that without extra model calls.
- **Where it could help.** Offline only: business discovery (many sources), consolidation (§4.4) and the grader (§4.7, which *is* an independent agent). These already use bounded fan-out.
- **Recommendation.** No orchestrator, no agent-to-agent protocol, no handoffs between LLM agents in the customer path. **This item mostly adds complexity.**
- **Bench.** If ever proposed: a benchmark run must show a gain larger than the cost and latency increase.

### 4.13 Intelligence benchmark and continuous evaluation: partial, do first

- **Exists, and is more than it looks.**
  - `e2e/episode-suite.test.ts`: 6 configurations × 4 languages (sq, en, it, tr) × 3 repetitions = 72 real-model episodes in the test runtime.
  - `semantic-model`, `process-model`, `configuration-model`, `workflow-authoring-model`, `customer-journey-model` and `response-consistency`.
  - 7 `*.live.test.ts` suites: missing knowledge, live values, catalog retrieval, reply suggestion, instruction facts, product questions and live sources.
  - Semantic fixtures, labelled per test, keep unit tests free of phrase logic.
  - Cost per business and cached tokens are metered.
- **Missing.**
  - A **single runner** with a stored scorecard (model, prompt hash, commit, per-suite pass rate, tokens, latency).
  - **Scheduled runs**, which today happen only by hand and with no CI (P1-6).
  - **Trend and regression comparison.**
  - **Production sampling** graded by §4.7.
  - **Coverage of the AGENTS.md test categories as a matrix:** paraphrases, languages, negations, intermediate questions, ambiguous references and expired proposals.
- **Design (extend, don't rebuild).**
  1. `benchmark/` runner over the existing suites. Each case records the suite, scenario, language, category from the AGENTS.md list, expected outcome and repetitions.
  2. Results go to a platform-only table, `intelligence_runs` (no tenant data; synthetic businesses), shown in Platform Admin → Agent Health as a new tab next to Architecture and Capabilities.
  3. Run nightly against the configured models, and on demand before changing a model, prompt or context. Gate a model or prompt change on no regression beyond tolerance (with N repetitions, report a confidence interval, not a single run).
  4. A production slice: grader verdicts on sampled live turns (§4.7), aggregated per business only for that business's own Health view.
- **Value / intelligence.** It enables every claim in this document. It also directly serves the owner's "reliability first" preference, by fixing verified failures instead of features judged by a model.
- **Cost.** 72 episodes × a few calls nightly is modest and is metered under a platform business ID.
- **Security.** Synthetic tenants only. Production sampling stays per tenant.
- **Complexity.** Medium.

## 5. How each improvement is measured

| Metric (benchmark) | Source | Capabilities it judges |
|---|---|---|
| Episode success rate by language and category | Episode suite, extended | 2, 3, 4, 12 |
| Effect correctness (confirmed = intended, no extra effect) | Episode suite and test-mode adapters | 1, 5 |
| Grader pass rate per rubric criterion; κ vs human labels | §4.7 | 3, 4, 7, 8 |
| Input tokens per turn; cached share; cost per successful episode | `ai_usage_daily` | 2, 3 |
| p50 and p95 turn latency per stage | Correlation trace (P3-1) | 1, 2, 3, 5 |
| Repeated-question rate; facts recalled across sessions | Memory episodes | 4 |
| Owner acceptance rate of proposals (knowledge, consolidation, suggestions) | Existing review flows | 4, 11 |
| Follow-up recovery vs holdout; opt-out rate | Tracking | 8 |

Rule: a capability ships only with a benchmark delta in the scorecard. A failed or flat result is recorded, and the change is reverted or kept off.

## 6. Prioritized roadmap

Each phase is independent and small enough to review. None replaces the Agent Core.

| Prio | Item | Builds on | Effort | Acceptance |
|---|---|---|---|---|
| **P0** | Intelligence Benchmark v1: unified runner, scorecard table, Health tab, nightly run | Existing suites, model port, tracking | 4–6 days | 72-episode suite plus live suites produce a stored, comparable scorecard; a deliberate prompt regression is detected |
| **P0** | Finish the model port for `interpret.ts` and `respond.ts`; correlation ID | Architecture P1-3, P3-1 | 3–4 days | All Agent calls metered with role and timing; one ID from webhook to send |
| **P1** | Independent grader, offline, then sampled live | Model port, benchmark | 4–5 days | κ ≥ 0.6 vs ~100 human labels before going live; verdicts in Health |
| **P1** | Context manifest, ordering and condensation | Grounding, `cached_tokens` | 3–5 days | Equal or better episode score with fewer input tokens and a higher cached share |
| **P1** | Customer follow-up for abandoned orders and bookings (owner-proposed first) | Process instances, outbox, settings | 6–8 days | Channel window enforced in code; recovery measured vs holdout |
| **P2** | Business memory consolidation job (proposals only) | Training, knowledge review, grader | 5–7 days | Acceptance rate ≥ the current training suggestions; evidence kept per proposal |
| **P2** | Customer memory notes (with evidence, expiry, deletion) | `conversation_profiles`, deletion flow | 5–7 days | Repeated-question rate down in memory episodes; deletion covered by tests |
| **P2** | On-demand domain context (level 1 and 2 disclosure in `TurnDomain`) | `TurnDomain`, `reread` | 4–6 days | Equal accuracy, fewer tokens, no extra model call on average |
| **P2** | Turns in a dedicated worker | `claim_workflow_inbound` | 3–4 days | Webhook p95 < 1 s; no change in episode results |
| **P3** | Agent outcome blocks in Kreu and the Inbox; uniform job progress | `blocks.ts`, tracking | 3–4 days | The owner sees completed, abandoned and handed-off counts |
| **P3** | Read-only owner MCP server (only after demand is confirmed) | Operation layer, RLS | 8–12 days | Spec 2026-07-28, CIMD auth, per-business scopes, audit log |
| **Not now** | MCP client for tenants; multi-agent orchestrator; vendor Dreams, Outcomes or Managed Agents; file-based skills for the customer agent | — | — | Revisit only with a concrete need and a benchmark case |

Every item registers its capability and tracking (`tracking/capabilities.ts`, `system-events.ts`) and updates `agent-report/capabilities.ts` in the same change, as AGENTS.md requires.

## 7. Risks and open questions

- **Grader trust.** A model grading another model can share its blind spots. This is mitigated by checkable rubric criteria, separate context and κ vs human labels. The grader never authorizes anything.
- **Personal data in memory.** Customer notes extend what we hold about people. Retention, deletion and export must ship with the feature, not after it.
- **Channel policy.** Proactive messages are bounded by Meta rules that change. Encode them as code with tests, and record the rule version.
- **Benchmark drift.** Synthetic episodes can diverge from real traffic. The production graded sample is the corrective.
- **Phrase heuristics.** None of the proposals introduce phrase lists. The grader, consolidator and follow-up drafter all produce structured, evidence-backed observations validated by the server. This audit did not re-scan the whole codebase for existing heuristics; the last architecture audit covers that.

## 8. Decision needed

Approve the direction (P0 → P1 in order), or choose a subset. Implementation starts only after approval, beginning with Intelligence Benchmark v1.
