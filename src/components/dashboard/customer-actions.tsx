"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { manageCustomer } from "@/lib/customers/actions";
import type { CustomerAction } from "@/lib/customers/types";
import { Modal } from "@/components/modal/modal";
import { Icon } from "./icon";

/** One customer's row actions as icons: open the conversation and, for the owner, remove or delete (with a second step). */
export function CustomerActions({ slug, customerId, name, archived, orders, conversationHref, canManage }: {
  slug: string;
  customerId: string;
  name: string;
  archived: boolean;
  orders: number;
  conversationHref: string;
  canManage: boolean;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const run = (action: CustomerAction) => start(async () => {
    const result = await manageCustomer(slug, customerId, action);
    if (result.error) { setError(result.error); return; }
    setError("");
    setConfirming(false);
    router.refresh();
  });
  const archiveLabel = archived ? `Rikthe ${name} në listë` : `Hiq ${name} nga lista (nuk fshin asgjë)`;
  return (
    <>
      <div className="customer-row-actions">
        <Link className="customer-icon-btn" href={conversationHref} aria-label={`Hap bisedën me ${name}`} title="Hap bisedën">
          <Icon name="inbox" size={18} />
        </Link>
        {canManage && <>
          <button type="button" className={`customer-icon-btn${archived ? "" : " is-warning"}`} disabled={pending} onClick={() => run(archived ? "restore" : "archive")}
            aria-label={archiveLabel} title={archived ? "Rikthe në listë" : "Hiq nga lista (nuk fshin asgjë)"}>
            <Icon name={archived ? "history" : "archive"} size={18} />
          </button>
          <button type="button" className="customer-icon-btn is-danger" disabled={pending} onClick={() => { setError(""); setConfirming(true); }}
            aria-label={`Fshi përgjithmonë ${name}`} title="Fshi përgjithmonë">
            <Icon name="trash" size={18} />
          </button>
        </>}
      </div>
      {error && !confirming && <p role="alert" className="customer-actions-error">{error}</p>}
      {confirming && (
        <Modal size="sm" title={`Fshi përgjithmonë ${name}?`} dismissible={!pending} onClose={() => setConfirming(false)} footer={<>
          <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => setConfirming(false)}>Anulo</button>
          <button type="button" className="btn customer-actions-danger-solid" disabled={pending} onClick={() => run("delete")}>Po, fshije përgjithmonë</button>
        </>}>
          <div className="customer-delete-head">
            <span className="customer-delete-icon" aria-hidden><Icon name="trash" size={20} /></span>
            <p className="customer-actions-confirm-copy">
              Hiqen kontakti{orders ? ` dhe ${orders} porosi` : " dhe porositë e tij"}. Bisedat mbeten në Inbox. Ky veprim nuk kthehet mbrapsht.
            </p>
          </div>
          {error && <p role="alert" className="customer-actions-error">{error}</p>}
        </Modal>
      )}
    </>
  );
}
