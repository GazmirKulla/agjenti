"use client";
import { useEffect, useState, type ReactNode } from "react";
import "./agent-space.css";

/**
 * A topic of the Agjenti space: its settings in the middle, the agent's test on the right (open or closed).
 * On a narrow screen the test is a panel that opens from the right with the Provo button; it stays mounted,
 * so closing it keeps the test conversation. A link to a field (#hours) closes the panel.
 */
export function AgentSpace({ children, test, testLabel = "Provo Agjentin" }: { children: ReactNode; test: ReactNode; testLabel?: string }) {
  const [testOpen, setTestOpen] = useState(true);
  const [drawer, setDrawer] = useState(false);
  useEffect(() => {
    const showField = () => {
      if (!window.location.hash) return;
      setDrawer(false);
      requestAnimationFrame(() => document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ behavior: "smooth", block: "center" }));
    };
    window.addEventListener("hashchange", showField);
    return () => window.removeEventListener("hashchange", showField);
  }, []);
  return <div className={`agent-space ${testOpen ? "with-test" : ""} ${drawer ? "is-drawer" : ""}`}>
    <button type="button" className="btn btn-ghost agent-space-open" aria-controls="prova" aria-expanded={drawer} onClick={() => setDrawer(true)}>{testLabel}</button>
    <div className="agent-space-main">{children}</div>
    <button type="button" className="agent-space-backdrop" aria-label="Mbyll provën" tabIndex={-1} onClick={() => setDrawer(false)} />
    <aside className="agent-space-test" aria-label={testLabel} id="prova">
      <header className="agent-space-test-head">
        <b>{testLabel}</b>
        <button type="button" className="agent-space-toggle" aria-expanded={testOpen} onClick={() => setTestOpen(open => !open)}>{testOpen ? "Mbyll" : "Hap"}</button>
        <button type="button" className="agent-space-close" onClick={() => setDrawer(false)}>Mbyll</button>
      </header>
      <div className="agent-space-test-body" hidden={!testOpen}>{test}</div>
    </aside>
  </div>;
}
