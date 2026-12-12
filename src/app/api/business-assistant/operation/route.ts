import { z } from "zod";
import { getRequestUser, permittedWrite, bearerToken } from "@/lib/auth/request";
import { requireBusinessAccess } from "@/lib/tenant/access";
import { loadDashboardProfile } from "@/lib/dashboard/profile/service";
import { requireActionAccess } from "@/lib/actions/access";
import { operationCatalog } from "@/lib/actions/operations/catalog";
import { calculate, isCalculator } from "@/lib/calculations";
import { interactionsOn, verifyDescriptor } from "@/lib/business-assistant/interaction-descriptor";
import { formInput, isFormOperation, TARGETED } from "@/lib/business-assistant/operation-forms";
import { productPrice, type CalculationDescriptor } from "@/lib/business-assistant/calculation-reader";
import { operationTicket } from "@/lib/business-assistant/service";
import { trackQuietly } from "@/lib/business-assistant/readers";
import { surfacesOn } from "@/lib/business-assistant/report-surface";

export const runtime = "nodejs";

/**
 * Phase 4b, prepare only (docs/research/assistant-phase4b-interaction-contract.md §4): a form the Assistant offered, or
 * the apply of a calculation it showed, becomes the same operation ticket a planner proposal becomes (operationTicket:
 * prepareOperation, the writer's own validation, the record re-read, the server's before/after). Nothing is changed
 * here; the owner confirms through the Assistant's confirm mode, which executes the ticket once. No model is called.
 */
