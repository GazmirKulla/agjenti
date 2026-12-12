/**
 * Phase 4b: a form for a registered operation (docs/research/assistant-phase4b-interaction-contract.md §3). The form is
 * presentation metadata over the operation's own catalog fields (operationCatalog): how each field is entered, its
 * label and whether the editor requires it. It validates nothing: a submission goes through prepareOperation and the
 * writer's own parser, exactly as a planner proposal does. Only the operations listed here can be offered as a form;
 * deletions, archives, bulk changes, messages, payments and publication are not.
 */
import { operationCatalog, type OperationKey } from "@/lib/actions/operations/catalog";
import { fieldLabel } from "@/lib/actions/operations/preview";

export type FormFieldType = "text" | "textarea" | "number" | "money" | "select" | "radio" | "checkbox" | "date" | "daterange" | "entity";
type FieldMeta = { type: FormFieldType; required?: boolean; min?: number; currencyField?: string; options?: "currencies" };
export type FormField = { key: string; label: string; type: FormFieldType; required: boolean; value?: string | number | boolean | null; min?: number;
  currencyField?: string; options?: { value: string; label: string }[] };
export type OperationFormDescriptor = { kind: "form"; operation: FormOperation; title: string; target?: string; fields: FormField[] };

const PRODUCT: Record<string, FieldMeta> = {
  name: { type: "text", required: true }, description: { type: "textarea" }, sku: { type: "text" },
  price_amount: { type: "money", min: 0, currencyField: "currency" }, currency: { type: "select", required: true, options: "currencies" }, is_active: { type: "checkbox" },
};
/** The operations a form may prepare, and how each of their catalog fields is entered (a subset of the catalog's fields). */
export const FORM_FIELDS = {
  "product.create": PRODUCT,
  "product.edit": PRODUCT,
  "knowledge.save": { title: { type: "text", required: true }, body: { type: "textarea", required: true }, is_active: { type: "checkbox" } },
} as const satisfies Partial<Record<OperationKey, Record<string, FieldMeta>>>;
export type FormOperation = keyof typeof FORM_FIELDS;
export const isFormOperation = (key: unknown): key is FormOperation => typeof key === "string" && Object.hasOwn(FORM_FIELDS, key);
/** Operations whose form acts on one existing record (its id is the form's target, never a field). */
export const TARGETED: Record<FormOperation, "required" | "optional" | "none"> = { "product.create": "none", "product.edit": "required", "knowledge.save": "optional" };

/** The form for an operation, with suggested or current values for its own fields only (any other key is dropped). */
export function operationForm(operation: FormOperation, values: Record<string, unknown>, options: { currencies: string[]; target?: string }): OperationFormDescriptor {
  const catalogFields: readonly string[] = operationCatalog[operation].fields;
  const fields = Object.entries(FORM_FIELDS[operation] as Record<string, FieldMeta>).filter(([key]) => catalogFields.includes(key)).map(([key, meta]): FormField => {
    const raw = values[key];
    const value = typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean" ? raw : raw === null ? null : undefined;
    return { key, label: fieldLabel(key), type: meta.type, required: meta.required ?? false, ...(value !== undefined ? { value } : {}),
      ...(meta.min !== undefined ? { min: meta.min } : {}), ...(meta.currencyField ? { currencyField: meta.currencyField } : {}),
      ...(meta.options === "currencies" ? { options: options.currencies.map(c => ({ value: c, label: c })) } : {}) };
  });
  return { kind: "form", operation, title: operationCatalog[operation].title, ...(options.target ? { target: options.target } : {}), fields };
}

/**
 * A submitted form as the operation's input: only the descriptor's fields, each as its type expects (money and numbers
 * as numbers, a checkbox as a boolean, empty text left out), with the target as the id. The writer validates the rest.
 */
export function formInput(form: Pick<OperationFormDescriptor, "operation" | "fields" | "target">, values: Record<string, unknown>): { ok: true; input: Record<string, unknown> } | { ok: false; field: string } {
  const byKey = new Map(form.fields.map(f => [f.key, f]));
  const input: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(values)) {
    const field = byKey.get(key);
    if (!field) return { ok: false, field: key };
    if (raw === null || raw === undefined || raw === "") continue;
    if (field.type === "checkbox") { if (typeof raw !== "boolean") return { ok: false, field: key }; input[key] = raw; continue; }
    if (field.type === "money" || field.type === "number") {
      const n = typeof raw === "number" ? raw : typeof raw === "string" && /^-?\d+(\.\d+)?$/.test(raw.trim()) ? Number(raw) : NaN;
      if (!Number.isFinite(n)) return { ok: false, field: key };
      input[key] = n; continue;
    }
    if (typeof raw !== "string" || raw.length > 8000) return { ok: false, field: key };
    if (field.options && !field.options.some(o => o.value === raw)) return { ok: false, field: key };
    input[key] = raw;
  }
  if (form.target) input.id = form.target;
  return { ok: true, input };
}
