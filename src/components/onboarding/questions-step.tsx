"use client";
import { subscribeChanges } from "@/lib/realtime/browser";
import { useCallback, useEffect, useState } from "react";
import { ProfileQuestions } from "@/components/dashboard/profile-questions";
import { finishOnboardingProfile } from "@/lib/onboarding/actions";
import { onboardingChannelPath } from "@/lib/onboarding/steps";
import type { SuggestedAnswer } from "@/lib/onboarding/suggest";

/** How long the questions wait for the answers read from the sources. */
const SUGGEST_WAIT_MS = 25000;
import type { SourcesState } from "@/lib/discovery/sources-step";
import { sourceLabel } from "./sources-step";

/** The scans of the confirmed sources, small, above the questions. */
function ScanStrip({ scans }: { scans: SourcesState["scans"] }) {
  return (
    <div className="onboarding-scan-strip" role="status" aria-live="polite">
      <span className="onboarding-scan-strip-title">Agjenti po lexon</span>
      {scans.map((scan) => {
        const done = scan.status === "completed", failed = scan.status === "failed";
        return (
          <span key={scan.id} className={`onboarding-scan-strip-item${done ? " is-done" : failed ? " is-failed" : ""}`}>
            <strong>{sourceLabel[scan.source]}</strong>
            <span className="onboarding-scan-strip-bar" aria-hidden="true"><span style={{ width: `${done ? 100 : scan.progress}%` }} /></span>
            <small>{done ? "✓ Gati" : failed ? "Nuk u lexua" : `${scan.progress}%`}</small>
          </span>
        );
      })}
    </div>
  );
}

/** Onboarding, after the scan: the short questions, each opening with the
 * answer read from the confirmed Instagram and website already chosen. Without
 * confirmed sources there is nothing to choose from, and they open empty. */
export function QuestionsStep({ slug }: { slug: string }) {
  const endpoint = `/api/business-sources?slug=${encodeURIComponent(slug)}`;
  const [state, setState] = useState<SourcesState | null>(null);
  const [suggestions, setSuggestions] = useState<Record<string, SuggestedAnswer> | null>(null);
  const [leaving, setLeaving] = useState(false);
  const load = useCallback(async () => {
    const response = await fetch(endpoint, { cache: "no-store" }).catch(() => null);
    if (response?.ok) setState(await response.json());
    else setState((current) => current ?? { preview: { instagram: null, website: null }, scans: [], review: null });
  }, [endpoint]);
  useEffect(() => {
    void load();
  }, [load, slug]);
  useEffect(() => {
    const unsubscribe = subscribeChanges(["discovery"], load, false, slug);
    return () => unsubscribe();
  }, [load, slug]);
  // Once, when the state is known: the answers from the sources, never waited on for long.
  const scanned = state ? state.scans.length > 0 : null;
  useEffect(() => {
    if (scanned === null || suggestions) return;
    if (!scanned) { setSuggestions({}); return; }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SUGGEST_WAIT_MS);
    fetch(`/api/business-onboarding?slug=${encodeURIComponent(slug)}&suggest=1`, { cache: "no-store", signal: controller.signal })
      .then((response) => (response.ok ? response.json() : { suggestions: {} }))
      .then((data: { suggestions?: Record<string, SuggestedAnswer> }) => setSuggestions(data.suggestions ?? {}))
      .catch(() => setSuggestions({}))
      .finally(() => clearTimeout(timer));
    return () => { clearTimeout(timer); controller.abort(); };
  }, [scanned, suggestions, slug]);

  const finish = useCallback(() => {
    setLeaving(true);
    void finishOnboardingProfile(slug).catch(() => null).finally(() => window.location.assign(onboardingChannelPath(slug)));
  }, [slug]);
  const running = state?.scans.some((scan) => scan.status === "queued" || scan.status === "running");

  return (
    <>
      <div className="onboarding-question">
        <span className="onboarding-eyebrow">PERSONALIZO AGJENTIN</span>
        <h1>Disa pyetje të shkurtra</h1>
        <p>{scanned ? "Përgjigjet që gjeti Agjenti janë zgjedhur. Konfirmoji ose ndryshoji." : "Që Agjenti të dijë si punon biznesi yt. Çdo pyetje mund ta lësh për më vonë."}</p>
      </div>
      {state && running && <ScanStrip scans={state.scans} />}
      {leaving ? (
        <div className="onboarding-learning" role="status"><span className="onboarding-spinner" aria-hidden="true" /> Duke vazhduar…</div>
      ) : !suggestions ? (
        <div className="onboarding-learning" role="status"><span className="onboarding-spinner" aria-hidden="true" /> {scanned ? "Po përgatisim përgjigjet nga ato që gjeti Agjenti…" : "Duke ngarkuar…"}</div>
      ) : (
        <div className="onboarding-questions">
          <ProfileQuestions slug={slug} core onFinished={finish} suggestions={suggestions} />
        </div>
      )}
    </>
  );
}
