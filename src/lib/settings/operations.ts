import { ITEM_KINDS } from "@/lib/items/kinds";
import { parseBusinessFields, type BusinessField } from "@/lib/items/fields";
import { parseStockSettings, type StockSettings } from "@/lib/products/stock";
import { storeStockSettings } from "@/lib/products/stock-store";
import { parseSelling, sellingText, type Selling } from "@/lib/products/selling";
import { readBusinessSelling, storeSelling } from "@/lib/products/selling-store";
import { describeSync, syncLinkedProducts } from "@/lib/products/linked-sync";
import { probeLinkedCatalog } from "@/lib/integrations/zana";
import { moduleRegistry } from "@/lib/dashboard/modules/registry";
import type { ModuleId } from "@/lib/dashboard/modules/types";
import { createServiceSupabase } from "@/lib/supabase/service";
import { readBusinessSettings, storeFulfillment, storeItemSetup, storeModules, storeOwnFields, storeQuestions } from "./store";
import { fromWebsite, fulfillmentConfigError, readFulfillmentConfig, readFulfillmentRevision, readOrdersWebsite, type FulfillmentConfig } from "@/lib/fulfillment/config";
import { applyFulfillmentChange, fulfillmentChangeLines, FulfillmentChangeError } from "./fulfillment-change";

/**
 * The Assistant's confirmed operations on the business settings. Each prepares a preview of before and
 * after from the stored settings, and executes through the same writer as Cilësimet, only if the settings
 * did not change in between.
 */
export const settingsOperations = ["stock.settings", "selling.settings", "structure.fields", "structure.questions", "structure.kind", "modules.configure", "catalog.sync", "integrations.check", "fulfillment.manage"] as const;
export type SettingsOperation = (typeof settingsOperations)[number];
export const isSettingsOperation = (key: string): key is SettingsOperation => (settingsOperations as readonly string[]).includes(key);

/** Only what the owner asked for changes: a given primary or second way replaces the stored one, null or "" clears it. */
const nextSelling = (current: Selling | null, input: Record<string, unknown>) => {
  const next = { primary: current?.primary ?? null, secondary: current?.secondary ?? null, link: current?.link ?? null, ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) } as Record<string, unknown>;
  if (input.secondary === undefined && next.secondary === next.primary) next.secondary = null;
  return next;
};
type Line = { label: string; before: string; after: string };
export class SettingsError extends Error {}

const deducts: Record<string, string> = { confirmed: "kur konfirmohet porosia", accepted: "kur porosia pranohet", manual: "vetëm dorazi" };
const displays: Record<string, string> = { availability: "vetëm “e kemi / ka mbaruar”", low: "“pak copë” kur sasia është e ulët", exact: "numri i saktë" };
const modes: Record<string, string> = { off: "nuk e ndjek stokun", tracked: "ndiq stokun", unique: "copë unike" };
const types: Record<string, string> = { text: "tekst", number: "numër", select: "listë", boolean: "po/jo", photo: "foto" };
const fieldLine = (f: BusinessField) => `${f.label} (${f.variant ? "zgjedh klienti" : types[f.type] ?? f.type}${f.options?.length ? `: ${f.options.join(", ")}` : ""}${f.unit ? `, ${f.unit}` : ""})`;
const list = (fields: BusinessField[]) => fields.length ? fields.map(fieldLine).join("; ") : "—";
const moduleName = (id: string) => (moduleRegistry as Record<string, { label?: string }>)[id]?.label ?? id;
const stockLines = (before: StockSettings, after: StockSettings): Line[] => [
  { label: "Kur ulet stoku", before: deducts[before.deduct], after: deducts[after.deduct] },
  { label: "Çfarë i thotë Agjenti klientit", before: displays[before.display], after: displays[after.display] },
  { label: "Një produkt i ri", before: modes[before.defaultMode], after: modes[after.defaultMode] },
  { label: "“Pak copë” deri në", before: String(before.lowThreshold), after: String(after.lowThreshold) },
].filter(line => line.before !== line.after);

/**
 * fulfillment.manage starts from the configuration the Assistant read: base_revision is the revision the fulfillment
 * reader gave, and it must still be the stored one. The same revision goes with the confirmed change into
 * save_fulfillment_config, which checks it again under the lock of the write (20261230120000).
 */
