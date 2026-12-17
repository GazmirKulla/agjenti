import { AsyncLocalStorage } from "node:async_hooks";

/**
 * The owner's Assistant request being served: its id ties the capability events to that turn of the conversation.
 * `effect` turns true before any step that could change data (preparing, saving, executing), so a failure can be told
 * apart: a turn that only read can be retried safely; after a possible change, the outcome is uncertain.
 */
export type AssistantTurnState = { effect: boolean };
const current = new AsyncLocalStorage<{ requestId: string; state: AssistantTurnState }>();
export const withAssistantRequest = <T>(requestId: string, work: () => T, state: AssistantTurnState = { effect: true }): T =>
  current.run({ requestId, state }, work);
export const assistantRequestId = () => current.getStore()?.requestId;
/** Called before a step that could change data; outside a turn it does nothing. */
export const markPossibleEffect = () => { const store = current.getStore(); if (store) store.state.effect = true; };
/** Whether this turn may already have changed data: undefined outside a turn (the caller then relies on its own record). */
export const possibleEffect = (): boolean | undefined => current.getStore()?.state.effect;