const Descriptor = z.record(z.string(), z.unknown());
const Body = z.union([
  z.strictObject({ form: Descriptor, values: z.record(z.string().max(60), z.union([z.string().max(8000), z.number(), z.boolean(), z.null()])) }),
  z.strictObject({ calculation: Descriptor, inputs: z.record(z.string().max(40), z.number().nullable()) }),
]);
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  if (!permittedWrite(request)) return json({ error: "Kërkesë e palejuar." }, 403);
  if (!interactionsOn()) return json({ error: "Ky veprim nuk është aktiv." }, 404);
  const slug = new URL(request.url).searchParams.get("slug") ?? "";
  const user = await getRequestUser(request);
  if (!user) return json({ error: "Hyr përsëri në llogari." }, 401);
  const membership = await requireBusinessAccess(user.id, slug);
  if (!membership) return json({ error: "Nuk ke qasje në këtë biznes." }, 403);
  const businessId = membership.business.id;
  const track = (point: string, reason?: string, ref?: string) => void trackQuietly([{ businessId, capability: "assistant.operation_form", point, mode: "live",
    ...(ref ? { ref: ref.slice(0, 40) } : {}), ...(reason ? { reason: reason.replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 80) } : {}) }]);

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) { track("invalid", "body"); return json({ status: "invalid", error: "Kërkesa nuk është e vlefshme." }, 400); }
  const body = parsed.data;
  const descriptor = "form" in body ? body.form : body.calculation;
  // Only what this server offered this business, unchanged: a copied, edited or invented descriptor is refused.
  if (!verifyDescriptor("form" in body ? "form" : "calculation", businessId, descriptor)) { track("denied", "signature"); return json({ status: "denied", error: "Ky formular nuk mund të përdoret." }, 403); }
  if (!await surfacesOn(businessId)) { track("off", "assistant_surfaces"); return json({ error: "Ky veprim nuk është aktiv." }, 404); }

  // The operation and its input, built only from the signed descriptor and the owner's own values.
  let key: string, input: Record<string, unknown>;
  if ("form" in body) {
    const form = descriptor as { operation?: unknown; target?: unknown; fields?: unknown };
    if (!isFormOperation(form.operation) || !Array.isArray(form.fields) || (TARGETED[form.operation] === "required" && typeof form.target !== "string")) {
      track("invalid", "operation"); return json({ status: "invalid", error: "Ky veprim nuk mbështetet këtu." }, 400); }
    const built = formInput({ operation: form.operation, fields: form.fields, target: typeof form.target === "string" ? form.target : undefined }, body.values);
    if (!built.ok) { track("invalid", `field:${built.field}`, form.operation); return json({ status: "invalid", error: "Formulari ka një fushë të pavlefshme.", field: built.field }, 400); }
    key = form.operation; input = built.input;
  } else {
    const calc = descriptor as unknown as CalculationDescriptor;
    if (!isCalculator(calc.calculator) || calc.apply?.operation !== "product.edit" || calc.apply.field !== "price_amount" || !calc.currency) {
      track("invalid", "apply"); return json({ status: "invalid", error: "Kjo llogaritje nuk zbatohet si ndryshim." }, 400); }
    // Only the owner's editable inputs change; the verified price is the product's as stored now, never the browser's.
    const values: Record<string, number | null> = {};
    for (const [k, spec] of Object.entries(calc.inputs ?? {})) values[k] = spec.value;
    for (const [k, v] of Object.entries(body.inputs)) {
      const spec = calc.inputs?.[k];
      if (!spec || !spec.editable) { track("invalid", `input:${k}`); return json({ status: "invalid", error: "Kjo vlerë nuk mund të ndryshohet.", field: k }, 400); }
      values[k] = v;
    }
    const product = await productPrice(businessId, calc.apply.target);
    if (!product || product.price === null || product.archived) { track("invalid", "target"); return json({ status: "invalid", error: "Produkti nuk ka më një çmim fiks për ta ndryshuar." }, 400); }
    const priceKey = Object.keys(calc.inputs).find(k => calc.inputs[k].ref?.type === "product");
    if (!priceKey || product.currency !== calc.currency || product.price !== calc.inputs[priceKey].value) {
      track("stale", "product_price");
      return json({ status: "stale", error: `Çmimi aktual ndryshoi nga llogaritja: ${product.price} ${product.currency}. Rishiko llogaritjen.` }, 409);
    }
    const result = calculate(calc.calculator, values);
    if (!result.ok) { track("invalid", `${result.error}:${result.field}`); return json({ status: "invalid", error: "Plotëso vlerat e llogaritjes.", field: result.field }, 400); }
    const price = result.outputs[calc.apply.output];
    if (price === null || price === undefined) { track("invalid", "no_result"); return json({ status: "invalid", error: "Llogaritja nuk dha një çmim." }, 400); }
    key = "product.edit"; input = { id: product.id, price_amount: price, currency: product.currency };
  }

  // Module and the action's own policy now, as at execution.
  const profile = await loadDashboardProfile(businessId);
  const needed = operationCatalog[key as keyof typeof operationCatalog].module;
  if (!profile.enabledModules.includes(needed)) { track("off", `module:${needed}`, key); return json({ error: "Ky funksion nuk është aktiv në hapësirën e biznesit." }, 404); }
  if (key.startsWith("product.") && membership.business.catalog_source === "external") { track("invalid", "external_catalog", key); return json({ status: "invalid", error: "Ky katalog menaxhohet nga burimi i jashtëm." }, 400); }
  if (key === "product.create") {
    try { await requireActionAccess(businessId, user.id, "product.create"); }
    catch { track("denied", "action_policy", key); return json({ status: "denied", error: "Nuk ke leje për këtë veprim." }, 403); }
  }
  const access = { accessToken: bearerToken(request), userId: user.id, businessId, modules: profile.enabledModules, catalogSource: membership.business.catalog_source };
  try {
    const { operation, token, expires } = await operationTicket(access, key, input);
    track("prepared", undefined, key);
    return json({ status: "prepared", preview: operation.preview, token, expiresAt: new Date(expires).toISOString() });
  } catch (error) {
    // The writer's own message (a field it refuses, a record that changed); nothing was changed.
    const code = (error as { code?: unknown })?.code;
    track(code === "stale" ? "stale" : "invalid", typeof code === "string" ? code : "prepare", key);
    return json({ status: code === "stale" ? "stale" : "invalid", error: error instanceof Error ? error.message.slice(0, 300) : "Veprimi nuk u përgatit." }, code === "stale" ? 409 : 400);
  }
}
