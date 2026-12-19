"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useDashboardTranslator } from "@/components/dashboard/language";
import { productCurrencyLabel } from "@/lib/products/currencies";
import { placePrefillItems, type ItemSlot, type ShownItems } from "./order-prefill-lines";

async function post(url: string, body: object) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(json.error || "Veprimi dështoi.");
}

type PrefillField = { value: string; source: "agjenti" | "biseda" | "kanali"; evidence: string };
type DiscountKind = "per_item" | "order" | "percent";
type PrefillData = { fields: Partial<Record<string, PrefillField>>; productName: string | null; missing: string[]; workflowFields: string[]; scanned: number;
  /** The discount the business offered the customer in the conversation, with its words (order form). */
  discount?: { kind: DiscountKind; value: number; evidence: string } | null;
  /** Every item of the order the conversation names (order form); the first is also in fields.product_id and fields.quantity. */
  items?: PrefillItem[];
  /** The currency the order is paid in, from the conversation or the delivery country (order form). */
  currency?: PrefillField | null };
type PrefillItem = { productId: PrefillField; quantity: PrefillField | null; productName: string | null };
const discountKinds: Record<DiscountKind, string> = { per_item: "Për copë", order: "Për porosinë", percent: "Përqindje (%)" };

/** What comes off the items, as the server will compute it (the server's figure is the one saved). */
function discountAmount(kind: DiscountKind | "", value: string, items: number, quantity: number): number | null {
  const v = Number(value.replace(",", "."));
  if (!kind || !value.trim() || !Number.isFinite(v) || v <= 0 || kind === "percent" && v > 100) return null;
  return Math.round((kind === "per_item" ? v * quantity : kind === "order" ? v : items * v / 100) * 100) / 100;
}

/** Reads the conversation for a form (read-only) once it opens; `reload` reads it again. */
function usePrefill(base: string, form: "order" | "booking" | "customer", active: boolean) {
  const [state, setState] = useState<{ loading: boolean; data: PrefillData | null; error: string | null }>({ loading: false, data: null, error: null });
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    setState((current) => ({ ...current, loading: true, error: null }));
    fetch(`${base}/prefill?form=${form}`, { signal: controller.signal })
      .then(async (res) => {
        const json = (await res.json().catch(() => ({}))) as PrefillData & { error?: string };
        if (!res.ok) throw new Error(json.error || "Biseda nuk u lexua.");
        setState({ loading: false, data: json, error: null });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState({ loading: false, data: null, error: error instanceof Error ? error.message : "Biseda nuk u lexua." });
      });
    return () => controller.abort();
  }, [base, form, active, round]);
  return { ...state, reload: () => setRound((value) => value + 1) };
}

/** The order's items from a reading; a reading without the list gives the one product of its fields. */
function prefillItems(data: PrefillData | null): PrefillItem[] {
  if (!data) return [];
  if (data.items) return data.items;
  const product = data.fields.product_id;
  return product ? [{ productId: product, quantity: data.fields.quantity ?? null, productName: data.productName }] : [];
}

/** "Po lexoj bisedën…", what was filled and what is still missing. */
function PrefillStatus({ prefill }: { prefill: ReturnType<typeof usePrefill> }) {
  const t = useDashboardTranslator();
  const filled = prefill.data ? Object.keys(prefill.data.fields).length : 0;
  return (
    <div className={`smart-form-status${prefill.loading ? " is-loading" : ""}`} role="status" aria-live="polite">
      <span className="smart-form-status-icon" aria-hidden>✦</span>
      <div className="smart-form-status-copy">
        {prefill.loading ? (
          <strong>{t("Po lexoj bisedën…")}</strong>
        ) : prefill.error ? (
          <><strong>{t("Biseda nuk u lexua")}</strong><span>{t("Plotëso formën vetë ose provo përsëri.")}</span></>
        ) : prefill.data ? (
          <>
            <strong>{filled ? t("U plotësua nga biseda") : t("Biseda nuk kishte të dhëna për këtë formë")}</strong>
            {prefill.data.missing.length > 0 && <span>{t("Mungon")}: {prefill.data.missing.map((label) => t(label)).join(", ")}</span>}
            {filled > 0 && prefill.data.missing.length === 0 && <span>{t("Kontrolloji të dhënat dhe ruaje.")}</span>}
          </>
        ) : null}
      </div>
      {!prefill.loading && (
        <button type="button" className="btn btn-ghost smart-form-reload" onClick={prefill.reload}>
          {prefill.data || prefill.error ? t("Lexo përsëri") : t("Plotëso nga biseda")}
        </button>
      )}
    </div>
  );
}

/** A form label with a "Nga biseda" mark (and its quote) when the value came from the conversation. */
function SmartLabel({ label, field, children, wide }: { label: string; field?: PrefillField; children: React.ReactNode; wide?: boolean }) {
  const t = useDashboardTranslator();
  return (
    <label className={wide ? "smart-field is-wide" : "smart-field"}>
      <span className="smart-field-label">
        {t(label)}
        {field && (
          <span className="smart-field-badge" title={field.evidence ? `«${field.evidence}»` : undefined}>
            {field.source === "agjenti" ? t("Nga agjenti") : field.source === "kanali" ? t("Nga llogaria e bisedës") : t("Nga biseda")}
          </span>
        )}
      </span>
      {children}
    </label>
  );
}

/** Puts each reading into the form, except in fields the owner already changed. */
function useApplyPrefill<T extends Record<string, string>>(data: PrefillData | null, map: Partial<Record<keyof T, string>>, setValues: React.Dispatch<React.SetStateAction<T>>, initial: T) {
  const last = useRef(initial);
  useEffect(() => {
    if (!data) return;
    setValues((current) => {
      const next = { ...current };
      for (const [key, source] of Object.entries(map) as [keyof T, string][]) {
        const found = data.fields[source]?.value;
        const untouched = !String(current[key] ?? "").trim() || current[key] === last.current[key];
        if (found && untouched) next[key] = found as T[keyof T];
      }
      last.current = next;
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- applies once per reading
  }, [data]);
}

/** Creates the CRM customer from the details the agent collected; the owner can correct them first. */
export function SaveCustomerForm(props: { businessId: string; conversationId: string; name: string; phone: string }) {
  const t = useDashboardTranslator();
  const router = useRouter();
  const base = `/api/businesses/${props.businessId}/conversations/${props.conversationId}`;
  const [initial] = useState({ name: props.name, phone: props.phone });
  const [values, setValues] = useState(initial);
  const [asked, setAsked] = useState(false);
  // "Sugjerim nga Agjenti" links here (#ruaj-kontaktin): the form reads the conversation as if asked.
  const [linked] = useHashOpen("ruaj-kontaktin");
  const prefill = usePrefill(base, "customer", asked || linked);
  useApplyPrefill(prefill.data, { name: "name", phone: "phone" }, setValues, initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fields = prefill.data?.fields ?? {};
  return (
    <form
      id="ruaj-kontaktin"
      className="conversation-form smart-form"
      onSubmit={async (event) => {
        event.preventDefault();
        if (pending) return;
        setPending(true);
        setError(null);
        try {
          await post(`${base}/customer`, { name: values.name.trim(), phone: values.phone.trim() });
          router.refresh();
        } catch (e) {
          setError(e instanceof Error ? e.message : "Shtimi i klientit dështoi.");
        } finally {
          setPending(false);
        }
      }}
    >
      {asked || linked ? (
        <PrefillStatus prefill={prefill} />
      ) : (
        <button type="button" className="smart-form-start" onClick={() => setAsked(true)}>
          <span aria-hidden>✦</span> {t("Plotëso nga biseda")}
        </button>
      )}
      <div className="smart-form-grid">
        <SmartLabel label="Emri" field={fields.name}>
          <input className="field" value={values.name} maxLength={120} autoComplete="off" placeholder={t("Emri dhe mbiemri")} onChange={(e) => setValues({ ...values, name: e.target.value })} />
        </SmartLabel>
        <SmartLabel label="Telefoni" field={fields.phone}>
          <input className="field" type="tel" value={values.phone} maxLength={40} autoComplete="off" placeholder="+355…" onChange={(e) => setValues({ ...values, phone: e.target.value })} />
        </SmartLabel>
      </div>
      <button type="submit" className="btn btn-primary w-full" disabled={pending}>
        {pending ? t("Duke ruajtur…") : t("Ruaj si klient")}
      </button>
      {error && <p role="alert" className="smart-form-error">{t(error)}</p>}
    </form>
  );
}

export function CopyInvitationLink({ url }: { url: string }) {
  const t = useDashboardTranslator();
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-ghost w-full mt-3"
      onClick={() => {
        void navigator.clipboard?.writeText(url).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        });
      }}
    >
      {copied ? t("Linku u kopjua") : t("Kopjo linkun e ftesës")}
    </button>
  );
}

