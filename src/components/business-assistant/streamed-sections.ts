"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import type { Surface } from "@/lib/presentation/protocol";

/**
 * What one reply's closed sections know in this session (never stored): the datasets the waiting bubble showed while the
 * reply streamed, and the owner's own choice for each section once made. A closed section holding a dataset shown while
 * streaming starts open, so data the owner just saw does not seem to vanish; after that it is the owner's to open or
 * close, and a re-render or remount (a history refresh) keeps that choice. A reload, history, another reply or a request
 * that ended without an answer (error, disconnect) know nothing: their sections are as stored.
 */
export type StreamedSections = {
  shown: ReadonlySet<string>;
  /** The owner's choice per section (`<surface root>/<section id>`), once made. */
  open: Readonly<Record<string, boolean>>;
  remember: (section: string, open: boolean) => void;
};

/** Used by the panel (and the progressive lab, which replays the panel's stream): one request at a time. */
export function useStreamedSections() {
  const pending = useRef<string[]>([]);
  const [turn, setTurn] = useState<{ requestId: string; shown: ReadonlySet<string>; open: Record<string, boolean> } | null>(null);
  const remember = useCallback((section: string, open: boolean) =>
    setTurn(current => current && current.open[section] !== open ? { ...current, open: { ...current.open, [section]: open } } : current), []);
  const sections = useMemo<StreamedSections | null>(() => turn ? { shown: turn.shown, open: turn.open, remember } : null, [turn, remember]);
  return {
    /** A request starts: nothing shown yet. */
    start: useCallback(() => { pending.current = []; }, []),
    /** The waiting bubble showed a reading. */
    saw: useCallback((surface: Surface) => { pending.current = [...pending.current, ...Object.keys(surface.data)]; }, []),
    /** The request answered (its id) or ended without an answer (undefined): only an answer keeps what was shown. */
    settle: useCallback((requestId?: string) => {
      const ids = pending.current;
      pending.current = [];
      setTurn(ids.length && requestId ? { requestId, shown: new Set(ids), open: {} } : null);
    }, []),
    /** For the reply of `requestId`, or undefined for any other. */
    forReply: (requestId: string | null | undefined) => sections && turn && requestId === turn.requestId ? sections : undefined,
  };
}
