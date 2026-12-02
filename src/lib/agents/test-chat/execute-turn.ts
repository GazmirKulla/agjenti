import { attributeAiUsage, withAiUsage } from "@/lib/ai/usage";
import { observeLabTurn } from "@/lib/chat-lab/observation";
import { loadCommunicationDraft } from "@/lib/agents/communication-configuration";
import { processConversationMessage } from "@/lib/conversations/process-conversation-message";
import { loadSetupStatus } from "@/lib/setup/status";
import { recordSetupTest } from "@/lib/setup/record-test";
import { revalidatePath } from "next/cache";
import { requireBusinessAccess } from "@/lib/tenant/access";
import type { TestChatInput, TestChatResult } from "./types";
import { readTestSession, sealTestSession, MAX_TEST_TURNS } from "./session";
import { issueTrainingReceipt } from "@/lib/agents/training/receipt";
import { readAttachment } from "./attachments";
import { collectTestConfiguration } from "./provenance";
import { TransitionError } from "@/lib/orchestration/contracts";
import { readingFailureCode } from "@/lib/orchestration/reading-failure";
import { CapabilityEnforcementError } from "@/lib/capabilities/enforcement";
import { labProspectRead } from "@/lib/prospects/lab";
import { orderSimulatedThisTurn } from "./setup-order";

const composeFailureCodes = new Set(["reply_unavailable", "invalid_reply_targets", "empty_process_reply", "reply_incomplete"]);

function labTurnFailureCode(error: unknown) {
  if (error instanceof TransitionError) return error.code;
  if (error instanceof CapabilityEnforcementError) return error.code;
  if (error instanceof Error && composeFailureCodes.has(error.message)) return error.message;
  return readingFailureCode(error) ?? "turn_failed";
}

