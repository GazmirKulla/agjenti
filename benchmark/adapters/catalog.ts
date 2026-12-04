import { z } from "zod";
import { ADAPTER_DIMENSIONS } from "@/lib/benchmark/adapters-dimensions";
import { evaluateImport } from "@/lib/products/import-evaluation";
import { sealImportSource } from "@/lib/products/import-service";
import { importFields } from "@/lib/products/import-model";
import type { Access } from "@/lib/business-assistant/service";
import { BENCHMARK_BUSINESS } from "./customer";
import { singleCallAdapter } from "./single";

/**
 * Catalog intelligence through the production import reader: the owner's file is sealed as the import page seals
 * it, the model proposes a reading plan, and the server checks it against the file and the business's fields.
 * The output is the checked plan and the preview the owner would approve; nothing is written.
 */
const USER = "00000000-0000-4000-8000-0000000000a2";
export const catalogSetup = z.object({
  products: z.array(z.object({ id: z.string().uuid(), name: z.string().min(1), price: z.number().nullable().default(null), sku: z.string().nullable().default(null) }).strict()).default([]),
  fields: z.array(z.record(z.string(), z.unknown())).default([]),
}).strict();
export const catalogInput = z.object({ file: z.string().min(1), name: z.string().default("katalogu.csv") }).strict();

export const catalogAdapter = singleCallAdapter({
  subsystem: "catalog",
  entry: ["src/lib/products/import-service.ts#sealImportSource", "src/lib/products/import-evaluation.ts#evaluateImport"],
  dimensions: ADAPTER_DIMENSIONS.catalog,
  setup: catalogSetup, input: catalogInput,
  world: (setup, world) => {
    world.tables.businesses = [{ id: BENCHMARK_BUSINESS, item_kind: "product", item_plural: null, item_singular: null, dashboard_profile: null,
      product_fields: setup.fields, stock_settings: null, product_import_plans: {} }];
    world.tables.products = setup.products.map(p => ({ id: p.id, business_id: BENCHMARK_BUSINESS, name: p.name, price_amount: p.price, sku: p.sku,
      description: "", currency: "ALL", price_mode: p.price === null ? "on_request" : "fixed", attributes: {}, archived_at: null, is_active: true }));
  },
  call: async (_setup, input) => {
    const access = { userId: USER, businessId: BENCHMARK_BUSINESS, modules: ["products"], catalogSource: "internal" } as unknown as Access;
    const source = sealImportSource(access, input.file, input.name);
    // The options the import page sends first: the columns known from their titles, every import field.
    const result = await evaluateImport(access, source.token, { mapping: source.mapping, fields: [...importFields] });
    const columns = Object.fromEntries(result.plan.columns.map(c => [source.headers[c.index] ?? String(c.index), { use: c.use, field: c.fieldKey ?? null }]));
    return { output: { columns, missingPrice: result.plan.missingPrice, newFields: result.newFields, mapping: result.mapping,
      preview: { ...result.preview } }, text: result.preview.advice };
  },
});
