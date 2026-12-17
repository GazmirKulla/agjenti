"use client";

import { useId } from "react";
import { PresentationSurface } from "./presentation-surface";
import { InteractionProvider } from "./interaction-adapter";
import type { Surface } from "@/lib/presentation/protocol";

export type ProvisionalUnit = { unit: string; surface: Surface };

/**
 * The waiting bubble of a plan request: the current step, and the verified data read so far (amendment 2).
 *
 * Accessibility (Stage 1 review F2): the status region is atomic, so anything inside it is read again whole at every
 * change. It therefore holds only short text: the step and how many readings have arrived. The provisional surfaces
 * sit after it in a labelled group with live announcements off, so a screen reader hears "2 readings so far" and finds
 * the tables by moving to the group, instead of hearing every table again when the next one arrives. The conversation
 * log around it would otherwise announce each added table as well.
 */
export function WaitingBubble({ step, provisional, slug, t }: {
  step: string | null; provisional: readonly ProvisionalUnit[]; slug: string; t: (text: string) => string;
}) {
  const count = provisional.length;
  const label = useId(); // unique per panel (review #6): two panels on one page never share a label
  return <>
    <div className="chat-typing" role="status" aria-label={step || count ? undefined : "Po shkruan"}>
      <i /><i /><i />{step && <span className="chat-typing-step">{t(step)}</span>}
      {count > 0 && <span className="sr-only">{`${t("Të dhëna të lexuara deri tani")}: ${count}`}</span>}
    </div>
    {count > 0 && <div className="chat-provisional" role="group" aria-labelledby={label} aria-live="off">
      <small id={label}>{t("Të dhënat e lexuara deri tani")}</small>
      {provisional.map(p => <InteractionProvider key={p.unit} slug={slug}><PresentationSurface surface={p.surface} /></InteractionProvider>)}
    </div>}
  </>;
}
