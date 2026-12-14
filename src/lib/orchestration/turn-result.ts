import type { AgentTurnResult } from "@/lib/conversations/process-agent-turn";
import { replyProductPhotos } from "@/lib/conversations/reply-photos";
import { snapshotExternalActions } from "@/lib/runtime/execution-context";
import { emptyState } from "@/lib/workflows/state";
import type { Snapshot } from "./contracts";
import type { ProcessVersion } from "./linear-definition";
import { processPreparedRequest } from "./prepared-request";
import type { composeProcessReply } from "./respond";
import { definitionFor, type Environment } from "./transition";
import type { TurnEvent } from "./turn-domains";

type Composed = Awaited<ReturnType<typeof composeProcessReply>>;

/** Everything the turn decided, gathered for its result. */
export type FinishedTurn = {
  businessId: string;
  mode: "live" | "test";
  state: Snapshot;
  env: Environment;
  versions: Map<string, ProcessVersion>;
  current: ProcessVersion | null;
  composed: Composed;
  /** The live checkpoint, when the turn runs under a transport lease. */
  checkpoint?: AgentTurnResult["processCheckpoint"];
  conversationId?: string;
  capabilityEvents: TurnEvent[];
  escalation?: AgentTurnResult["escalation"];
  interest?: AgentTurnResult["interest"];
  knowledgeGap?: AgentTurnResult["knowledgeGap"];
  suspended: boolean;
  resume?: { linkId: string; answered: boolean };
  handoff: boolean;
  unreadMedia: NonNullable<AgentTurnResult["unreadMedia"]>;
  traversed: string[];
  editorStep: (version: ProcessVersion, stepId: string) => string;
  communication?: unknown;
  /** The debug summary, without the active request's steps and the elapsed time, which are added last. */
  debug: Omit<AgentTurnResult["debug"], "workflowSteps" | "elapsedMs">;
  started: number;
};

/**
 * The turn's result: the reply, the state to store, what the reply presented, and what the owner's test and the
 * editor show of the active request (its progress and where it is in the visual process).
 */
export async function turnResult(turn: FinishedTurn): Promise<AgentTurnResult> {
  const { state, env, versions, composed, editorStep } = turn;
  const presentedIds = composed.presented?.kind === "product" ? composed.presented.items.map(item => item.id) : [];
  const productPhotos = presentedIds.length || composed.morePhotosOf
    ? await replyProductPhotos({ businessId: turn.businessId, productIds: presentedIds, communication: turn.communication,
      conversationId: turn.conversationId, galleryOf: composed.morePhotosOf ?? null })
    : [];
  const active = state.focusId ? state.instances[state.focusId] : Object.values(state.instances).at(-1);
  const definition = active ? definitionFor(state, active, env) : undefined;
  const version = active ? versions.get(active.versionId) : turn.current;
  const nextState = { ...emptyState(), runtime: state, step_key: active?.stepId ?? null,
    recentMessages: state.history };
  return { ...(active && definition && version ? { preparedRequest: processPreparedRequest(active, definition, version, Date.now()) } : {}), ...(turn.checkpoint ? { processCheckpoint: turn.checkpoint } : {}), reply: composed.reply, presentedTargetIds: composed.targetIds, nextState, previousResponseId: null, productName: null, capabilityEvents: turn.capabilityEvents,
    ...(turn.escalation ? { escalation: turn.escalation } : {}),
    ...(turn.unreadMedia.length ? { unreadMedia: turn.unreadMedia } : {}),
    ...(turn.interest ? { interest: turn.interest } : {}),
    ...(turn.knowledgeGap ? { knowledgeGap: turn.knowledgeGap } : {}),
    ...(composed.noReply ? { noReply: true as const } : {}),
    ...(turn.suspended ? { suspended: true as const } : {}),
    ...(turn.resume ? { knowledgeResume: turn.resume } : {}),
    ...(composed.presented?.kind === "product" ? { presentedProducts: [...composed.presented.items] } : {}),
    ...(productPhotos.length ? { productPhotos } : {}),
    ...(composed.presented?.kind === "service" ? { presentedServices: [...composed.presented.items] } : {}),
    workflowProgress: definition?.fields.map(f => ({ key: f.id, label: f.label, kind: "text" as const,
      status: active?.facts[f.id] ? "done" as const : active?.wait?.fieldId === f.id ? "current" as const : "pending" as const,
      value: active?.facts[f.id] ? String(active.facts[f.id].value) : null })) ?? [],
    ...(active && version ? { visualWorkflow: { graph: version.graph, traversedNodeIds: turn.traversed,
      state: { versionId: version.id, nodeId: editorStep(version, active.stepId), status: active.status === "completed" ? "completed" as const : active.status === "handoff" ? "handoff" as const : "waiting" as const,
        visited: [...new Set((active.visited ?? []).map(id => editorStep(version, id)))], values: Object.fromEntries(Object.values(active.facts).map(f => [f.fieldId, String(f.value)])), awaiting: !!active.wait } } } : {}),
    externalActions: snapshotExternalActions(),
    ...(turn.handoff ? { handoff: true, advisoryHandoff: turn.mode === "test" } : {}),
    debug: { ...turn.debug, workflowSteps: definition?.steps.map(s => s.id) ?? [], elapsedMs: Date.now() - turn.started },
  };
}