type DeclaredValue = { id: string; name: string };
type DeclaredField = { key: string; label: string; type: "text" | "number" | "boolean" | "date" | "choice" | "photo" | "file"; required: boolean; min?: number; max?: number; maxLength?: number; values?: DeclaredValue[];
  /** output: the business's own photo of the item (processed design), optional and never the customer's. */
  role?: "input" | "output" };
/** What the business website declares for a linked product: choices beyond the variant, extras and the data the order needs. */
type Declared = {
  options: { key: string; label: string; required: boolean; values: DeclaredValue[] }[];
  addons: { id: string; name: string; price: number; appliesToVariants?: string[]; prices?: Record<string, number> }[];
  fields: DeclaredField[];
};
type ProductOption = {
  id: string; name: string; price: number | null; currency: string | null; unit?: string | null;
  variants?: { id: string; label: string; price: number; externalId?: string | null; prices?: Record<string, number> }[];
  declared?: Declared; sendsToWebsite?: boolean; websiteDiscounts?: boolean;
  /** Other currencies it is sold in, with its own price in each (prices on the variants when it has them). */
  currencies?: string[]; prices?: Record<string, number>;
};
/** The currencies a product can be ordered in: its own first. */
const currenciesOf = (product: ProductOption) => [...(product.currency ? [product.currency] : []), ...(product.currencies ?? [])];
type Selection = { options: Record<string, string>; fields: Record<string, string | number | boolean>; files: Record<string, string[]>; addons: string[] };
const emptySelection = (): Selection => ({ options: {}, fields: {}, files: {}, addons: [] });
type Submission = { status: "local_only" | "pending_reconciliation" | "accepted" | "rejected"; externalOrderId?: string | null; reason?: string;
  /** The field the website refused, its label and the item (1-based), when the website named one. */
  field?: string; fieldLabel?: string; line?: number;
  /** What the website charges (items plus shipping) and its shipping, when it says so. */
  websiteTotal?: number; shipping?: number; currency?: string };

/** Uploads one reference photo to the conversation and returns its private path. */
async function uploadOrderFile(base: string, file: File): Promise<string> {
  const body = new FormData();
  body.append("file", file);
  const res = await fetch(`${base}/order-files`, { method: "POST", body });
  const json = (await res.json().catch(() => ({}))) as { path?: string; error?: string };
  if (!res.ok || !json.path) throw new Error(json.error || "Fotoja nuk u ngarkua.");
  return json.path;
}

type ChatPhoto = { id: string; createdAt: string; caption: string | null; byBusiness?: boolean };