export function executeAgentTestTurn(
  input: TestChatInput,
  userId: string,
  messageCount = 1,
): Promise<TestChatResult> {
  return withAiUsage(undefined, () => runTestTurn(input, userId, messageCount));
}
async function runTestTurn(
  input: TestChatInput,
  userId: string,
  messageCount: number,
): Promise<TestChatResult> {
  let observation: ReturnType<typeof observeLabTurn> | undefined;
  try {
    if (
      !input ||
      typeof input.slug !== "string" ||
      input.slug.length > 150 ||
      typeof input.message !== "string" ||
      input.message.length > 2000 ||
      (input.hasMedia !== undefined && typeof input.hasMedia !== "boolean") ||
      (input.session != null && typeof input.session !== "string")
      || (input.senderInstagram !== undefined && (typeof input.senderInstagram !== "string" || input.senderInstagram.length > 60))
      || (input.attachments !== undefined && (!Array.isArray(input.attachments) || input.attachments.length > 3 || input.attachments.some(token => typeof token !== "string" || token.length > 100000)))
    )
      return {
        error:
          "Kërkesa nuk është e vlefshme. Mesazhi duhet të ketë deri në 2,000 karaktere.",
      };
    const access = await requireBusinessAccess(userId, input.slug);
    if (!access) return { error: "Nuk ke qasje në këtë biznes." };
    attributeAiUsage(access.business.id);
    const text = input.message.trim();
    if (!text && !input.hasMedia && !input.attachments?.length)
      return { error: "Shkruaj një mesazh, bashkëngjit skedar ose simulo një foto." };
    let session;
    try {
      session = readTestSession(
        input.session ?? null,
        userId,
        access.business.id,
      );
      // Internal queue count, never accepted from the browser. The existing
      // 40-message limit and fork sequence count raw messages, not generations.
      if (!Number.isInteger(messageCount) || messageCount < 1 || messageCount > 20 || session.turns + messageCount > MAX_TEST_TURNS) throw new Error("Kufiri i mesazheve të provës u tejkalua.");
    } catch (e) {
      return {
        error: e instanceof Error ? e.message : "Rifillo sesionin e provës.",
      };
    }
    const configurationPreview = input.configurationDraft ? await loadCommunicationDraft(access.business.id, input.configurationDraft) : undefined;
    const previewKey = configurationPreview ? `${configurationPreview.agentId}:${configurationPreview.updatedAt}` : undefined;
    if (session.turns > 0 && session.configurationPreviewKey !== previewKey)
      return { error: "Konfigurimi i provës ka ndryshuar. Nis një bisedë të re." };
    session.configurationPreviewKey = previewKey;
    // Fail before incurring an AI call if session encryption is not configured.
    if (!process.env.TOKEN_ENCRYPTION_KEY?.trim())
      return {
        error:
          "Administratori duhet të konfigurojë çelësin e sesioneve të provës.",
      };
    let attachments;
    try { attachments = (input.attachments ?? []).map(token => readAttachment(token, userId, access.business.id)); }
    catch (error) { return { error: error instanceof Error ? error.message : "Ngarko skedarin përsëri." }; }
    // Keep small excerpts, never file bytes, in the encrypted test-only checkpoint.
    session.attachments = [...(session.attachments ?? []), ...attachments].slice(-3).map(a => ({ ...a, text: Buffer.from(a.text).subarray(0, 6000).toString("utf8") }));
    const attachmentContext = session.attachments.map(a => `${a.name} (${a.kind}):\n${a.text}`).join("\n\n").slice(0, 18000);
    // Read before the turn so a concurrent config edit cannot certify a stale test.
    const setup = await loadSetupStatus(access.business.id).catch(() => null);

    // Sticky fingerprint: keep across turns unless the live config hash changes.
    let setupSignature = session.setupSignature ?? null;
    if (!setup?.available) {
      setupSignature = null;
    } else if (!setupSignature && session.turns === 0) {
      setupSignature = setup.signature;
    } else if (setupSignature && setup.signature !== setupSignature) {
      setupSignature = null;
    }

    const provenance = collectTestConfiguration();
    const currentObservation = observeLabTurn(access.admin === true);
    observation = currentObservation;
    // A business allowed to read prospects' Instagram (Agjenti.app) gets the same real
    // public read here; nothing is stored and no invitation can follow from a test.
    const prospect = await labProspectRead({ businessId: access.business.id, message: text, previous: session.prospect ?? null, sender: input.senderInstagram });
    if (prospect.trace) {
      const event = { stage: "context" as const, label: "Instagram i klientit (skanim)", data: prospect.trace };
      provenance.onTrace(event); currentObservation.onTrace(event);
    }
    session.prospect = prospect.scan ?? undefined;
    // The process state before this turn: a test order counts once, in the turn it completes.
    const runtimeBefore = session.state?.runtime ? structuredClone(session.state.runtime) : undefined;
    const turn = await processConversationMessage({
      onTrace: event => { provenance.onTrace(event); currentObservation.onTrace(event); },
      ...(configurationPreview ? { configurationPreview } : {}),
      mode: "test",
      prospectPreview: prospect.context,
      businessId: access.business.id,
      message: text || (attachments.length ? "Çfarë mund të më thuash për skedarin që dërgova?" : text),
      hasPhoto: input.hasMedia === true || attachments.some(a => a.kind === "image"),
      attachmentContext,
      hasAttachments: attachments.length > 0,
      state: session.state,
      previousResponseId: session.previousResponseId,
    });

    const configAligned = Boolean(
      !configurationPreview && setup?.available &&
      setupSignature &&
      setup.signature === setupSignature &&
      turn.debug.agentConfigured,
    );
    // One AI reply in the session is enough; the last turn may be fallback.
    const sawAi =
      configAligned && (session.sawAi === true || turn.debug.source === "ai");

    session.setupSignature = configAligned ? setupSignature : null;
    session.sawAi = sawAi;

    const orderCompleted = orderSimulatedThisTurn(runtimeBefore, turn.nextState.runtime);
    let setupTestPassed = false;
    if (
      configAligned &&
      sawAi &&
      (orderCompleted ||
        (setup?.productCount === 0 &&
          turn.debug.source === "ai" &&
          ((turn.debug.retrievedCatalogIds?.length ?? 0) > 0 ||
            turn.debug.retrievedService === true ||
            ((setup.knowledgeCount ?? 0) > 0 && turn.debug.knowledgeCount > 0))))
    ) {
      setupTestPassed = await recordSetupTest(
        access.business.id,
        setupSignature!,
      ).catch(() => false);
      if (setupTestPassed) revalidatePath(`/b/${input.slug}`, "layout");
    }
    return {
      ...turn,
      configuration: provenance.finish(turn),
      ...(access.admin ? { labObservation: currentObservation.finish() } : {}),
      productName: turn.productName,
      workflowProgress: turn.workflowProgress,
      setupTestPassed,
      setupNotice: !configAligned
        ? "Kjo bisedë nuk numërohet si test konfigurimi. Kontrollo agjentin dhe rifillo pasi të ruash ndryshimet."
        : !sawAi
          ? "Prova ka nevojë për të paktën një përgjigje AI. Rifillo dhe provo përsëri."
          : orderCompleted && !setupTestPassed
            ? "Prova përfundoi, por progresi nuk u ruajt. Kontrollo konfigurimin dhe rifillo."
            : undefined,
      session: sealTestSession(
        session,
        turn.nextState,
        turn.previousResponseId,
        messageCount,
      ),
      turns: session.turns + messageCount,
      autoReplyEnabled: access.business.auto_reply,
      // A suspended turn wrote nothing: there is no reply to correct.
      ...(turn.suspended ? {} : { trainingReceipt: issueTrainingReceipt(userId, access.business.id, text || "[Foto e simuluar]", turn.reply) }),
    };
  } catch (error) {
    observation?.onTrace({ stage: "ai", label: "Process turn failed", status: "error", data: { code: labTurnFailureCode(error) } });
    const failedObservation = observation?.finish();
    return {
      ...(failedObservation ? { labObservation: failedObservation } : {}),
      error:
        "Prova nuk u përfundua. Kontrollo konfigurimin e agjentit dhe provo përsëri.",
    };
  }
}
