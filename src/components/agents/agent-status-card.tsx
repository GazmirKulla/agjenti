"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setAutoReply } from "@/lib/setup/auto-reply-actions";

export type StatusAgent = { id: string; name: string; instructions: string; is_active: boolean; updated_at: string };

/**
 * Whether the agent answers customers, in two switches that save at once: the agent itself (one active per
 * business) and the business's automatic replies. The agent's name is changed in place.
 */
export function AgentStatusCard({ slug, agents, autoReply, save }: {
  slug: string; agents: StatusAgent[]; autoReply: boolean;
  save: (form: FormData) => Promise<{ error?: string } | void>;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const active = agents.find(agent => agent.is_active);
  const live = Boolean(active) && autoReply;

  function saveAgent(agent: StatusAgent, change: { name?: string; is_active?: boolean }, done: string) {
    const form = new FormData();
    form.set("id", agent.id);
    form.set("updated_at", agent.updated_at);
    form.set("name", change.name ?? agent.name);
    form.set("instructions", agent.instructions);
    if (change.is_active ?? agent.is_active) form.set("is_active", "on");
    setMessage(null);
    start(async () => {
      const result = await save(form).catch(() => ({ error: "Ndryshimi nuk u ruajt." }));
      if (result?.error) setMessage({ text: result.error, error: true });
      else { setMessage({ text: done }); setRenaming(null); router.refresh(); }
    });
  }

  function changeReplies(enabled: boolean) {
    setMessage(null);
    start(async () => {
      const result: { error?: string; success?: string } = await setAutoReply(slug, enabled).catch(() => ({ error: "Ndryshimi nuk u ruajt." }));
      if (result.error) setMessage({ text: result.error, error: true });
      else { setMessage({ text: result.success ?? "U ruajt." }); router.refresh(); }
    });
  }

  return <section className="panel section-pad agent-status" aria-labelledby="agent-status-title" aria-busy={pending}>
    <h2 id="agent-status-title">Agjenti</h2>
    <p className={`agent-status-line ${live ? "is-live" : ""}`}>
      <span className="agent-status-dot" aria-hidden="true" />
      {live ? "U përgjigjet klientëve vetë" : "Nuk u përgjigjet klientëve: ndiz të dy çelësat"}
    </p>
    {agents.map(agent => <div key={agent.id} className="agent-status-row">
      {renaming === agent.id ? <form className="agent-status-rename" onSubmit={e => {
        e.preventDefault();
        const name = String(new FormData(e.currentTarget).get("name") ?? "").trim();
        if (name) saveAgent(agent, { name }, "Emri u ruajt.");
      }}>
        <input name="name" className="field" aria-label="Emri i agjentit" defaultValue={agent.name} required autoFocus disabled={pending} />
        <button className="btn btn-primary" type="submit" disabled={pending}>Ruaj</button>
        <button className="btn btn-ghost" type="button" disabled={pending} onClick={() => setRenaming(null)}>Anulo</button>
      </form> : <label className="toggle-label">
        <span>
          {agent.name}
          <small><button type="button" className="agent-status-rename-link" disabled={pending} onClick={e => { e.preventDefault(); setRenaming(agent.id); }}>Ndrysho emrin</button></small>
        </span>
        <input className="switch-input" type="checkbox" checked={agent.is_active} disabled={pending} aria-label={`${agent.name} aktiv`}
          onChange={e => saveAgent(agent, { is_active: e.target.checked }, e.target.checked ? "Agjenti u aktivizua." : "Agjenti u çaktivizua.")} />
      </label>}
    </div>)}
    <div className="agent-status-row">
      <label className="toggle-label">
        <span>
          Përgjigjet automatike
          <small>Në Instagram dhe WhatsApp</small>
        </span>
        <input className="switch-input" type="checkbox" checked={autoReply} disabled={pending} aria-label="Përgjigjet automatike"
          onChange={e => changeReplies(e.target.checked)} />
      </label>
    </div>
    {message && <p className={message.error ? "form-feedback-error" : "muted-copy"} role={message.error ? "alert" : "status"}>{message.text}</p>}
  </section>;
}