/** Photos the customer sent in the conversation, read once while a photo field is shown. */
function useChatPhotos(base: string, active: boolean, business = false): ChatPhoto[] | null {
  const [photos, setPhotos] = useState<ChatPhoto[] | null>(null);
  useEffect(() => {
    if (!active) return;
    let current = true;
    fetch(`${base}/order-files${business ? "?from=all" : ""}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { photos?: ChatPhoto[] } | null) => current && setPhotos(Array.isArray(json?.photos) ? json.photos : []), () => current && setPhotos([]));
    return () => {
      current = false;
    };
  }, [base, active, business]);
  return photos;
}

/** Copies a conversation photo into the order's private files, so the website gets a lasting link. */
async function copyChatPhoto(base: string, photoId: string): Promise<string> {
  const res = await fetch(`${base}/order-files`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ photoId }) });
  const json = (await res.json().catch(() => ({}))) as { path?: string; error?: string };
  if (!res.ok || !json.path) throw new Error(json.error || "Fotoja nuk u ngarkua.");
  return json.path;
}

/** The choices, extras and fields a linked product needs, built from the website's declaration. */
function DeclaredInputs(props: {
  base: string; declared: Declared; variantExternalId: string | null; currency: string | null;
  /** Set when the order is in a currency other than the product's: an extra shows its own price in it. */
  otherCurrency?: boolean;
  selection: Selection; onChange: (next: Selection) => void;
}) {
  const t = useDashboardTranslator();
  const { declared, selection, onChange } = props;
  const [uploading, setUploading] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  // Which conversation photo became which stored file, per field: `${field}|${photoId}` → path.
  const [fromChat, setFromChat] = useState<Record<string, string>>({});
  // The business's own photo fields may also take the photos the business sent in the conversation.
  const chatPhotos = useChatPhotos(props.base, declared.fields.some((f) => f.type === "photo" || f.type === "file"), declared.fields.some((f) => f.role === "output"));
  // Uploads finish after other choices may have changed: always build on the latest selection.
  const latest = useRef(selection);
  useEffect(() => {
    latest.current = selection;
  });
  const addFiles = (key: string, added: string[]) => {
    const current = latest.current;
    onChange({ ...current, files: { ...current.files, [key]: [...(current.files[key] ?? []), ...added] } });
  };
  const toggleChatPhoto = async (key: string, photoId: string, max: number) => {
    const mark = `${key}|${photoId}`;
    const stored = fromChat[mark];
    if (stored) {
      const current = latest.current;
      onChange({ ...current, files: { ...current.files, [key]: (current.files[key] ?? []).filter((path) => path !== stored) } });
      setFromChat((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== mark)));
      return;
    }
    if ((latest.current.files[key] ?? []).length >= max) return;
    setUploading(key);
    setUploadError(null);
    try {
      const path = await copyChatPhoto(props.base, photoId);
      addFiles(key, [path]);
      setFromChat((current) => ({ ...current, [mark]: path }));
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : t("Fotoja nuk u ngarkua."));
    } finally {
      setUploading(null);
    }
  };
  const addons = declared.addons.filter((a) => !a.appliesToVariants || (props.variantExternalId && a.appliesToVariants.includes(props.variantExternalId)));
  if (!declared.options.length && !addons.length && !declared.fields.length) return null;
  const setField = (key: string, value: string | number | boolean | null) => {
    const fields = { ...selection.fields };
    if (value === null || value === "") delete fields[key];
    else fields[key] = value;
    onChange({ ...selection, fields });
  };
  return (
    <>
      {declared.options.map((o) => (
        <SmartLabel key={o.key} label={o.label}>
          <select className="field" value={selection.options[o.key] ?? ""} required={o.required}
            onChange={(e) => {
              const options = { ...selection.options };
              if (e.target.value) options[o.key] = e.target.value;
              else delete options[o.key];
              onChange({ ...selection, options });
            }}>
            <option value="">{t("Zgjidh")}</option>
            {o.values.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </SmartLabel>
      ))}
      {addons.map((a) => (
        <label key={a.id} className="smart-form-check">
          <input type="checkbox" checked={selection.addons.includes(a.id)}
            onChange={(e) => onChange({ ...selection, addons: e.target.checked ? [...selection.addons, a.id] : selection.addons.filter((id) => id !== a.id) })} />
          {a.name} · {props.otherCurrency ? (a.prices?.[props.currency ?? ""] != null ? `+${a.prices[props.currency ?? ""]} ${props.currency}` : t("pa çmim në këtë monedhë")) : `+${a.price} ${props.currency ?? ""}`}
        </label>
      ))}
      {declared.fields.map((f) => {
        if (f.type === "photo" || f.type === "file") {
          const paths = selection.files[f.key] ?? [];
          const max = Math.min(f.max ?? 5, 10);
          return (
            <SmartLabel key={f.key} label={`${f.label}${f.required ? " *" : ""}${f.role === "output" ? ` · ${t("foto e biznesit, opsionale")}` : ""}`} wide>
              <input className="field" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" multiple
                disabled={uploading === f.key || paths.length >= max}
                onChange={async (e) => {
                  const chosen = Array.from(e.target.files ?? []).slice(0, max - paths.length);
                  e.target.value = "";
                  if (!chosen.length) return;
                  setUploading(f.key);
                  setUploadError(null);
                  try {
                    const added: string[] = [];
                    for (const file of chosen) added.push(await uploadOrderFile(props.base, file));
                    addFiles(f.key, added);
                  } catch (err) {
                    setUploadError(err instanceof Error ? err.message : t("Fotoja nuk u ngarkua."));
                  } finally {
                    setUploading(null);
                  }
                }} />
              <span className="muted-copy">
                {uploading === f.key ? t("Duke ngarkuar…") : `${paths.length}/${max} ${t("foto")}`}
                {paths.length > 0 && (
                  <button type="button" className="btn btn-ghost" onClick={() => {
                    onChange({ ...selection, files: { ...selection.files, [f.key]: [] } });
                    setFromChat((current) => Object.fromEntries(Object.entries(current).filter(([mark]) => !mark.startsWith(`${f.key}|`))));
                  }}>{t("Hiq fotot")}</button>
                )}
              </span>
              {(f.role === "output" ? chatPhotos : chatPhotos?.filter((photo) => !photo.byBusiness))?.length ? (
                <>
                  <span className="muted-copy">{f.role === "output" ? t("Ose zgjidh nga fotot e bisedës:") : t("Ose zgjidh nga fotot që dërgoi klienti në bisedë:")}</span>
                  <div className="order-chat-photos">
                    {(f.role === "output" ? chatPhotos! : chatPhotos!.filter((photo) => !photo.byBusiness)).map((photo) => {
                      const chosen = Boolean(fromChat[`${f.key}|${photo.id}`]);
                      return (
                        <button key={photo.id} type="button" aria-pressed={chosen} title={photo.caption ?? new Date(photo.createdAt).toLocaleString()}
                          disabled={uploading !== null || (!chosen && paths.length >= max)}
                          onClick={() => void toggleChatPhoto(f.key, photo.id, max)}>
                          {/* eslint-disable-next-line @next/next/no-img-element -- private, same-origin preview behind the member check */}
                          <img src={`${props.base}/order-files?photo=${encodeURIComponent(photo.id)}`} alt={photo.caption || t("Foto nga biseda")} loading="lazy" />
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : null}
              {uploadError && <span role="alert" className="text-danger">{uploadError}</span>}
            </SmartLabel>
          );
        }
        const value = selection.fields[f.key];
        if (f.type === "boolean")
          return (
            <label key={f.key} className="smart-form-check">
              <input type="checkbox" checked={value === true} onChange={(e) => setField(f.key, e.target.checked ? true : null)} />
              {f.label}
            </label>
          );
        if (f.type === "choice")
          return (
            <SmartLabel key={f.key} label={f.label}>
              <select className="field" value={typeof value === "string" ? value : ""} required={f.required} onChange={(e) => setField(f.key, e.target.value)}>
                <option value="">{t("Zgjidh")}</option>
                {(f.values ?? []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
            </SmartLabel>
          );
        return (
          <SmartLabel key={f.key} label={f.label} wide={f.type === "text"}>
            <input className="field" type={f.type === "number" ? "number" : f.type === "date" ? "date" : "text"} required={f.required}
              maxLength={f.type === "text" ? f.maxLength ?? 500 : undefined} min={f.type === "number" ? f.min : undefined} max={f.type === "number" ? f.max : undefined}
              value={value === undefined ? "" : String(value)}
              onChange={(e) => setField(f.key, f.type === "number" ? (e.target.value === "" ? null : Number(e.target.value)) : e.target.value)} />
          </SmartLabel>
        );
      })}
    </>
  );
}

/** " Totali te webi: 2700 ALL (transporti 200)." when the website gave its total; whether the total includes shipping is the website's choice. */
function websiteTotal(submission: Submission, t: (text: string) => string): string {
  if (submission.websiteTotal === undefined) return "";
  const currency = submission.currency ? ` ${submission.currency}` : "";
  const shipping = submission.shipping ? ` (${t("transporti")} ${submission.shipping})` : "";
  return ` ${t("Totali te webi")}: ${submission.websiteTotal}${currency}${shipping}.`;
}

/** "Artikulli 2: mungon «Personazhi»." from the field the website named; empty when it named none. */
function refusedField(submission: Submission, t: (text: string) => string): string {
  if (!submission.field) return "";
  const label = submission.fieldLabel ?? submission.field;
  const missing = submission.reason?.startsWith("missing_");
  if (!submission.line) return ` ${missing ? t("Mungon") : t("Nuk pranohet")} «${label}».`;
  return ` ${t("Artikulli")} ${submission.line}: ${missing ? t("mungon") : t("nuk pranohet")} «${label}».`;
}

/** The result line after saving: local, sent to the website, refused or to be checked. */
function submissionMessage(submission: Submission | undefined, t: (text: string) => string): string {
  if (!submission || submission.status === "local_only")
    return submission?.reason
      ? t("Porosia u ruajt vetëm këtu: produkti nuk është i lidhur ose i rifreskuar nga webi, ndaj nuk u dërgua.")
      : t("Porosia u ruajt.");
  if (submission.status === "accepted")
    return `${t("Porosia u ruajt dhe u krijua te webi i biznesit.")}${submission.externalOrderId ? ` #${submission.externalOrderId}` : ""}${websiteTotal(submission, t)}`;
  if (submission.status === "rejected")
    return `${t("Porosia u ruajt, por webi i biznesit e refuzoi.")}${submission.reason === "price_changed" ? ` ${t("Çmimi ka ndryshuar: rifresko produktet nga webi.")}` : refusedField(submission, t) || (submission.reason ? ` (${submission.reason})` : "")}`;
  return t("Porosia u ruajt, por dërgimi te webi nuk u verifikua. Kontrollo te Porositë; mos e ridërgo.");
}

/**
 * The agent's order waiting for staff, when the business website needs photos: staff choose the photos
 * for each photo field (from the conversation or the device), then send. Prices and products stay the
 * agent's reviewed order; only the files are added, and the server checks each one.
 */
type PhotoField = { key: string; label: string; type: "photo" | "file"; required: boolean; min?: number; max?: number; role?: "input" | "output" };
export function ConfirmAgentOrder(props: {
  businessId: string; conversationId: string; process: string; actionId: string;
  photoFields: PhotoField[];
  /** An order of several items: staff choose each item's photos on its own. */
  items?: { instanceId: string; name: string; photoFields: PhotoField[] }[];
}) {
  const t = useDashboardTranslator();
  const router = useRouter();
  const base = `/api/businesses/${props.businessId}/conversations/${props.conversationId}`;
  const [selection, setSelection] = useState<Selection>(emptySelection);
  const [itemSelections, setItemSelections] = useState<Record<string, Selection>>({});
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const declared: Declared = { options: [], addons: [], fields: props.photoFields };
  const short = (fields: PhotoField[], chosen: Selection) => fields.filter((f) => (chosen.files[f.key]?.length ?? 0) < Math.max(f.min ?? 0, f.required ? 1 : 0));
  const items = props.items?.filter((item) => item.photoFields.length) ?? [];
  // The first photo still to choose, with the item it is for when the order has several items.
  const missing = items.length
    ? items.flatMap((item) => short(item.photoFields, itemSelections[item.instanceId] ?? emptySelection()).map((f) => ({ ...f, label: `${item.name}: ${f.label}` })))
    : short(props.photoFields, selection);
  async function send() {
    if (!window.confirm(t("Dërgo porosinë që përgatiti agjenti, me fotot e zgjedhura? Ky veprim nuk kthehet mbrapsht."))) return;
    setSending(true);
    setMessage(null);
    try {
      const res = await fetch(`${base}/orders`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(items.length
          ? { actionId: props.actionId, itemFiles: Object.fromEntries(items.map((item) => [item.instanceId, (itemSelections[item.instanceId] ?? emptySelection()).files])) }
          : { actionId: props.actionId, files: selection.files }) });
      const json = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: string; notice?: string; submissionStatus?: Submission["status"] };
      if (!res.ok && res.status !== 202) throw new Error(json.error || t("Porosia nuk u dërgua."));
      setMessage({ text: json.notice ?? (json.error || submissionMessage({ ...(json as Omit<Submission, "status">), status: json.submissionStatus ?? "pending_reconciliation" }, t)), error: false });
      router.refresh();
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : t("Porosia nuk u dërgua."), error: true });
    } finally {
      setSending(false);
    }
  }
  return (
    <div id="konfirmo-porosine" className="conversation-flag" role="group" aria-label={t("Konfirmo porosinë")}>
      <p>{t("Një porosi pret konfirmimin tënd")} ({props.process}). {t("Zgjidh fotot që shkojnë te webi i biznesit, pastaj dërgoje.")}</p>
      {items.length ? items.map((item) => (
        <fieldset key={item.instanceId} className="smart-form-group">
          <legend>{item.name}</legend>
          <div className="smart-form-grid">
            <DeclaredInputs base={base} declared={{ options: [], addons: [], fields: item.photoFields }} variantExternalId={null} currency={null}
              selection={itemSelections[item.instanceId] ?? emptySelection()}
              onChange={(chosen) => setItemSelections((current) => ({ ...current, [item.instanceId]: chosen }))} />
          </div>
        </fieldset>
      )) : (
        <div className="smart-form-grid">
          <DeclaredInputs base={base} declared={declared} variantExternalId={null} currency={null} selection={selection} onChange={setSelection} />
        </div>
      )}
      <button type="button" className="btn btn-primary" disabled={sending || missing.length > 0} onClick={() => void send()}>
        {sending ? t("Duke dërguar…") : t("Dërgo porosinë")}
      </button>
      {missing.length > 0 && <p className="muted-copy">{t("Zgjidh foton për")} «{missing[0].label}».</p>}
      {message && <p role={message.error ? "alert" : "status"} className={message.error ? "text-danger" : "muted-copy"}>{message.text}</p>}
    </div>
  );
}

/** Opens the form when the menu links to it (#krijo-porosi, #cakto-takim). */
function useHashOpen(id: string) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const sync = () => {
      if (window.location.hash === `#${id}`) setOpen(true);
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, [id]);
  return [open, setOpen] as const;
}

/** One item of the order being written: its own product, variant, choices and quantity. */
type OrderLine = {
  key: string; productId: string; chosenName: string | null; variantId: string; quantity: string;
  selection: Selection; product: ProductOption | null;
};
const MAX_ORDER_LINES = 10;
const newLine = (productId = "", quantity = "", chosenName: string | null = null): OrderLine => ({
  key: crypto.randomUUID(), productId, chosenName, variantId: "", quantity, selection: emptySelection(), product: null,
});

/**
 * Unit price with extras × quantity, as the server computes it, in the order's currency when it has one (the
 * business's own prices in it, never converted); null while it is not known or when there is no price in it.
 */
function linePrice(line: OrderLine, currency = ""): { total: number | null; currency: string | null } {
  const product = line.product;
  const other = Boolean(product && currency && currency !== product.currency);
  const variant = product?.variants?.find((v) => v.id === line.variantId);
  const base = other ? (variant ? variant.prices?.[currency] : product?.variants?.length ? null : product?.prices?.[currency]) ?? null
    : variant ? variant.price : product?.variants?.length ? null : product?.price ?? null;
  const chosen = (product?.declared?.addons ?? []).filter((a) => line.selection.addons.includes(a.id));
  const prices = chosen.map((a) => (other ? a.prices?.[currency] : a.price));
  const extras = prices.some((price) => price === undefined) ? null : prices.reduce<number>((sum, price) => sum + (price ?? 0), 0);
  const quantity = Number(line.quantity) || 1;
  return { total: base != null && extras != null ? Math.round((base + extras) * quantity * 100) / 100 : null, currency: other ? currency : product?.currency ?? null };
}

/** The body of one item for the order request. */
function lineBody(line: OrderLine) {
  const variant = line.product?.variants?.find((v) => v.id === line.variantId);
  return {
    productId: line.productId,
    ...(variant ? { variantId: variant.id } : {}),
    ...(line.product?.declared ? { selection: line.selection } : {}),
    quantity: Number(line.quantity) || 1,
  };
}

/** Search, product, variant, declared choices and quantity of one order item. */
function OrderLineEditor(props: {
  base: string; open: boolean; index: number; count: number; line: OrderLine;
  /** The item the conversation names for this line, marked while the line still holds it. */
  item?: PrefillItem;
  /** The order's currency, when the owner chose one other than the products' own. */
  currency: string;
  onChange: (update: (line: OrderLine) => OrderLine) => void; onRemove?: () => void;
}) {
  const t = useDashboardTranslator();
  const { base, line, onChange } = props;
  const [query, setQuery] = useState("");
  const [products, setProducts] = useState<ProductOption[]>([]);
  useEffect(() => {
    if (!props.open) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`${base}/products?q=${encodeURIComponent(query)}`, { signal: controller.signal })
        .then((res) => res.json())
        .then((json: { products?: ProductOption[] }) => setProducts(json.products ?? []))
        .catch(() => undefined);
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [props.open, query, base]);
  // A product chosen before the list loaded (prefill from the conversation) gets its details once it appears.
  const listed = products.find((p) => p.id === line.productId);
  useEffect(() => {
    if (listed && line.product?.id !== listed.id) onChange((current) => (current.productId === listed.id ? { ...current, product: listed } : current));
  }, [listed, line.product, onChange]);
  const selected = line.product?.id === line.productId ? line.product : listed;
  const variant = selected?.variants?.find((v) => v.id === line.variantId);
  const measure = selected?.unit ?? null;
  const { total, currency: lineCurrency } = linePrice({ ...line, product: selected ?? null }, props.currency);
  const other = Boolean(selected && props.currency && props.currency !== selected.currency);
  const fromChat = props.item && props.item.productId.value === line.productId ? props.item : undefined;
  return (
    <fieldset className="smart-form-group">
      <legend>{props.count > 1 ? `${t("Artikulli")} ${props.index + 1}` : t("Çfarë porositet")}</legend>
      <SmartLabel label="Produkti" field={fromChat?.productId} wide>
        <input className="field" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Kërko produktin")} aria-label={t("Kërko produktin")} />
        <select className="field" value={line.productId} required
          onChange={(e) => {
            const product = products.find((p) => p.id === e.target.value) ?? null;
            onChange((current) => ({ ...current, productId: e.target.value, chosenName: product?.name ?? null, product, variantId: "", selection: emptySelection() }));
          }}>
          <option value="">{t("Zgjidh produktin")}</option>
          {line.productId && !listed && <option value={line.productId}>{line.chosenName ?? selected?.name ?? t("Produkti i zgjedhur nga biseda")}</option>}
          {products.map((p) => (
            <option key={p.id} value={p.id}>{p.name}{p.price != null ? ` · ${p.price} ${p.currency ?? ""}${p.unit ? `/${p.unit}` : ""}` : ""}</option>
          ))}
        </select>
      </SmartLabel>
      {selected?.variants?.length ? (
        <SmartLabel label="Varianti">
          <select className="field" value={line.variantId} required
            onChange={(e) => {
              const variantId = e.target.value;
              onChange((current) => ({ ...current, variantId, selection: { ...current.selection, addons: [] } }));
            }}>
            <option value="">{t("Zgjidh variantin")}</option>
            {selected.variants.map((v) => <option key={v.id} value={v.id}>{v.label} · {other ? (v.prices?.[props.currency] != null ? `${v.prices[props.currency]} ${props.currency}` : t("pa çmim në këtë monedhë"))
              : `${v.price} ${selected.currency ?? ""}`}</option>)}
          </select>
        </SmartLabel>
      ) : null}
      {selected?.declared && (
        <DeclaredInputs base={base} declared={selected.declared} variantExternalId={variant?.externalId ?? null}
          currency={other ? props.currency : selected.currency} otherCurrency={other} selection={line.selection} onChange={(selection) => onChange((current) => ({ ...current, selection }))} />
      )}
      <SmartLabel label={measure ? `${t("Sasia")} (${measure})` : "Sasia"} field={fromChat?.quantity && fromChat.quantity.value === line.quantity ? fromChat.quantity : undefined}>
        <input className="field" type="number" inputMode={measure ? "decimal" : "numeric"} min={measure ? 0.001 : 1} max={measure ? 100000 : 999} step={measure ? 0.001 : 1}
          value={line.quantity} placeholder="1" onChange={(e) => {
            const quantity = e.target.value;
            onChange((current) => ({ ...current, quantity }));
          }} />
      </SmartLabel>
      {total != null && props.count > 1 && <p className="muted-copy">{t("Shuma e artikullit")}: {total} {lineCurrency}</p>}
      {other && total == null && (!selected?.variants?.length || line.variantId) && <p role="alert" className="smart-form-error">{t("Ky artikull nuk ka çmim në monedhën e zgjedhur.")}</p>}
      {props.onRemove && (
        <button type="button" className="btn btn-ghost" onClick={props.onRemove}>{t("Hiq artikullin")}</button>
      )}
    </fieldset>
  );
}

type DeliveryMethod = { id: string; label: string; feeMode: string; fields: { key: string; label: string; required: boolean }[];
  zones: { id: string; label: string }[]; payments: { id: string; label: string }[] };
type DeliveryQuote = { ok: true; fee: number; currency: string | null; itemsTotal: number; city: string | null; fulfillment: Record<string, unknown> }
  | { ok: false; error: string; places?: string[] };

/**
 * The order's delivery: the business's methods (read when the form opens) and the fee the server computes for the
 * items and the customer's place, as the order will keep it. A quote belongs to the exact request it answered.
 */
function useDeliveryMethods(base: string, open: boolean) {
  const [methods, setMethods] = useState<DeliveryMethod[] | null>(null);
  useEffect(() => {
    if (!open || methods) return;
    fetch(`${base}/order/delivery`).then((res) => res.json()).then((json: { methods?: DeliveryMethod[] }) => setMethods(json.methods ?? []))
      .catch(() => setMethods([]));
  }, [base, open, methods]);
  return methods;
}
function useDeliveryQuote(base: string, request: Record<string, unknown> | null) {
  const [quote, setQuote] = useState<{ key: string; result: DeliveryQuote } | null>(null);
  const [loading, setLoading] = useState(false);
  const key = request ? JSON.stringify(request) : "";
  useEffect(() => {
    if (!key) return;
    let live = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`${base}/order/delivery`, { method: "POST", headers: { "Content-Type": "application/json" }, body: key });
        const result = (await res.json().catch(() => ({ ok: false, error: "Tarifa nuk u llogarit. Provo përsëri." }))) as DeliveryQuote;
        if (live) setQuote({ key, result });
      } catch {
        if (live) setQuote({ key, result: { ok: false, error: "Tarifa nuk u llogarit. Provo përsëri." } });
      } finally {
        if (live) setLoading(false);
      }
    }, 600);
    return () => { live = false; clearTimeout(timer); };
  }, [base, key]);
  return { quote: quote && quote.key === key ? quote.result : null, loading: Boolean(key) && (loading || quote?.key !== key) };
}

