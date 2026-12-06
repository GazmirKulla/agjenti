"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Icon } from "@/components/dashboard/icon";
import { deletePlatformTask, setPlatformTaskDone } from "@/lib/platform/task-actions";
import type { PlatformTask } from "@/lib/platform/tasks";

const date = (value: string) => new Intl.DateTimeFormat("sq-AL", { day: "numeric", month: "short", timeZone: "Europe/Tirane" }).format(new Date(value));

/** Each task with its status: the checkbox marks it done or open again; the bin removes it. */
export function PlatformTaskList({ tasks }: { tasks: PlatformTask[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const run = (id: string, action: () => Promise<{ error?: string }>) => {
    setBusy(id); setError("");
    start(async () => {
      try {
        const result = await action();
        if (result.error) setError(result.error); else router.refresh();
      } catch { setError("Ndryshimi nuk u ruajt. Provo përsëri."); }
      finally { setBusy(null); }
    });
  };
  return <>
    {error && <p role="alert" className="form-feedback-error">{error}</p>}
    <ul className="platform-task-list">
      {tasks.map(task => <li key={task.id} className={task.done ? "is-done" : undefined}>
        <label>
          <input type="checkbox" checked={task.done} disabled={pending && busy === task.id}
            onChange={e => run(task.id, () => setPlatformTaskDone(task.id, e.target.checked))} />
          <span>{task.title}</span>
        </label>
        <span className={`status-badge ${task.done ? "status-completed" : "status-paused"}`}>{task.done ? "E kryer" : "E hapur"}</span>
        <small className="muted-copy">{task.done && task.done_at ? `Kryer ${date(task.done_at)}` : `Shtuar ${date(task.created_at)}`}</small>
        <button type="button" className="btn btn-ghost btn-small" aria-label={`Fshi: ${task.title}`} title="Fshi"
          disabled={pending && busy === task.id}
          onClick={() => { if (confirm("Ta fshish këtë detyrë?")) run(task.id, () => deletePlatformTask(task.id)); }}>
          <Icon name="trash" size={15} />
        </button>
      </li>)}
    </ul>
  </>;
}
