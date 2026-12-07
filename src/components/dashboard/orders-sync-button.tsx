"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Icon } from "@/components/dashboard/icon";
import { useDashboardTranslator } from "@/components/dashboard/language";

type Summary = { checked: number; synced: number; removed: number; unchanged: number; unread: number; failed: number; left: number; error?: string };

/** "Sinkronizo": reads again the orders on the business website and shows what changed. */
export function OrdersSyncButton({ businessId }: { businessId: string }) {
  const t = useDashboardTranslator();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error?: string }>({});

  async function sync() {
    setBusy(true);
    setMessage({});
    try {
      // Orders not reached within one request's time are read by the next one (a few rounds at most).
      let json = {} as Summary;
      for (let round = 0; round < 4; round++) {
        const res = await fetch(`/api/businesses/${businessId}/orders/sync`, { method: "POST" });
        const answer = (await res.json().catch(() => ({}))) as Summary;
        if (!res.ok) throw new Error(answer.error || t("Porositë nuk u sinkronizuan."));
        json = { ...answer, synced: (json.synced ?? 0) + answer.synced, removed: (json.removed ?? 0) + answer.removed,
          unread: (json.unread ?? 0) + answer.unread, failed: (json.failed ?? 0) + answer.failed };
        if (!answer.left) break;
      }
      // Only the button: what changed shows in the list itself; a failure is said, never hidden.
      if (json.unread || json.failed) setMessage({ error: t("Disa porosi nuk u lexuan nga webi. Provo përsëri.") });
      if (json.synced || json.removed) router.refresh();
    } catch (e) {
      setMessage({ error: e instanceof Error ? e.message : t("Porositë nuk u sinkronizuan.") });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void sync()}
        title={t("Lexo sërish porositë te webi i biznesit dhe merr ndryshimet")}>
        <Icon name="refresh" size={16} />{busy ? t("Duke sinkronizuar…") : t("Sinkronizo")}
      </button>
      {message.error && <p role="alert" className="smart-form-error">{message.error}</p>}
    </>
  );
}
