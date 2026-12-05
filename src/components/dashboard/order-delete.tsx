"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useDashboardTranslator } from "@/components/dashboard/language";

/** "Fshi porosinë": the owner deletes an order for good after confirming; the server returns its stock. */
export function OrderDelete({ businessId, orderId, label }: { businessId: string; orderId: string; label: string }) {
  const t = useDashboardTranslator();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function remove() {
    if (!window.confirm(t("Fshi porosinë {label}? Fshirja është përfundimtare; stoku i saj kthehet.").replace("{label}", label))) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/businesses/${businessId}/orders/${orderId}`, { method: "DELETE" });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error || t("Porosia nuk u fshi. Provo përsëri."));
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Porosia nuk u fshi. Provo përsëri."));
      setBusy(false);
    }
  }
  return <div className="order-delete">
    <button type="button" className="btn btn-ghost order-delete-button" disabled={busy} onClick={() => void remove()}>{busy ? t("Duke fshirë…") : t("Fshi porosinë")}</button>
    {error && <p className="form-feedback form-feedback-error" role="alert">{error}</p>}
  </div>;
}