async function fulfillmentRevisionNow(businessId: string) {
  try { return await readFulfillmentRevision(businessId); }
  catch { throw new SettingsError("Versioni i dorëzimit dhe pagesave nuk u verifikua, ndaj nuk ndryshohet tani: provo më vonë ose ndryshoje te Cilësimet."); }
}
function checkFulfillmentBase(stored: string, input: Record<string, unknown>) {
  const given = typeof input.base_revision === "number" ? String(input.base_revision) : input.base_revision;
  if (typeof given !== "string" || !given.trim())
    throw new SettingsError("Lexo së pari dorëzimin dhe pagesat e tanishme, pastaj përgatit ndryshimin prej tyre: asgjë nuk u ndryshua.");
  if (given.trim() !== stored)
    throw new SettingsError("Dorëzimi dhe pagesat ndryshuan që kur u lexuan. Lexoji përsëri dhe përgatit ndryshimin nga gjendja e tanishme: asgjë nuk u ndryshua.");
}
const nextFulfillment = (current: FulfillmentConfig, input: Record<string, unknown>) => {
  try { return applyFulfillmentChange(current, input); }
  catch (error) { throw error instanceof FulfillmentChangeError ? new SettingsError(error.message) : error; }
};

/** Products limited to methods this change removes (products.fulfillment_method_ids): the owner sees which lose them all. */
async function limitedProducts(businessId: string, current: FulfillmentConfig, next: FulfillmentConfig): Promise<Line[]> {
  const gone = current.methods.filter(m => !next.methods.some(x => x.id === m.id)).map(m => m.id);
  if (!gone.length) return [];
  const { data, error } = await createServiceSupabase().from("products").select("name,fulfillment_method_ids").eq("business_id", businessId)
    .overlaps("fulfillment_method_ids", gone).limit(500);
  if (error) throw new SettingsError("Produktet që lejojnë vetëm disa mënyra nuk u lexuan: asgjë nuk u ndryshua.");
  const rows = (data ?? []) as { name: string | null; fulfillment_method_ids: string[] | null }[];
  if (!rows.length) return [];
  const none = rows.filter(r => !(r.fulfillment_method_ids ?? []).some(id => !gone.includes(id)));
  return [{ label: "Produkte me mënyra të kufizuara", before: `${rows.length} produkte lejojnë një mënyrë që hiqet`,
    after: none.length ? `${none.length} nuk do të kenë asnjë mënyrë dorëzimi (${none.slice(0, 5).map(r => r.name ?? "pa emër").join(", ")}${none.length > 5 ? " …" : ""}) dhe nuk porositen derisa t’u zgjidhet një` : "secili mban të paktën një mënyrë" }];
}

