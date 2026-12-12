/**
 * Phase 4b: a business calculation as a read-only reader (docs/research/assistant-phase4b-interaction-contract.md §2).
 * The planner chooses a calculator and gives the owner's hypothetical numbers; the server reads the verified ones
 * itself (a product's current price, this month's order value and average through the analytics path), computes with
 * the shared pure calculators, and returns facts that keep verified and hypothetical apart, scalar datasets, and a
 * descriptor the panel can recompute without a model call. Nothing is written.
 */
import { createHash } from "node:crypto";
import { createServiceSupabase } from "@/lib/supabase/service";
import { calculate, CALCULATOR_SPECS, type CalculatorId } from "@/lib/calculations";
import type { Dataset } from "@/lib/presentation/protocol";
import { calculationDataset } from "./action-datasets";
import { runAnalytics, type AnalyticsScope } from "./analytics/executor";
import type { AnalyticsArgs } from "./reader-contracts";
import type { Fact, ReaderOutput } from "./readers";

export type CalcInput = { value: number | null; source: "verified" | "hypothetical"; editable: boolean; label: string; unit: "money" | "percent" | "count";
  min?: number; max?: number; ref?: { type: "product"; id: string } | { type: "analytics"; metric: string; period: string } };
export type CalculationDescriptor = { kind: "calculation"; calculator: CalculatorId; currency: string | null; inputs: Record<string, CalcInput>;
  outputs: Record<string, number | null>; apply?: { operation: "product.edit"; field: "price_amount"; output: "discounted_price"; target: string } };
export type CalculationArgs = { calculator: CalculatorId; product_id?: string; currency?: string } & Partial<Record<"price" | "percent" | "cost" | "target" | "achieved" | "average_order" | "unit_price" | "quantity", number>>;

type Scope = AnalyticsScope & { slug: string; catalogSource?: string };
const off = (status: ReaderOutput["status"], reason?: string): ReaderOutput => ({ status, complete: false, ...(reason ? { reason } : {}), facts: [] });

/** The product's own fixed price in its currency, as stored now; null when it has none (on request, a range). */
export async function productPrice(businessId: string, productId: string) {
  const row = await createServiceSupabase().from("products").select("id,name,price_amount,currency,price_mode,archived_at,updated_at")
    .eq("business_id", businessId).eq("id", productId).maybeSingle();
  if (row.error) throw new Error("reader_unavailable");
  const p = row.data as { id: string; name: string | null; price_amount: number | string | null; currency: string | null; price_mode: string | null; archived_at: string | null; updated_at: string } | null;
  if (!p) return null;
  const amount = p.price_amount === null ? null : Number(p.price_amount);
  return { id: p.id, name: p.name ?? "Produkt", currency: p.currency, archived: Boolean(p.archived_at), updatedAt: p.updated_at,
    price: (p.price_mode ?? "fixed") === "fixed" && amount !== null && Number.isFinite(amount) ? amount : null };
}

/** This month's orders placed in one currency, from the analytics catalog: a value, a known zero, or unknown. */
async function monthValue(scope: Scope, metric: "orders.value" | "orders.average", currency: string): Promise<number | null> {
  const outcome = await runAnalytics(scope, { metric, period: "this_month", currency } as AnalyticsArgs);
  if (outcome.status !== "read") return null;
  const total = outcome.built.fact.total as { currency: string; value: number | null }[] | undefined;
  const row = Array.isArray(total) ? total.find(t => t.currency === currency) : undefined;
  // No row: a known zero for the sum when the month is covered; never an average of nothing.
  return row ? row.value : metric === "orders.value" && outcome.built.complete ? 0 : null;
}

/** The descriptor for these inputs: each input's value, where it came from and whether the owner may change it. */
export function describeCalculation(calculator: CalculatorId, currency: string | null, values: Record<string, { value: number | null; source: "verified" | "hypothetical"; ref?: CalcInput["ref"] }>,
  apply?: CalculationDescriptor["apply"]): CalculationDescriptor {
  const spec = CALCULATOR_SPECS[calculator];
  const inputs = Object.fromEntries(Object.entries(spec.inputs).map(([key, s]) => {
    const given = values[key] ?? { value: null, source: "hypothetical" as const };
    return [key, { value: given.value, source: given.source, editable: given.source === "hypothetical", label: s.label, unit: s.unit,
      ...("min" in s ? { min: s.min } : {}), ...("max" in s ? { max: s.max } : {}), ...(given.ref ? { ref: given.ref } : {}) }];
  })) as Record<string, CalcInput>;
  const result = calculate(calculator, Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value])));
  const outputs = result.ok ? result.outputs : Object.fromEntries(Object.keys(spec.outputs).map(k => [k, null]));
  return { kind: "calculation", calculator, currency, inputs, outputs, ...(apply ? { apply } : {}) };
}

