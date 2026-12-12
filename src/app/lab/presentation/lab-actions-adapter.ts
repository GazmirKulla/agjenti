/**
 * SINTETIKE: the presentation lab's stand-in for the action adapter. The calculators below are lab fixtures, not the
 * business formulas: in the Assistant the adapter's calculate is the shared calculation registry (lib/calculations,
 * owned by the CLI side of Phase 4b) and prepare/confirm are the server's. Nothing here reads or writes a business.
 */
import type { ActionAdapter, CalculationResult } from "@/components/business-assistant/action-adapter";
import type { Preview } from "@/lib/business-assistant/model";
import { formatNumber } from "@/lib/presentation/format";
import type { ActionScript } from "./lab-actions";

const round = (n: number) => Math.round(n * 100) / 100;
const LAB_CALCULATORS: Record<string, (v: Record<string, number>) => CalculationResult> = {
  discount: v => ({ outputs: { new_price: round(v.price * (1 - v.percent / 100)), amount: round(v.price * v.percent / 100) } }),
  margin: v => ({ outputs: { profit: round(v.price - v.cost), margin: v.price > 0 ? round((v.price - v.cost) / v.price * 100) : null } }),
  sales_target: v => ({ outputs: { remaining: round(Math.max(0, v.target - v.sold)), per_day: v.days > 0 ? round(Math.max(0, v.target - v.sold) / v.days) : null,
    reached: v.target > 0 ? round(v.sold / v.target * 100) : null } }),
  quantity_price: v => v.quantity < 1 ? { error: "Sasia duhet të jetë të paktën 1." }
    : ({ outputs: { total: round(v.unit_price * v.quantity * (1 - v.percent / 100)), saved: round(v.unit_price * v.quantity * v.percent / 100) } }),
};

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const money = (n: unknown) => typeof n === "number" ? `${formatNumber(n, 2)} ALL` : "—";

export function labActions(script: ActionScript): ActionAdapter {
  return {
    calculate: (calculator, values) => LAB_CALCULATORS[calculator]?.(values) ?? { error: "Llogaritësi nuk njihet." },
    prepare: async (_slug, request) => {
      await wait(600);
      if (script.prepare === "refuse") return { ok: false, message: script.refusal ?? "Hyrja u refuzua." };
      const preview: Preview = request.kind === "form"
        ? { title: request.operation === "knowledge.save" ? "Ruaj njohurinë" : request.operation === "product.create" ? "Krijo produktin" : "Ndrysho produktin",
            subject: "SINTETIK", fields: Object.entries(request.input).filter(([k]) => k !== "id").map(([k, v]) => ({ label: k, before: "—", after: typeof v === "number" ? formatNumber(v, 2) : String(v) })) }
        : { title: "Ndrysho produktin", subject: "Puzzle me personazhe (SINTETIK)",
            fields: [{ label: "Çmimi", before: money(2400), after: money(round(2400 * (1 - (request.values.percent ?? 0) / 100))) }] };
      return { ok: true, prepared: { preview, token: "lab-ticket", ...(script.expiresInMs ? { expiresAt: Date.now() + script.expiresInMs } : {}) } };
    },
    confirm: async () => {
      await wait(900);
      if (script.confirm === "uncertain_lost") throw new Error("SINTETIK: përgjigjja humbi");
      return { status: script.confirm, message: script.message };
    },
  };
}