/** What the operation will change, checked against the stored settings; the snapshot is what it expects to find. */
export async function prepareSettingsOperation(businessId: string, key: SettingsOperation, input: Record<string, unknown>) {
  if (key === "fulfillment.manage") {
    const [current, website, revision] = await Promise.all([readFulfillmentConfig(businessId), readOrdersWebsite(businessId), fulfillmentRevisionNow(businessId)]);
    if (website) throw new SettingsError(`Porositë i merr webi i biznesit (${website}): dorëzimin dhe pagesën i menaxhon webi. Mënyrat e Agjentit vendosen kur porositë mbeten te Agjenti.`);
    if (fromWebsite(current)) throw new SettingsError("Dorëzimi dhe pagesat vijnë nga webi i biznesit: ndryshohen atje dhe përditësohen këtu me sinkronizimin e katalogut.");
    checkFulfillmentBase(revision, input);
    const next = nextFulfillment(current, input);
    if (fulfillmentConfigError(next)) throw new SettingsError("Konfigurimi i dorëzimit nuk është i vlefshëm: kontrollo mënyrat, zonat, tarifat dhe pagesat (çdo id është një UUID).");
    const lines = fulfillmentChangeLines(current, next);
    if (!lines.length) throw new SettingsError("Dorëzimi dhe pagesat janë tashmë kështu.");
    return { snapshot: { fulfillment: current, revision }, subject: "Dorëzimi dhe pagesa", lines: [...lines, ...await limitedProducts(businessId, current, next)] };
  }
  if (key === "selling.settings") {
    const { selling, read } = await readBusinessSelling(businessId);
    if (!read) throw new SettingsError("Mënyra e shitjes nuk u lexua. Provo përsëri.");
    const parsed = parseSelling(nextSelling(selling, input), "business");
    if ("error" in parsed) throw new SettingsError(parsed.error);
    const lines = [{ label: "Si shitet", before: sellingText(selling), after: sellingText(parsed.selling as Selling | null) },
      { label: "Linku i faqes", before: selling?.link ?? "—", after: parsed.selling?.link ?? "—" }].filter(line => line.before !== line.after);
    if (!lines.length) throw new SettingsError("Biznesi shet tashmë kështu.");
    return { snapshot: { selling }, lines, subject: "Si shitet" };
  }
  const current = await readBusinessSettings(businessId);
  if (key === "stock.settings") {
    const parsed = parseStockSettings({ ...current.stock, ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) });
    if ("error" in parsed) throw new SettingsError(parsed.error);
    const lines = stockLines(current.stock, parsed.settings);
    if (!lines.length) throw new SettingsError("Rregullat e stokut janë tashmë kështu.");
    return { snapshot: { stock: current.stock }, lines, subject: "Stoku" };
  }
  if (key === "structure.fields" || key === "structure.questions") {
    const raw = key === "structure.fields" ? input.fields : input.questions;
    if (!Array.isArray(raw)) throw new SettingsError(key === "structure.fields" ? "Dërgo listën e plotë të fushave." : "Dërgo listën e plotë të pyetjeve.");
    const rows = key === "structure.questions" ? raw.map(row => ({ ...(row && typeof row === "object" ? row : {}), ask: true, variant: false })) : raw;
    const others = key === "structure.fields" ? current.questions : current.fields;
    const parsed = parseBusinessFields(key === "structure.fields" ? [...rows, ...others] : [...others, ...rows]);
    if ("error" in parsed) throw new SettingsError(parsed.error);
    const next = parsed.fields.filter(f => key === "structure.fields" ? !f.ask : f.ask);
    const before = key === "structure.fields" ? current.fields : current.questions;
    return { snapshot: { fields: current.fields, questions: current.questions },
      lines: [{ label: key === "structure.fields" ? "Fushat e produkteve" : "Pyetjet për klientin", before: list(before), after: list(next) }],
      subject: key === "structure.fields" ? "Struktura e produkteve" : "Pyetjet kur porosit" };
  }
  if (key === "structure.kind") {
    const kind = String(input.kind ?? current.item.kind);
    if (!ITEM_KINDS[kind]) throw new SettingsError("Zgjidh një nga llojet: product, property, vehicle, equipment.");
    const name = (k: string) => ITEM_KINDS[k]?.plural ?? k;
    return { snapshot: { item: current.item }, subject: "Çfarë shet biznesi", lines: [
      { label: "Lloji", before: name(current.item.kind), after: name(kind) },
      { label: "Emri në menu", before: current.item.plural ?? "—", after: typeof input.plural === "string" ? input.plural : current.item.plural ?? "—" },
      { label: "Një artikull quhet", before: current.item.singular ?? "—", after: typeof input.singular === "string" ? input.singular : current.item.singular ?? "—" },
    ].filter(line => line.before !== line.after) };
  }
  if (key === "modules.configure") {
    const ids = (value: unknown) => Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
    const show = ids(input.show), hide = ids(input.hide);
    const unknown = [...show, ...hide].filter(id => !current.modules.available.includes(id as ModuleId));
    if (unknown.length) throw new SettingsError(`Këto seksione nuk mund të ndryshohen për këtë biznes: ${unknown.join(", ")}.`);
    const shown = [...new Set([...current.modules.shown.filter(id => !hide.includes(id)), ...show.filter(id => !hide.includes(id))])] as ModuleId[];
    return { snapshot: { modules: current.modules.shown }, subject: "Seksionet e panelit", lines: [
      { label: "Të shfaqura", before: current.modules.shown.map(moduleName).join(", ") || "—", after: shown.map(moduleName).join(", ") || "—" }], shown };
  }
  const integration = await createServiceSupabase().from("integrations").select("catalog_url,status").eq("business_id", businessId).eq("kind", "http").maybeSingle();
  if (integration.error || !integration.data?.catalog_url) throw new SettingsError("Biznesi nuk ka katalog webi të lidhur. Lidhe te Integrimet.");
  return { snapshot: {}, lines: [{ label: "Katalogu", before: integration.data.catalog_url, after: key === "catalog.sync" ? "produktet merren nga webi" : "vetëm provë, pa ndryshim" }],
    subject: new URL(integration.data.catalog_url).hostname };
}

