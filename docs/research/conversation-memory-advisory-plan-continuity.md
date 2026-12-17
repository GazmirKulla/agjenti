# Research item: Conversation Memory & Advisory Plan Continuity

**Status.**
- Recorded 17 December 2026 during the review of `fix/assistant-routing-correctness`.
- Not designed and not scheduled; no implementation is authorized.

## The limit, as verified in code

- **The model sees only the last 8 messages.** `modelHistory` (`persistence-model.ts`) keeps the last 8 messages
  (4 turns), each cut at 12,000 characters.
- **An answer is not stored work.** An advisory plan is an answer (`clarify`), not stored plan work. Its snapshot holds
  only `{request, message, context}`. The next turn's snapshot replaces it, and the model never receives a plan's
  message (§13 of the implementation report).
- **So a reference back has a horizon.** A follow-up that refers to an advisory plan works while the plan's reply is
  within the last 4 turns. After that the plan is not in the model's input at all.
- **The relation check looks only one turn back.** It compares the new request with the latest turn's request only.

## What a future investigation must evaluate first, before any new mechanism

1. **Existing history.** Whether the window, or which messages are kept (e.g. replies the owner referred to), can be
   chosen from stored structure rather than recency alone.
2. **Relation resolution.** Whether the existing relation step can return which earlier turn a request refers to, as a
   structured reference to a stored message, validated by the server.
3. **Stored snapshots.** Whether an advisory plan should become stored plan work with its own shape, reusing the
   snapshot envelope and its revision rules.
4. **Existing retrieval.** Readers, citations and `assistant_messages` as a source the planner could read on demand.

## Constraints

- No phrase lists or language rules to detect references (AGENTS.md).
- No extra model call on the ordinary path.
- No second source of truth for conversation state.
- Billing, persistence and streaming guarantees unchanged.
- Measured against the production follow-up case of 16 December (request `8ac089f9`).
