"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setAutoReply } from "@/lib/setup/auto-reply-actions";

export type StatusAgent = { id: string; name: string; instructions: string; is_active: boolean; updated_at: string };

/**
 * Whether the Agent answers customers: one switch. Turning it on activates the agent when none is active and turns
 * on the business's automatic replies; turning it off only turns the replies off, so the agent stays as it is.
 * With two agents the owner picks which one answers. The agent's name is changed in place.
 */
export function AgentStatusCard({ slug, agents, autoReply, save }: {
  slug: string; agents: StatusAgent[]; autoReply: boolean;
  save: (form: FormData) => Promise<{ error?: string } | void>;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  // Each message is shown under the row it is about.
  const [message, setMessage] = useState<{ text: string; error?: boolean; row: "live" | "agent" } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const active = agents.find(agent => agent.is_active);
  const shown = active ?? agents[0];
  const live = Boolean(active) && autoReply;

  async function saveAgent(agent: StatusAgent, change: { name?: string; is_active?: boolean }) {
    const form = new FormData();
    form.set("id", agent.id);
    form.set("updated_at", agent.updated_at);
    form.set("name", change.name ?? agent.name);
    form.set("instructions", agent.instructions);
    if (change.is_active ?? agent.is_active) form.set("is_active", "on");
    const result = await save(form).catch(() => ({ error: "Ndryshimi nuk u ruajt." }));
    return result?.error;
  }

  function run(row: "live" | "agent", task: () => Promise<string | undefined>, done: string) {
    setMessage(null);
    start(async () => {
      const error = await task();
      if (error) setMessage({ text: error, error: true, row });
      else { setMessage({ text: done, row }); setRenaming(false); router.refresh(); }
    });
  }
  const note = (row: "live" | "agent") => message?.row === row
    ? <p className={message.error ? "form-feedback-error" : "agent-status-note"} role={message.error ? "alert" : "status"}>{message.text}</p> : null;

  function changeLive(on: boolean) {
    run("live", async () => {
      if (on && !active) {
        const error = await saveAgent(shown, { is_active: true });
        if (error) return error;
      }
      if (on === autoReply) return undefined;
      const result: { error?: string } = await setAutoReply(slug, on).catch(() => ({ error: "Ndryshimi nuk u ruajt." }));
      return result.error;
    }, on ? "Agjenti tani u përgjigjet klientëve vetë." : "Agjenti nuk u përgjigjet më klientëve. Bisedat i menaxhon ti.");
  }

  return <section className="panel section-pad agent-status" aria-labelledby="agent-status-title" aria-busy={pending}>
    <h2 id="agent-status-title">Agjenti</h2>
    <div className="agent-status-row">
      <label className="toggle-label">
        <span>
          Agjenti u përgjigjet klientëve
          <small>Në Instagram dhe WhatsApp</small>
        </span>
        <input className="switch-input" type="checkbox" checked={live} disabled={pending} aria-label="Agjenti u përgjigjet klientëve"
          onChange={e => changeLive(e.target.checked)} />
      </label>
      {note("live")}
    </div>
    <div className="agent-status-row">
      {renaming ? <form className="agent-status-rename" onSubmit={e => {
        e.preventDefault();
        const name = String(new FormData(e.currentTarget).get("name") ?? "").trim();
        if (name) run("agent", () => saveAgent(shown, { name }), "Emri u ruajt.");
      }}>
        <input name="name" className="field" aria-label="Emri i agjentit" defaultValue={shown.name} required autoFocus disabled={pending} />
        <button className="btn btn-primary" type="submit" disabled={pending}>Ruaj</button>
        <button className="btn btn-ghost" type="button" disabled={pending} onClick={() => setRenaming(false)}>Anulo</button>
      </form> : <p className="agent-status-name">
        {agents.length > 1
          ? <select className="field" aria-label="Agjenti që përgjigjet" value={shown.id} disabled={pending}
            onChange={e => {
              const agent = agents.find(item => item.id === e.target.value);
              if (agent) run("agent", () => saveAgent(agent, { is_active: true }), `${agent.name} tani përgjigjet.`);
            }}>
            {agents.map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
          </select>
          : <span>{shown.name}</span>}
        <button type="button" className="agent-status-rename-link" disabled={pending} onClick={() => setRenaming(true)}>Ndrysho emrin</button>
      </p>}
      {note("agent")}
    </div>
  </section>;
}
