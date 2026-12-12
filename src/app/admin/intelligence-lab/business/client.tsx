"use client";
import { useEffect } from "react";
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
