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
  const [message, setMessage] = useState<{ error?: string; success?: string }>({});

  async function sync() {
    setBusy(true);
    setMessage({});
    try {
      const res = await fetch(`/api/businesses/${businessId}/orders/sync`, { method: "POST" });
      const json = (await res.json().catch(() => ({}))) as Summary;
      if (!res.ok) throw new Error(json.error || t("Porositë nuk u sinkronizuan."));
      const parts = [
        json.synced ? `${json.synced} ${t("u përditësuan")}` : "",
        json.removed ? `${json.removed} ${t("u fshinë në web")}` : "",
        `${json.unchanged} ${t("pa ndryshim")}`,
        json.unread || json.failed ? `${json.unread + json.failed} ${t("nuk u lexuan")}` : "",
        json.left ? `${json.left} ${t("mbetën: shtyp sërish")}` : "",
      ].filter(Boolean);
      const text = `${t("U kontrolluan")} ${json.checked}: ${parts.join(" · ")}.`;
      if (json.unread || json.failed) setMessage({ error: text });
      else setMessage({ success: text });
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
      {(message.error || message.success) && (
        <p role={message.error ? "alert" : "status"} className={message.error ? "smart-form-error" : "smart-form-success"}>{message.error ?? message.success}</p>
      )}
    </>
  );
}
