import { albanianDate } from "@/lib/dates/albanian-date";
import type { OutcomeEntry } from "@/lib/business-assistant/action-outcomes-service";

/**
 * Phase 5: what is known after an executed action, in the owner's words. Four facts kept apart: whether the receipt
 * confirmed it ran, whether what it changed still stands, what the source's own measure saw afterwards, and how much
 * was observed. "Improved" is said as "after", never as "because of". The history lists each change of the outcome.
 */
export const VERDICT_TEXT: Record<OutcomeEntry["verdict"], string> = {
  improved: "Pas veprimit situata u zgjidh.",
  no_change: "Pas veprimit situata mbeti e njëjtë.",
  pending: "Rezultati ende po matet.",
  inconclusive: "Rezultati nuk mund të përcaktohet.",
  execution_uncertain: "Nuk u konfirmua që veprimi u krye: kontrolloje te faqja përkatëse.",
  not_measurable: "Kjo situatë nuk ka matje pas veprimit.",
};
const VERDICT_LABEL: Record<OutcomeEntry["verdict"], string> = {
  improved: "U zgjidh pas veprimit", no_change: "Mbeti e njëjtë", pending: "Në matje", inconclusive: "E papërcaktuar",
  execution_uncertain: "Kryerja e pasigurt", not_measurable: "Pa matje",
};
const EFFECT_TEXT: Partial<Record<OutcomeEntry["effect"], string>> = {
  persisted: "Ndryshimi qëndron ende.", changed: "Elementi u ndryshua përsëri më pas.", removed: "Elementi u fshi ose u arkivua më pas.",
};
/** A pause is a conversation's state, not a record: said as such. */
const PAUSE_EFFECT_TEXT: Partial<Record<OutcomeEntry["effect"], string>> = {
  persisted: "Agjenti mbetet i ndalur në këtë bisedë.", changed: "Agjenti u rifillua më pas në këtë bisedë.", removed: "Biseda nuk ekziston më.",
};
const REASON_TEXT: Record<string, string> = {
  correlation_only: "Kjo tregon që u zgjidh pas veprimit, jo domosdoshmërisht prej tij.",
  resolved_before_action: "Ishte zgjidhur para veprimit.",
  observation_window_closed: "Kaluan 28 ditë pa një matje të mjaftueshme.",
  runs_without_coverage: "Leximet javore pas veprimit nuk patën mjaft biseda për ta parë.",
  no_run_since: "Nuk ka ende lexim javor pas veprimit.",
  no_episode: "Kjo situatë nuk ndiqet nga punët për t’u ndjekur.",
  monitoring_stopped: "Ndjekja e kësaj situate u ndal.",
  finding_removed: "Zbulimi nuk ekziston më.",
  receipt_missing: "Mungon dëftesa e kryerjes.",
  receipt_operation_mismatch: "Dëftesa nuk përputhet me veprimin.",
  receipt_completed_after_uncertain: "Dëftesa e konfirmoi kryerjen më vonë.",
  target_unknown: "Elementi i ndryshuar nuk u gjet për t’u kontrolluar.",
};


/** The observation behind the outcome, in counts: never a percentage. */
export function coverageText(entry: OutcomeEntry, sourceKind: "finding" | "reading" | "learning") {
  const { days, coveredRuns, uncoveredRuns, episodes, openEpisodes } = entry.coverage;
  const observed = days === 1 ? "1 ditë" : `${days} ditë`;
  if (entry.situation === "not_checked") return `Vëzhguar ${observed}.`;
  if (sourceKind === "finding") return `Vëzhguar ${observed}; leximet javore pas veprimit: ${coveredRuns} të plota${uncoveredRuns ? `, ${uncoveredRuns} pa mbulim` : ""}.`;
  // Episodes are one per person who follows the situation: the owner sees whether it is still open, not the count.
  return episodes ? `Vëzhguar ${observed} te punët për t’u ndjekur${openEpisodes ? "; ende e hapur" : ""}.` : `Vëzhguar ${observed}.`;
}

export function ActionOutcome({ latest, history, sourceKind, operation }: { latest: OutcomeEntry; history: OutcomeEntry[]; sourceKind: "finding" | "reading" | "learning"; operation: string }) {
  const reasons = latest.reasons.map(code => REASON_TEXT[code]).filter(Boolean);
  const effect = (operation === "conversation.pause" ? PAUSE_EFFECT_TEXT : EFFECT_TEXT)[latest.effect];
  return <div className="action-outcome" data-verdict={latest.verdict}>
    <strong>{VERDICT_TEXT[latest.verdict]}</strong>
    {effect && <small>{effect}</small>}
    <small>{coverageText(latest, sourceKind)}</small>
    {reasons.map(text => <small key={text}>{text}</small>)}
    {history.length > 1 && <details className="action-outcome-history">
      <summary>Historiku i matjes ({history.length})</summary>
      <ol>{history.map((entry, i) => <li key={i}><time dateTime={entry.evaluatedAt}>{albanianDate(entry.evaluatedAt)}</time> {VERDICT_LABEL[entry.verdict]}</li>)}</ol>
    </details>}
  </div>;
}