/** Carries out a confirmed operation, refusing when the settings changed since it was prepared. */
export async function executeSettingsOperation(businessId: string, userId: string, key: SettingsOperation, input: Record<string, unknown>, snapshot: Record<string, unknown>): Promise<{ message: string; path: string }> {
  if (key === "fulfillment.manage") {
    if (typeof snapshot.revision !== "string") throw new SettingsError("Ky propozim u përgatit pa versionin e dorëzimit. Kërkoje përsëri.");
    const current = await readFulfillmentConfig(businessId);
    if (JSON.stringify(snapshot.fulfillment) !== JSON.stringify(current)) throw new SettingsError("Dorëzimi dhe pagesat ndryshuan që kur u përgatit propozimi. Kërkoje përsëri.");
    // The same change the owner reviewed, applied to the configuration it was prepared from. The read above is a quick
    // refusal only; the write itself is refused by the database when any save came after the prepared revision.
    const { methods, payments } = nextFulfillment(current, input);
    const saved = await storeFulfillment(businessId, userId, { methods, payments }, snapshot.revision);
    if ("error" in saved) throw new SettingsError(saved.error);
    return { message: saved.success, path: "orders/settings" };
  }
  if (key === "selling.settings") {
    const { selling, read } = await readBusinessSelling(businessId);
    if (!read || JSON.stringify(snapshot.selling ?? null) !== JSON.stringify(selling)) throw new SettingsError("Mënyra e shitjes ndryshoi që kur u përgatit propozimi. Kërkoje përsëri.");
    const saved = await storeSelling(businessId, userId, nextSelling(selling, input));
    if ("error" in saved) throw new SettingsError(saved.error);
    return { message: "Mënyra e shitjes u ruajt. Agjenti e ndjek që në mesazhin tjetër.", path: "products/structure" };
  }
  const current = await readBusinessSettings(businessId);
  const changed = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);
  if ((snapshot.stock && changed(snapshot.stock, current.stock)) || (snapshot.fields && changed(snapshot.fields, current.fields))
    || (snapshot.questions && changed(snapshot.questions, current.questions)) || (snapshot.item && changed(snapshot.item, current.item))
    || (snapshot.modules && changed(snapshot.modules, current.modules.shown)))
    throw new SettingsError("Cilësimet ndryshuan që kur u përgatit propozimi. Kërkoje përsëri.");
  const fail = (result: { error?: string }) => { if (result.error) throw new SettingsError(result.error); };
  if (key === "stock.settings") {
    const saved = await storeStockSettings(businessId, userId, { ...current.stock, ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) });
    fail(saved as { error?: string });
    return { message: "Rregullat e stokut u ruajtën. Vlejnë për porositë dhe përgjigjet e reja.", path: "products/structure" };
  }
  if (key === "structure.fields") { fail(await storeOwnFields(businessId, userId, input.fields) as { error?: string }); return { message: "Fushat e produkteve u ruajtën.", path: "products/structure" }; }
  if (key === "structure.questions") { fail(await storeQuestions(businessId, userId, input.questions) as { error?: string }); return { message: "Pyetjet u ruajtën. Te çdo produkt zgjedh cilat bën Agjenti.", path: "agents/process" }; }
  if (key === "structure.kind") {
    const saved = await storeItemSetup(businessId, userId, { kind: input.kind ?? current.item.kind, plural: input.plural ?? current.item.plural, singular: input.singular ?? current.item.singular });
    fail(saved); return { message: ("success" in saved && saved.success) || "U ruajt.", path: "products/structure" };
  }
  if (key === "modules.configure") {
    const prepared = await prepareSettingsOperation(businessId, key, input);
    const saved = await storeModules(businessId, userId, prepared.shown ?? []);
    fail(saved); return { message: ("success" in saved && saved.success) || "U ruajt.", path: "settings/modules" };
  }
  if (key === "catalog.sync") {
    const described = describeSync(await syncLinkedProducts({ businessId, userId }));
    if (described.error && !described.success) throw new SettingsError(described.error);
    return { message: described.success ?? described.error ?? "Produktet u rifreskuan.", path: "products" };
  }
  const probe = await probeLinkedCatalog({ businessId });
  return { message: probe.ok ? "Lidhja me webin punon." : "Lidhja me webin nuk u përgjigj si duhet. Kontrolloje te Integrimet.", path: "integrations" };
}
