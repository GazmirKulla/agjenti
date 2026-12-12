/**
 * Phase 4b business calculations (docs/research/assistant-phase4b-interaction-contract.md §2): a closed list of pure,
 * deterministic calculators the server and the panel share, so an owner can change an input and see the result
 * without a model call. Exact decimal arithmetic (analytics/decimal.ts); money rounded to 2 decimals half away from
 * zero (as the database's order_discount), percentages to 1. One currency per calculation, never converted.
 *
 * No formula comes from a model: it chooses a calculator id and gives numbers; anything else is refused. Names stay
 * exact: gross profit is not net profit, an order value is not realized revenue. A missing cost is never assumed.
 */
import { ceilQuotient, multiply, quotient, share, subtract, sum } from "@/lib/business-assistant/analytics/decimal";

export const CALCULATORS = ["discount", "margin", "target", "quote"] as const;
export type CalculatorId = (typeof CALCULATORS)[number];
export const isCalculator = (v: unknown): v is CalculatorId => typeof v === "string" && (CALCULATORS as readonly string[]).includes(v);

type InputSpec = { label: string; unit: "money" | "percent" | "count"; required: boolean; min?: number; max?: number };
type OutputSpec = { label: string; unit: "money" | "percent" | "count" };
/** Each calculator's inputs and outputs, the owner's words for them, and their units. */
export const CALCULATOR_SPECS = {
  discount: { label: "Ulja e çmimit",
    inputs: { price: { label: "Çmimi", unit: "money", required: true, min: 0 }, percent: { label: "Ulja (%)", unit: "percent", required: true, min: 0, max: 100 } },
    outputs: { discount_amount: { label: "Shuma e uljes", unit: "money" }, discounted_price: { label: "Çmimi pas uljes", unit: "money" } } },
  margin: { label: "Fitimi bruto",
    inputs: { price: { label: "Çmimi i shitjes", unit: "money", required: true, min: 0 }, cost: { label: "Kostoja për njësi", unit: "money", required: true, min: 0 } },
    outputs: { gross_profit: { label: "Fitimi bruto për njësi", unit: "money" }, gross_margin_percent: { label: "Marzhi bruto (%)", unit: "percent" } } },
  target: { label: "Objektivi i shitjeve",
    inputs: { target: { label: "Objektivi", unit: "money", required: true, min: 0 }, achieved: { label: "Vlera e porosive deri tani", unit: "money", required: true, min: 0 },
      average_order: { label: "Vlera mesatare e porosisë", unit: "money", required: false, min: 0 }, unit_price: { label: "Çmimi për njësi", unit: "money", required: false, min: 0 } },
    outputs: { remaining: { label: "Mbetet", unit: "money" }, orders_needed: { label: "Porosi të tjera të nevojshme", unit: "count" }, units_needed: { label: "Njësi të tjera të nevojshme", unit: "count" } } },
  quote: { label: "Totali i një porosie",
    inputs: { quantity: { label: "Sasia", unit: "count", required: true, min: 0, max: 1_000_000 }, unit_price: { label: "Çmimi për njësi", unit: "money", required: true, min: 0 },
      percent: { label: "Ulja (%)", unit: "percent", required: false, min: 0, max: 100 } },
    outputs: { subtotal: { label: "Nëntotali", unit: "money" }, discount_amount: { label: "Ulja", unit: "money" }, total: { label: "Totali", unit: "money" } } },
} as const satisfies Record<CalculatorId, { label: string; inputs: Record<string, InputSpec>; outputs: Record<string, OutputSpec> }>;

export type CalculationInputs = Record<string, number | null | undefined>;
export type CalculationResult = { ok: true; outputs: Record<string, number | null> } | { ok: false; error: "missing_input" | "invalid_input"; field: string };

const MAX = 9_999_999_999.99;
/** A finite decimal within the input's bounds, with at most 2 decimals for money and 4 for a rate. */
function valid(spec: InputSpec, value: number) {
  if (!Number.isFinite(value) || Math.abs(value) > MAX) return false;
  if (spec.min !== undefined && value < spec.min) return false;
  if (spec.max !== undefined && value > spec.max) return false;
  const decimals = (String(value).split(".")[1] ?? "").length;
  return decimals <= (spec.unit === "money" ? 2 : spec.unit === "count" ? 0 : 4) && !/e/i.test(String(value));
}

export function calculate(calculator: CalculatorId, inputs: CalculationInputs): CalculationResult {
  const spec = CALCULATOR_SPECS[calculator];
  const v: Record<string, number> = {};
  for (const [key, field] of Object.entries(spec.inputs) as [string, InputSpec][]) {
    const value = inputs[key];
    if (value === null || value === undefined) { if (field.required) return { ok: false, error: "missing_input", field: key }; continue; }
    if (typeof value !== "number" || !valid(field, value)) return { ok: false, error: "invalid_input", field: key };
    v[key] = value;
  }
  for (const key of Object.keys(inputs)) if (!(key in spec.inputs)) return { ok: false, error: "invalid_input", field: key };
  switch (calculator) {
    case "discount": {
      const amount = multiply(v.price, quotient(v.percent, 100, 6)!, 2);
      return { ok: true, outputs: { discount_amount: amount, discounted_price: subtract(v.price, amount) } };
    }
    case "margin": {
      const profit = subtract(v.price, v.cost);
      return { ok: true, outputs: { gross_profit: profit, gross_margin_percent: share(profit, v.price) } };
    }
    case "target": {
      const remaining = Math.max(0, subtract(v.target, v.achieved));
      return { ok: true, outputs: { remaining,
        orders_needed: v.average_order !== undefined && v.average_order > 0 ? ceilQuotient(remaining, v.average_order) : null,
        units_needed: v.unit_price !== undefined && v.unit_price > 0 ? ceilQuotient(remaining, v.unit_price) : null } };
    }
    case "quote": {
      const subtotal = multiply(v.quantity, v.unit_price, 2);
      const discount = v.percent !== undefined ? multiply(subtotal, quotient(v.percent, 100, 6)!, 2) : 0;
      return { ok: true, outputs: { subtotal, discount_amount: discount, total: sum([subtotal, -discount]) } };
    }
  }
}
