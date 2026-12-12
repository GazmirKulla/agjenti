/**
 * SINTETIKE: the presentation lab's stand-in for the action adapter. Calculations use the shared registry
 * (lib/calculations) exactly as the panel does; only preparing and confirming are mocked (in the Assistant they are the
 * operation route and the durable confirm turn). Nothing here reads or writes a business.
 */
import { registryCalculate, type ActionAdapter } from "@/components/business-assistant/action-adapter";
import type { Preview } from "@/lib/business-assistant/model";
import { formatNumber } from "@/lib/presentation/format";
import type { ActionScript } from "./lab-actions";

const discounted = (percent: number | null) => { const r = registryCalculate("discount", { price: 2400, percent }); return "outputs" in r ? r.outputs.discounted_price : null; };
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const money = (n: unknown) => typeof n === "number" ? `${formatNumber(n, 2)} ALL` : "—";

export function labActions(script: ActionScript, calculations: Record<string, Record<string, unknown>> = {}): ActionAdapter {
  return {
    // The real registry: only preparing and confirming are mocked here.
    calculate: registryCalculate,
    calculations,
    prepare: async (_slug, request) => {
      await wait(600);
      if (script.prepare === "refuse") return { ok: false, message: script.refusal ?? "Hyrja u refuzua." };
      const preview: Preview = request.kind === "form"
        ? { title: request.operation === "knowledge.save" ? "Ruaj njohurinë" : request.operation === "product.create" ? "Krijo produktin" : "Ndrysho produktin",
            subject: "SINTETIK", fields: Object.entries(request.input).filter(([k]) => k !== "id").map(([k, v]) => ({ label: k, before: "—", after: typeof v === "number" ? formatNumber(v, 2) : String(v) })) }
        : { title: "Ndrysho produktin", subject: "Puzzle me personazhe (SINTETIK)",
            fields: [{ label: "Çmimi", before: money(2400), after: money(discounted(request.values.percent ?? null)) }] };
      return { ok: true, prepared: { preview, token: "lab-ticket", ...(script.expiresInMs ? { expiresAt: Date.now() + script.expiresInMs } : {}) } };
    },
    confirm: async () => {
      await wait(900);
      if (script.confirm === "uncertain_lost") throw new Error("SINTETIK: përgjigjja humbi");
      return { status: script.confirm, message: script.message };
    },
  };
}
