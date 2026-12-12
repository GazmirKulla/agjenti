"use client";
import { useEffect, useState } from "react";
import { useFormStatus } from "react-dom";
import { useRouter } from "next/navigation";

/** Reads the page again while a test is open, so its progress shows without a reload. */
export function KeepFresh({ seconds = 5 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, seconds * 1000);
    return () => clearInterval(timer);
  }, [router, seconds]);
  return null;
}
const length = (ms: number) => { const total = Math.max(0, Math.round(ms / 1000)), minutes = Math.floor(total / 60); return minutes ? `${minutes} min ${total % 60} s` : `${total} s`; };
/** Time of a test: it runs while the test does. What is left is estimated from the conversations already done. */
export function Elapsed({ from, to, done, total }: { from: string; to: string | null; done: number; total: number }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (to) return;
    const tick = () => setNow(Date.now()), first = setTimeout(tick), timer = setInterval(tick, 1000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [to]);
  if (to) return <>Zgjati {length(Date.parse(to) - Date.parse(from))}</>;
  if (now === null) return null;
  const passed = now - Date.parse(from), left = done ? Math.ceil(passed / done * (total - done) / 60_000) : null;
  return <>Po punon prej {length(passed)}{left ? ` · edhe rreth ${left} min` : ""}</>;
}
export function Submit({ children, busy, primary = false }: { children: string; busy: string; primary?: boolean }) {
  const { pending } = useFormStatus();
  return <button className={`btn${primary ? " btn-primary" : ""}`} type="submit" disabled={pending}>{pending ? busy : children}</button>;
}
/** Choosing a business opens its page; without JavaScript the form's button does the same. */
export function BusinessPicker({ businesses, current }: { businesses: { id: string; name: string }[]; current?: string }) {
  const router = useRouter();
  return <select name="business" aria-label="Biznesi" defaultValue={current ?? ""} onChange={event => router.push(`/admin/intelligence-lab/business?business=${event.target.value}`)}>
    <option value="" disabled>Zgjidh biznesin</option>
    {businesses.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
  </select>;
}