export async function readCalculation(scope: Scope, args: CalculationArgs): Promise<ReaderOutput & { calculation?: CalculationDescriptor }> {
  const { calculator } = args;
  const spec = CALCULATOR_SPECS[calculator];
  const values: Record<string, { value: number | null; source: "verified" | "hypothetical"; ref?: CalcInput["ref"] }> = {};
  for (const key of Object.keys(spec.inputs)) { const v = args[key as keyof CalculationArgs]; if (typeof v === "number") values[key] = { value: v, source: "hypothetical" }; }
  const facts: Fact[] = [];
  let currency = args.currency ?? null;
  let apply: CalculationDescriptor["apply"];
  // A product's price is the stored one, never the model's number for it.
  if (args.product_id && ("price" in spec.inputs || "unit_price" in spec.inputs)) {
    if (!scope.modules.includes("products")) return off("module_off", "products");
    const product = await productPrice(scope.businessId, args.product_id);
    if (!product) return off("not_found");
    if (product.price === null || !product.currency) return off("not_recorded", "product_price_not_fixed");
    if (currency && currency !== product.currency) return off("invalid", "currency_differs_from_product");
    currency = product.currency;
    const key = "price" in spec.inputs ? "price" : "unit_price";
    values[key] = { value: product.price, source: "verified", ref: { type: "product", id: product.id } };
    facts.push({ class: "verified", standing: "current", at: product.updatedAt, values: { product: product.name, price: product.price, currency: product.currency, archived: product.archived },
      cite: { type: "product", id: product.id, label: product.name.slice(0, 60), href: `/b/${encodeURIComponent(scope.slug)}/products/${product.id}` } });
    if (calculator === "discount" && !product.archived && scope.catalogSource !== "external")
      apply = { operation: "product.edit", field: "price_amount", output: "discounted_price", target: product.id };
  }
  // Toward a target: this month's order value (and average) in the target's currency, read, unless the owner gave them.
  if (calculator === "target") {
    if (!currency) return off("invalid", "currency_required");
    if (values.achieved === undefined) {
      const achieved = await monthValue(scope, "orders.value", currency);
      values.achieved = { value: achieved, source: achieved === null ? "hypothetical" : "verified", ...(achieved === null ? {} : { ref: { type: "analytics" as const, metric: "orders.value", period: "this_month" } }) };
    }
    if (values.average_order === undefined) {
      const average = await monthValue(scope, "orders.average", currency);
      if (average !== null) values.average_order = { value: average, source: "verified", ref: { type: "analytics", metric: "orders.average", period: "this_month" } };
    }
    for (const key of ["achieved", "average_order"] as const) if (values[key]?.source === "verified")
      facts.push({ class: "verified", standing: "current", at: null, values: { metric: key === "achieved" ? "orders.value" : "orders.average", period: "this_month", currency, value: values[key].value,
        meaning: "orders placed (stated value), not money collected or realized revenue" } });
  }
  if (("price" in spec.inputs || "unit_price" in spec.inputs || calculator === "target") && !currency) return off("invalid", "currency_required");
  const descriptor = describeCalculation(calculator, currency, values, apply);
  const computed = calculate(calculator, Object.fromEntries(Object.entries(descriptor.inputs).map(([k, i]) => [k, i.value])));
  facts.unshift({ class: "hypothesis", standing: computed.ok ? "current" : "incomplete", at: null, values: {
    calculation: calculator, means: spec.label, currency, hypothetical: "a simulation; nothing was changed",
    inputs: Object.fromEntries(Object.entries(descriptor.inputs).map(([k, i]) => [k, { value: i.value, source: i.source }])),
    ...(computed.ok ? { outputs: computed.outputs } : { missing: computed.field, error: computed.error }),
    ...(apply ? { canApply: "the discounted price can be prepared as a product.edit for the owner to confirm" } : {}) } });
  const id = `calc_${createHash("sha256").update(JSON.stringify([scope.businessId, descriptor.calculator, descriptor.currency, descriptor.inputs])).digest("hex").slice(0, 12)}`;
  const provenance = { reader: "assistant.reader.calculation", businessId: scope.businessId, generatedAt: new Date().toISOString(), partial: !computed.ok };
  // The calculation itself first (its descriptor is kept beside the first dataset that enters the offer), then each
  // result as a scalar for an answer that only states it.
  const subject = facts.find(f => typeof f.values?.product === "string")?.values?.product as string | undefined;
  const datasets: Record<string, Dataset> = { [id]: calculationDataset(descriptor, provenance, subject) };
  for (const [key, out] of Object.entries(spec.outputs)) {
    const unit = out.unit === "money" ? "money" as const : out.unit === "percent" ? "percent" as const : "count" as const;
    if (unit === "money" && !currency) continue;
    datasets[`${id}_${key}`] = { shape: "scalar", provenance, label: `${out.label} (llogaritje hipotetike)`, unit, ...(unit === "money" ? { currency: currency! } : {}),
      value: computed.ok ? computed.outputs[key] ?? null : null, ...(computed.ok ? {} : { note: "Mungon një vlerë për llogaritjen." }) };
  }
  return { status: "read", complete: computed.ok, ...(computed.ok ? {} : { reason: `${computed.error}:${computed.field}` }), facts, datasets, calculation: descriptor };
}
