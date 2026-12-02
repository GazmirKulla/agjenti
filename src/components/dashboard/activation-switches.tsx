"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { saveAgentBehavior } from "@/lib/agents/behavior-actions";
import { saveAgentBooking } from "@/lib/calendar/actions";
import type { ActivationSwitches as Switches } from "@/lib/orchestration/automatic-process";

/**
 * What the agent does by itself, three switches in one place (Kanalet and the "Aktivizo" step):
 * the automatic replies, the orders (when there are products) and the bookings (when there are services).
 * The replies keep their own activation (test reminder, what is missing), passed in by the panel.
 */
export function ActivationSwitches({ slug, switches, replies }: {
  slug: string;
  switches: Switches | null | undefined;
  replies: { on: boolean; pending: boolean; disabled: boolean; hint?: string; onChange: (next: boolean) => void };
}) {
  const router = useRouter();
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [pending, start] = useTransition();
  const save = (run: () => Promise<{ error?: string; success?: string }>) => start(async () => {
    setMessage(null);
    const result = await run().catch((): { error?: string; success?: string } => ({ error: "Ndryshimi nuk u ruajt." }));
    setMessage(result.error ? { text: result.error, error: true } : { text: result.success ?? "U ruajt." });
    if (!result.error) router.refresh();
  });

  return (
    <div className="activation-switches">
      <label className="toggle-label">
        <span>Përgjigjet automatike<small>{replies.hint ?? "Agjenti u përgjigjet vetë mesazheve të reja në kanalet e lidhura."}</small></span>
        <input className="switch-input" type="checkbox" checked={replies.on} disabled={replies.pending || (!replies.on && replies.disabled)}
          onChange={event => replies.onChange(event.target.checked)} />
      </label>
      {switches?.orders && (
        <label className="toggle-label">
          <span>Porositë<small>{switches.orders.on ? "Agjenti merr porosi për produktet aktive dhe konfirmon me klientin para çdo porosie."
            : "Agjenti u jep klientëve vetëm informacion për produktet; porositë i merr stafi."}</small></span>
          <input className="switch-input" type="checkbox" checked={switches.orders.on} disabled={pending}
            onChange={event => save(() => saveAgentBehavior(slug, { orders: event.target.checked }))} />
        </label>
      )}
      {switches?.bookings && (
        <label className="toggle-label">
          <span>Rezervimet<small>{switches.bookings.on ? "Agjenti rezervon sipas orarit, për shërbimet që pranojnë rezervime, pas konfirmimit të klientit."
            : "Agjenti u jep klientëve vetëm informacion për shërbimet; rezervimet i merr stafi."}</small></span>
          <input className="switch-input" type="checkbox" checked={switches.bookings.on} disabled={pending}
            onChange={event => { const on = switches.bookings!.on; save(() => saveAgentBooking(slug, event.target.checked, on)); }} />
        </label>
      )}
      {message && <p className={message.error ? "ready-strip-error" : "auto-reply-ok"} role={message.error ? "alert" : "status"}>{message.text}</p>}
    </div>
  );
}
