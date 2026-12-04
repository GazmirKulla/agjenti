"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import s from "../lab.module.css";

/** Uploads a run.json the benchmark command line wrote; the server validates it and rebuilds its scorecard. */
export function RunUpload({ requests }: { requests: { id: string; label: string }[] }) {
  const router = useRouter();
  const [state, setState] = useState<{ busy: boolean; message: string | null; error: boolean }>({ busy: false, message: null, error: false });
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get("run");
    if (!(file instanceof File) || !file.size) return setState({ busy: false, message: "Zgjidh skedarin run.json.", error: true });
    setState({ busy: true, message: null, error: false });
    try {
      const run = JSON.parse(await file.text()) as unknown;
      const response = await fetch("/api/admin/intelligence-lab/runs", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ run, requestId: form.get("request") || undefined }) });
      const result = await response.json().catch(() => ({})) as { error?: string; stored?: boolean };
      if (!response.ok) return setState({ busy: false, message: result.error ?? "Ekzekutimi nuk u ruajt.", error: true });
      setState({ busy: false, message: result.stored ? "Ekzekutimi u ruajt." : "Ky ekzekutim ishte ruajtur më parë.", error: false });
      router.refresh();
    } catch { setState({ busy: false, message: "Skedari nuk lexohet si JSON.", error: true }); }
  }
  return <form className={s.form} onSubmit={submit}>
    <label>Skedari run.json<input type="file" name="run" accept="application/json,.json" required /></label>
    {requests.length > 0 && <label>Kërkesa që përmbush (opsionale)<select name="request" defaultValue=""><option value="">Asnjë</option>{requests.map(r => <option key={r.id} value={r.id}>{r.label}</option>)}</select></label>}
    <div className={s.row}><button type="submit" className="btn btn-primary" disabled={state.busy}>{state.busy ? "Duke ruajtur…" : "Ngarko ekzekutimin"}</button>
      {state.message && <span role={state.error ? "alert" : "status"} className={state.error ? undefined : s.muted}>{state.message}</span>}</div>
  </form>;
}
