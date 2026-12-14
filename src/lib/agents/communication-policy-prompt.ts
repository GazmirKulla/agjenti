import { prompt } from "@/lib/ai/prompts/files";
import { defaultCommunicationPolicy, type CommunicationPolicy } from "./communication-policy";

/** The communication policy as the first section of the reply's instructions, read from
 * prompts/agjenti-i-klienteve/pjeset/politika-e-komunikimit.md and its parts in pjeset/politika/. The policy's
 * choices decide which parts are used; the text is in the files, except the two shortest alternatives (a fixed
 * language, no emoji), which are a few words each. Server only: the policy type stays importable by the panel
 * without the prompt files.
 * Explicit precedence: platform/evidence > process > communication settings > free-form wording preferences >
 * illustrative training examples. */
export function communicationPolicyInstructions(policy: CommunicationPolicy = defaultCommunicationPolicy, options: { productIntro?: boolean } = {}) {
  const { handoffMessage, ...preferences } = policy;
  return `\n${prompt("agjenti-i-klienteve/pjeset/politika-e-komunikimit", {
    preferencat: JSON.stringify(preferences),
    mesazhi_i_kalimit: handoffMessage
      ? `${prompt("agjenti-i-klienteve/pjeset/politika/mesazhi-i-kalimit", { mesazhi: JSON.stringify(handoffMessage) })}\n` : "",
    gjuha: policy.language === "customer" ? prompt("agjenti-i-klienteve/pjeset/politika/gjuha-e-klientit")
      : `Write in ${policy.language === "sq" ? "Albanian" : "English"}.`,
    toni: policy.tone,
    gjatesia: policy.length,
    emoji: policy.emoji === "none" ? "Do not use emoji." : prompt("agjenti-i-klienteve/pjeset/politika/pak-emoji"),
    detajet: `${options.productIntro ? prompt("agjenti-i-klienteve/pjeset/politika/prezantimi-i-pare") : policy.productDetails === "helpful" ? prompt("agjenti-i-klienteve/pjeset/politika/detaje-qe-ndihmojne")
      : prompt("agjenti-i-klienteve/pjeset/politika/vetem-cfare-pyetet")}\n`,
    fotot: policy.productPhotos === "send" ? `${prompt("agjenti-i-klienteve/pjeset/politika/fotot")}\n` : "",
    pyetjet: policy.questions === "on_request" ? prompt("agjenti-i-klienteve/pjeset/politika/pa-pyetje-opsionale")
      : prompt("agjenti-i-klienteve/pjeset/politika/nje-pyetje-opsionale"),
  })}`;
}