/** A LOCAL order from this conversation, with one or more items; the server takes the prices from the catalog. */
export function ManualOrderForm(props: {
  businessId: string;
  conversationId: string;
  productId: string | null;
  productName: string | null;
  quantity: number;
  customer: { name: string; phone: string; city: string; address: string };
  /** Customer details the business made optional; the name is always required. */
  optionalCustomer?: string[];
}) {
  const t = useDashboardTranslator();
  const router = useRouter();
  const base = `/api/businesses/${props.businessId}/conversations/${props.conversationId}`;
  const [open, setOpen] = useHashOpen("krijo-porosi");
  const prefill = usePrefill(base, "order", open);
  const [initial] = useState({
    name: props.customer.name,
    phone: props.customer.phone,
    city: props.customer.city,
    address: props.customer.address,
    note: "",
  });
  const [values, setValues] = useState(initial);
  const [lines, setLines] = useState<OrderLine[]>(() => [newLine(props.productId ?? "", props.productId ? String(props.quantity) : "", props.productName)]);
  useApplyPrefill(prefill.data, { name: "name", phone: "phone", city: "city", address: "address", note: "note" }, setValues, initial);
  // The items the conversation names fill the lines, item n into line n, except lines the owner already changed.
  const shownItems = useRef<ShownItems>(lines[0].productId ? { [lines[0].key]: { productId: lines[0].productId, quantity: lines[0].quantity } } : {});
  const items = prefillItems(prefill.data);
  useEffect(() => {
    if (!items.length) return;
    const names = new Map(items.map((item) => [item.productId.value, item.productName]));
    setLines((current) => {
      const placed = placePrefillItems(current, items.map((item): ItemSlot => ({ productId: item.productId.value, quantity: item.quantity?.value ?? "" })), shownItems.current, {
        slot: (line) => ({ productId: line.productId, quantity: line.quantity }),
        fill: (line, item) => line && line.productId === item.productId ? { ...line, quantity: item.quantity, chosenName: line.chosenName ?? names.get(item.productId) ?? null }
          : { ...newLine(item.productId, item.quantity, names.get(item.productId) ?? null), ...(line ? { key: line.key } : {}) },
        max: MAX_ORDER_LINES,
      });
      shownItems.current = placed.shown;
      return placed.lines;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- applies once per reading
  }, [prefill.data]);
  // The discount: read from the conversation (the owner sees its words) or typed; the owner's change always wins.
  const [discount, setDiscount] = useState<{ kind: DiscountKind | ""; value: string; evidence: string; touched: boolean }>({ kind: "", value: "", evidence: "", touched: false });
  useEffect(() => {
    const found = prefill.data?.discount;
    if (found) setDiscount((current) => current.touched ? current : { kind: found.kind, value: String(found.value), evidence: found.evidence, touched: false });
  }, [prefill.data]);
  const changeDiscount = (patch: Partial<typeof discount>) => setDiscount((current) => ({ ...current, ...patch, evidence: "", touched: true }));
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ error?: string; success?: string }>({});
  const updateLine = useCallback((key: string) => (update: (line: OrderLine) => OrderLine) =>
    setLines((current) => current.map((line) => (line.key === key ? update(line) : line))), []);
  // The order's currency: offered when every chosen product has its own price in more than one (no conversion).
  const [currencyChoice, setCurrencyChoice] = useState("");
  // The currency read from the conversation (or the delivery country's) until the owner picks one.
  const [currencyTouched, setCurrencyTouched] = useState(false);
  useEffect(() => {
    const found = prefill.data?.currency;
    if (found && !currencyTouched) setCurrencyChoice(found.value);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- applies once per reading
  }, [prefill.data]);
  const chosenProducts = lines.flatMap((line) => (line.product ? [line.product] : []));
  const offeredCurrencies = chosenProducts.length ? currenciesOf(chosenProducts[0]).filter((code) => chosenProducts.every((p) => currenciesOf(p).includes(code))) : [];
  const orderCurrency = offeredCurrencies.length > 1 && offeredCurrencies.includes(currencyChoice) ? currencyChoice : "";
  const prices = lines.map((line) => linePrice(line, orderCurrency));
  const currencies = new Set(prices.map((p) => p.currency).filter(Boolean));
  const total = prices.every((p) => p.total != null) && currencies.size <= 1
    ? Math.round(prices.reduce((sum, p) => sum + (p.total ?? 0), 0) * 100) / 100 : null;
  const allSend = lines.every((line) => line.product?.sendsToWebsite);
  // An order sent to the business website is priced there: a discount goes with it only when the website accepts discounts.
  const toWebsite = lines.some((line) => line.product?.sendsToWebsite && !line.product.websiteDiscounts);
  const quantity = lines.reduce((sum, line) => sum + (line.productId ? Number(line.quantity) || 1 : 0), 0);
  const off = !toWebsite && total != null ? discountAmount(discount.kind, discount.value, total, quantity) : null;
  const tooMuch = off != null && total != null && off > total;
  const discountBody = !toWebsite && discount.kind && off != null
    ? { kind: discount.kind, value: Number(discount.value.replace(",", ".")), ...(discount.evidence ? { evidence: discount.evidence } : {}) } : null;
  // Delivery: a method of the business (the only one is chosen for the owner), its details and the fee.
  const [delivery, setDelivery] = useState<{ methodId: string | null; zoneId: string; paymentId: string; extra: Record<string, string> }>({ methodId: null, zoneId: "", paymentId: "", extra: {} });
  const deliveryFields = (method: DeliveryMethod) => Object.fromEntries(method.fields.map((f) => [f.key,
    f.key === "city" ? values.city : f.key === "address" ? values.address : delivery.extra[f.key] ?? ""]));
  const ready = lines.every((line) => line.productId && line.product && (!line.product.variants?.length || line.variantId));
  // The fee is asked once the items and the method's required details are there; until then a hint says what is missing.
  const missingDetails = (method: DeliveryMethod) => method.fields.filter((f) => f.required && !String(deliveryFields(method)[f.key] ?? "").trim()).map((f) => f.label);
  const deliveryRequestFor = (method: DeliveryMethod | undefined) => method && ready && !missingDetails(method).length
    && (!method.zones.length || delivery.zoneId) && (method.payments.length < 2 || delivery.paymentId) ? {
    lines: lines.map(lineBody), methodId: method.id, fields: deliveryFields(method),
    ...(delivery.zoneId ? { zoneId: delivery.zoneId } : {}), ...(delivery.paymentId ? { paymentId: delivery.paymentId } : {}),
    ...(orderCurrency ? { currency: orderCurrency } : {}),
  } : null;
  const methods = useDeliveryMethods(base, open);
  const methodId = delivery.methodId ?? (methods?.length === 1 ? methods[0].id : "");
  const method = methods?.find((m) => m.id === methodId);
  const shipping = useDeliveryQuote(base, deliveryRequestFor(method));
  const quote = method ? shipping.quote : null;
  const fee = quote?.ok ? quote.fee : null;
  const deliveryBlocked = Boolean(method) && fee == null;
  const fields = prefill.data?.fields ?? {};
  const set = (key: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setValues({ ...values, [key]: event.target.value });
  const confirmText = allSend
    ? lines.length > 1
      ? t("Ruaj porosinë me {n} artikuj? Ruhet te Porositë dhe krijohet një herë te webi i biznesit.").replace("{n}", String(lines.length))
      : t("Ruaj porosinë? Ruhet te Porositë dhe krijohet një herë te webi i biznesit.")
    : lines.some((line) => line.product?.sendsToWebsite)
      ? t("Ruaj porosinë? Ruhet si e konfirmuar te Porositë. Një artikull nuk është i lidhur me webin, ndaj e gjithë porosia mbetet vetëm këtu.")
      : t("Ruaj porosinë? Ruhet si e konfirmuar te Porositë; nuk dërgohet në sistem të jashtëm.");
  return (
    <details id="krijo-porosi" className="conversation-action" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{t("Krijo porosi")}</summary>
      <form
        className="conversation-form smart-form"
        onSubmit={async (event) => {
          event.preventDefault();
          if (pending) return;
          if (!window.confirm(confirmText)) return;
          setPending(true);
          setMessage({});
          try {
            const res = await fetch(`${base}/order`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
              lines: lines.map(lineBody),
              customer: { name: values.name, phone: values.phone, city: quote?.ok && quote.city ? quote.city : values.city, address: values.address },
              note: values.note,
              ...(method && quote?.ok ? { fulfillment: quote.fulfillment } : {}),
              requestKey,
              ...(discountBody ? { discount: discountBody } : {}),
              ...(orderCurrency ? { currency: orderCurrency } : {}),
            }) });
            const json = (await res.json().catch(() => ({}))) as { error?: string; submission?: Submission };
            if (!res.ok) throw new Error(json.error || "Veprimi dështoi.");
            const text = submissionMessage(json.submission, t);
            setMessage(json.submission?.status === "rejected" || json.submission?.status === "pending_reconciliation" ? { error: text } : { success: text });
            setRequestKey(crypto.randomUUID());
            setLines([newLine()]);
            setValues((current) => ({ ...current, note: "" }));
            setDiscount({ kind: "", value: "", evidence: "", touched: true });
            router.refresh();
          } catch (e) {
            setMessage({ error: e instanceof Error ? e.message : "Porosia nuk u ruajt. Provo përsëri." });
          } finally {
            setPending(false);
          }
        }}
      >
        <PrefillStatus prefill={prefill} />
        {lines.map((line, index) => (
          <OrderLineEditor key={line.key} base={base} open={open} index={index} count={lines.length} line={line} item={items[index]} currency={orderCurrency}
            onChange={updateLine(line.key)}
            onRemove={lines.length > 1 ? () => setLines((current) => current.filter((l) => l.key !== line.key)) : undefined} />
        ))}
        {lines.length < MAX_ORDER_LINES && (
          <button type="button" className="btn btn-ghost w-full" onClick={() => setLines((current) => [...current, newLine()])}>
            {t("Shto artikull")}
          </button>
        )}
        {toWebsite ? (prefill.data?.discount ? <p className="smart-form-hint">{t("Në bisedë u ofrua një ulje, por webi i biznesit, ku dërgohet kjo porosi, nuk ka deklaruar ende që pranon ulje: zbatoje te webi.")} <q>{prefill.data.discount.evidence}</q></p> : null) : (
          <fieldset className="smart-form-group">
            <legend>{t("Ulja")}{discount.evidence && <span className="smart-field-badge" title={`«${discount.evidence}»`}>{t("Nga biseda")}</span>}</legend>
            <div className="smart-form-grid">
              <label className="smart-field">
                <span className="smart-field-label">{t("Lloji")}</span>
                <select className="field" value={discount.kind} onChange={(e) => changeDiscount({ kind: e.target.value as DiscountKind | "" })}>
                  <option value="">{t("Pa ulje")}</option>
                  {(Object.keys(discountKinds) as DiscountKind[]).map((kind) => <option key={kind} value={kind}>{t(discountKinds[kind])}</option>)}
                </select>
              </label>
              {discount.kind && (
                <label className="smart-field">
                  <span className="smart-field-label">{discount.kind === "percent" ? t("Përqindja") : t("Shuma")}</span>
                  <input className="field" inputMode="decimal" value={discount.value} maxLength={12} onChange={(e) => changeDiscount({ value: e.target.value })} />
                </label>
              )}
            </div>
            {discount.evidence && <p className="smart-form-hint">{t("Nga biseda:")} <q>{discount.evidence}</q></p>}
            {tooMuch && <p role="alert" className="smart-form-error">{t("Ulja është më e madhe se vlera e artikujve.")}</p>}
          </fieldset>
        )}
        {offeredCurrencies.length > 1 && (
          <label className="smart-field">
            <span className="smart-field-label">{t("Monedha")}</span>
            <select className="field" value={orderCurrency || offeredCurrencies[0]} onChange={(e) => { setCurrencyTouched(true); setCurrencyChoice(e.target.value); }}>
              {offeredCurrencies.map((code) => <option key={code} value={code}>{productCurrencyLabel(code)}</option>)}
            </select>
            {prefill.data?.currency && !currencyTouched && orderCurrency === prefill.data.currency.value
              ? <p className="smart-form-hint">{t("Nga biseda:")} <q>{prefill.data.currency.evidence}</q></p> : null}
          </label>
        )}
        {total != null && lines.some((line) => line.product) && (off != null && !tooMuch || fee != null
          ? <p className="smart-form-total">{t("Artikujt")}: {total}{off != null && !tooMuch ? <> · {t("Ulja")}: −{off}</> : null}{fee != null ? <> · {t("Dërgesa")}: {fee}</> : null} · {t("Totali")}: <strong>{Math.round((total - (off != null && !tooMuch ? off : 0) + (fee ?? 0)) * 100) / 100} {[...currencies][0] ?? ""}</strong></p>
          : <p className="smart-form-total">{t("Totali")}: <strong>{total} {[...currencies][0] ?? ""}</strong></p>
        )}
        <fieldset className="smart-form-group">
          <legend>{t("Klienti dhe dërgesa")}</legend>
          <div className="smart-form-grid">
            <SmartLabel label="Emri" field={fields.name}>
              <input className="field" value={values.name} maxLength={120} autoComplete="off" onChange={set("name")} required />
            </SmartLabel>
            <SmartLabel label="Telefoni" field={fields.phone}>
              <input className="field" type="tel" value={values.phone} maxLength={40} autoComplete="off" placeholder="+355…" onChange={set("phone")} required={!props.optionalCustomer?.includes("phone")} />
            </SmartLabel>
            {Boolean(methods?.length) && (
              <label className="smart-field">
                <span className="smart-field-label">{t("Dërgesa")}</span>
                <select className="field" value={methodId} onChange={(e) => setDelivery((current) => ({ ...current, methodId: e.target.value, zoneId: "", paymentId: "" }))}>
                  <option value="">{t("Pa dërgesë")}</option>
                  {methods!.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                </select>
              </label>
            )}
            {method && method.zones.length > 0 && (
              <label className="smart-field">
                <span className="smart-field-label">{t("Zona")}</span>
                <select className="field" value={delivery.zoneId} required onChange={(e) => setDelivery((current) => ({ ...current, zoneId: e.target.value }))}>
                  <option value="">{t("Zgjidh zonën")}</option>
                  {method.zones.map((z) => <option key={z.id} value={z.id}>{z.label}</option>)}
                </select>
              </label>
            )}
            {method && method.payments.length > 1 && (
              <label className="smart-field">
                <span className="smart-field-label">{t("Pagesa")}</span>
                <select className="field" value={delivery.paymentId} required onChange={(e) => setDelivery((current) => ({ ...current, paymentId: e.target.value }))}>
                  <option value="">{t("Zgjidh pagesën")}</option>
                  {method.payments.map((pm) => <option key={pm.id} value={pm.id}>{pm.label}</option>)}
                </select>
              </label>
            )}
            <SmartLabel label="Qyteti" field={fields.city}>
              <input className="field" value={values.city} maxLength={120} autoComplete="off" onChange={set("city")} required={Boolean(method?.fields.some((f) => f.key === "city" && f.required))} />
            </SmartLabel>
            <SmartLabel label="Adresa" field={fields.address}>
              <input className="field" value={values.address} maxLength={300} autoComplete="off" onChange={set("address")} required={Boolean(method?.fields.some((f) => f.key === "address" && f.required))} />
            </SmartLabel>
            {method?.fields.filter((f) => f.key !== "city" && f.key !== "address").map((f) => (
              <label key={f.key} className="smart-field">
                <span className="smart-field-label">{t(f.label)}</span>
                <input className="field" value={delivery.extra[f.key] ?? ""} maxLength={500} autoComplete="off" required={f.required}
                  onChange={(e) => setDelivery((current) => ({ ...current, extra: { ...current.extra, [f.key]: e.target.value } }))} />
              </label>
            ))}
          </div>
          {method && (shipping.loading && !quote ? <p className="smart-form-hint">{t("Po llogaritet tarifa e dërgesës…")}</p>
            : quote?.ok ? <p className="smart-form-hint">{t("Dërgesa")}: <strong>{quote.fee} {quote.currency ?? ""}</strong>{quote.city ? ` · ${quote.city}` : ""}</p>
            : quote && !quote.ok ? <div role="alert" className="smart-form-error">
              <p>{t(quote.error)}</p>
              {quote.places?.length ? <div className="smart-form-choices">{quote.places.map((label) => (
                <button key={label} type="button" className="btn btn-ghost" onClick={() => setValues((current) => ({ ...current, city: label }))}>{label}</button>
              ))}</div> : null}
            </div>
            : !ready ? <p className="smart-form-hint">{t("Zgjidh produktet për të llogaritur tarifën e dërgesës.")}</p>
            : missingDetails(method).length ? <p className="smart-form-hint">{t("Për tarifën e dërgesës plotëso")}: {missingDetails(method).map((label) => t(label)).join(", ")}.</p> : null)}
          <SmartLabel label="Shënim" field={fields.note} wide>
            <textarea className="field" rows={2} value={values.note} maxLength={1000} placeholder={t("Masa, ngjyra, koha e dërgesës…")} onChange={set("note")} />
          </SmartLabel>
        </fieldset>
        <button type="submit" className="btn btn-primary w-full" disabled={pending || lines.some((line) => !line.productId) || tooMuch || deliveryBlocked || Boolean(discount.kind) && off == null && !toWebsite
          || Boolean(orderCurrency) && prices.some((price, i) => price.total == null && Boolean(lines[i].product) && (!lines[i].product?.variants?.length || Boolean(lines[i].variantId)))}>
          {pending ? t("Duke ruajtur…") : t("Ruaj porosinë")}
        </button>
        {message.error && <p role="alert" className="smart-form-error">{t(message.error)}</p>}
        {message.success && <p role="status" className="smart-form-success">{t(message.success)}</p>}
      </form>
    </details>
  );
}

