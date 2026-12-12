/**
 * Phase 4b: the server's calculation and form descriptors (calculation-reader.ts, operation-forms.ts) as the
 * presentation protocol's own datasets, so they are composed, validated, stored and shown like every other dataset.
 * The dataset is what the owner sees and what history keeps; the signed descriptor stays beside it in the live reply
 * only (PlanResult.calculations / form), so a reloaded reply shows the values and never prepares anything.
 */
import { CALCULATOR_SPECS } from "@/lib/calculations";
import { readSurface } from "@/lib/presentation/validate";
import { SURFACE_VERSION, type DatasetOf, type FormField, type Surface } from "@/lib/presentation/protocol";
import type { CalculationDescriptor } from "./calculation-reader";
import type { OperationFormDescriptor } from "./operation-forms";

type Provenance = DatasetOf<"calculation">["provenance"];

/** What the owner chooses to turn a calculation into a change (apply in the descriptor). */
const APPLY_LABEL: Record<NonNullable<CalculationDescriptor["apply"]>["operation"], string> = { "product.edit": "Përgatit çmimin e ri" };

export function calculationDataset(d: CalculationDescriptor, provenance: Provenance, subject?: string): DatasetOf<"calculation"> {
  const spec = CALCULATOR_SPECS[d.calculator];
  const currency = d.currency ?? undefined;
  const money = (unit: string) => unit === "money" && currency ? { currency } : {};
  return {
    shape: "calculation", provenance, calculator: d.calculator,
    label: subject ? `${spec.label}: ${subject}`.slice(0, 200) : spec.label,
    inputs: Object.entries(d.inputs).map(([key, i]) => ({ key, label: i.label, unit: i.unit, ...money(i.unit), value: i.value,
      origin: i.source, editable: i.editable, ...(i.min !== undefined ? { min: i.min } : {}), ...(i.max !== undefined ? { max: i.max } : {}) })),
    outputs: (Object.entries(spec.outputs) as [string, { label: string; unit: "money" | "percent" | "count" }][]).map(([key, o]) =>
      ({ key, label: o.label, unit: o.unit, ...money(o.unit), value: d.outputs[key] ?? null })),
    ...(d.apply ? { action: { operation: d.apply.operation, label: APPLY_LABEL[d.apply.operation] } } : {}),
    ...(d.currency ? { note: `Në ${d.currency}; pa konvertim monedhe.` } : {}),
  };
}

/** The form as the protocol's fields: a select another field takes its currency from is a currency choice. */
export function formDataset(d: Omit<OperationFormDescriptor, "signature">, provenance: Provenance): DatasetOf<"form"> {
  const currencyFields = new Set(d.fields.flatMap(f => f.currencyField ? [f.currencyField] : []));
  const fields = d.fields.map((f): FormField => ({
    key: f.key, label: f.label, required: f.required,
    type: f.type === "textarea" ? "multiline" : f.type === "daterange" ? "date_range" : f.type === "select" && currencyFields.has(f.key) ? "currency" : f.type,
    ...(f.value !== undefined ? { value: (f.type === "money" || f.type === "number") && typeof f.value === "string" && f.value.trim() !== "" && Number.isFinite(Number(f.value)) ? Number(f.value) : f.value } : {}),
    ...(f.options ? { options: f.options } : {}),
    ...(f.min !== undefined ? { min: f.min } : {}),
    ...(f.currencyField ? { currencyField: f.currencyField } : {}),
  }));
  return { shape: "form", provenance, label: d.title, operation: d.operation, fields, submit: "Shiko ndryshimin" };
}

/** The reply's form as a stored surface, checked like any other; null when it does not validate (the text stays). */
export function formSurface(d: Omit<OperationFormDescriptor, "signature">, businessId: string): Surface | null {
  const provenance = { reader: "assistant.operation_form", businessId, generatedAt: new Date().toISOString(), partial: false };
  const surface: Surface = { type: "surface", version: SURFACE_VERSION, root: "form", components: [{ id: "form", type: "form", data: "operation_form" }],
    data: { operation_form: formDataset(d, provenance) } };
  const read = readSurface(surface, businessId);
  return read.ok ? read.surface : null;
}