/** An appointment from this conversation through the Calendar's own checks. */
export function BookingForm(props: {
  businessId: string;
  conversationId: string;
  services: { id: string; name: string }[];
  serviceId: string | null;
  date: string | null;
  time: string | null;
  name: string;
  contact: string;
}) {
  const t = useDashboardTranslator();
  const router = useRouter();
  const base = `/api/businesses/${props.businessId}/conversations/${props.conversationId}`;
  const [open, setOpen] = useHashOpen("cakto-takim");
  const prefill = usePrefill(base, "booking", open);
  const [initial] = useState({
    serviceId: props.serviceId && props.services.some((s) => s.id === props.serviceId) ? props.serviceId : "",
    date: props.date ?? "",
    time: props.time ?? "",
    name: props.name,
    contact: props.contact,
    notes: "",
  });
  const [form, setForm] = useState(initial);
  useApplyPrefill(prefill.data, { serviceId: "service_id", date: "date", time: "time", name: "name", contact: "phone", notes: "note" }, setForm, initial);
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ error?: string; success?: string }>({});
  const fields = prefill.data?.fields ?? {};
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm({ ...form, [key]: event.target.value });
  return (
    <details id="cakto-takim" className="conversation-action" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{t("Cakto takim")}</summary>
      <form
        className="conversation-form smart-form"
        onSubmit={async (event) => {
          event.preventDefault();
          if (pending) return;
          setPending(true);
          setMessage({});
          try {
            const res = await fetch(`${base}/booking`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ ...form, requestKey }),
            });
            const json = (await res.json().catch(() => ({}))) as { error?: string; warning?: string };
            if (!res.ok) throw new Error(json.error || "Takimi nuk u ruajt.");
            setMessage({ success: json.warning || "Takimi u ruajt." });
            setRequestKey(crypto.randomUUID());
            router.refresh();
          } catch (e) {
            setMessage({ error: e instanceof Error ? e.message : "Takimi nuk u ruajt." });
          } finally {
            setPending(false);
          }
        }}
      >
        <PrefillStatus prefill={prefill} />
        <fieldset className="smart-form-group">
          <legend>{t("Takimi")}</legend>
          <SmartLabel label="Shërbimi" field={fields.service_id} wide>
            <select className="field" value={form.serviceId} onChange={set("serviceId")} required>
              <option value="">{t("Zgjidh shërbimin")}</option>
              {props.services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </SmartLabel>
          <div className="smart-form-grid">
            <SmartLabel label="Data" field={fields.date}>
              <input className="field" type="date" value={form.date} onChange={set("date")} required />
            </SmartLabel>
            <SmartLabel label="Ora" field={fields.time}>
              <input className="field" type="time" value={form.time} onChange={set("time")} required />
            </SmartLabel>
          </div>
        </fieldset>
        <fieldset className="smart-form-group">
          <legend>{t("Klienti")}</legend>
          <div className="smart-form-grid">
            <SmartLabel label="Emri" field={fields.name}>
              <input className="field" value={form.name} maxLength={120} autoComplete="off" onChange={set("name")} required />
            </SmartLabel>
            <SmartLabel label="Kontakti" field={fields.phone}>
              <input className="field" value={form.contact} maxLength={200} autoComplete="off" placeholder={t("Telefoni ose email-i")} onChange={set("contact")} />
            </SmartLabel>
          </div>
          <SmartLabel label="Shënim" field={fields.note} wide>
            <textarea className="field" rows={2} value={form.notes} maxLength={1000} onChange={set("notes")} />
          </SmartLabel>
        </fieldset>
        <button type="submit" className="btn btn-primary w-full" disabled={pending || !form.serviceId}>
          {pending ? t("Duke ruajtur…") : t("Ruaj takimin")}
        </button>
        {message.error && <p role="alert" className="smart-form-error">{t(message.error)}</p>}
        {message.success && <p role="status" className="smart-form-success">{t(message.success)}</p>}
      </form>
    </details>
  );
}
