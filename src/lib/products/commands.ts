import { changeProductLifecycle } from "./lifecycle";
import { requireActionAccess } from "@/lib/actions/access";

import type { CommandActor } from "@/lib/actions/command-actor";
import { syncLinkedProducts } from "./linked-sync";
import { createServiceSupabase } from "@/lib/supabase/service";
import { batchSummary, parseProductBatch } from "./batch";
import { parseProductForm } from "./parse";
import { loadItemSetup } from "@/lib/items/business";
import type { ProductVariant } from "./variants";

/** Replaces the product's variant table (rows with an id are updated in place). */
async function saveVariants(businessId: string, userId: string, productId: string, variants: ProductVariant[] | null) {
  if (variants === null) return {};
  const { error } = await createServiceSupabase().rpc("save_product_variants", { p_business: businessId, p_user: userId, p_product: productId, p_variants: variants });
  if (!error) return {};
  return { error: error.code === "23505" ? "Dy variante kanë të njëjtin kod/SKU ose të njëjtat vlera." : "Produkti u ruajt, por variantet jo. Provo përsëri." };
}
/** The stock section of the form, recorded by the database as adjustments with their reason. */
async function saveStock(businessId: string, userId: string, productId: string, stock: ParsedStock | null) {
  if (!stock) return {};
  const { error } = await createServiceSupabase().rpc("set_product_stock", { p_business: businessId, p_user: userId, p_product: productId,
    p_mode: stock.mode, p_quantity: stock.quantity, p_variants: stock.variants });
  if (!error) return {};
  return { error: raisedCode(error) === "stock_linked" ? "Stoku i një produkti nga uebi mbahet te uebi; këtu nuk ndryshohet."
    : "Produkti u ruajt, por stoku jo. Provo përsëri." };
}
import { requireCatalogActivation } from "./activation";
import type { ParsedStock } from "./parse";
import { keepProductPhoto, keepProductPhotos } from "./photo-copy";
import { raisedCode } from "@/lib/supabase/errors";
import { readOfferedFulfillment } from "@/lib/fulfillment/config";
import { productMethodsError } from "@/lib/fulfillment/model";

type ParsedProduct = Exclude<ReturnType<typeof parseProductForm>, { error: string }>;

const productMethodsMessages: Record<string, string> = {
  product_methods_required: "Zgjidh të paktën një mënyrë dorëzimi për produktin, ose «Me çdo mënyrë».",
  invalid_product_methods: "Një mënyrë dorëzimi nuk është më te Porositë → Cilësimet. Rifresko faqen.",
};
/** A product limited to some delivery methods names only methods of this business (the database trusts the ids). */
async function productMethodsCheck(businessId: string, parsed: ParsedProduct): Promise<string | null> {
  if (parsed.fulfillmentMethodIds === undefined || parsed.fulfillmentMethodIds === null) return null;
  let methods: { id: string }[];
  try { methods = (await readOfferedFulfillment(businessId)).config.methods; } catch { return "Mënyrat e dorëzimit nuk u lexuan. Provo përsëri."; }
  const code = productMethodsError(parsed.fulfillmentMethodIds, methods);
  return code ? productMethodsMessages[code] : null;
}

/**
 * Photos from outside are kept in the platform's storage before they are saved (an Instagram link expires): the
 * single photo, or every photo of the gallery with its title, whose first photo is the cover.
 */
async function keepParsedPhotos(businessId: string, parsed: ParsedProduct) {
  if (!parsed.photos) { parsed.imageUrl = await keepProductPhoto(businessId, parsed.imageUrl); return; }
  const kept = await keepProductPhotos(businessId, parsed.photos.map(photo => photo.url));
  parsed.photos = parsed.photos.map((photo, index) => ({ ...photo, url: kept[index] ?? photo.url }))
    .filter((photo, index, all) => all.findIndex(other => other.url === photo.url) === index);
  parsed.imageUrl = parsed.photos[0]?.url ?? null;
}

function rowFromParsed(
  businessId: string,
  parsed: Exclude<ReturnType<typeof parseProductForm>, { error: string }>,
  source?: "manual" | "linked",
) {
  return {
    business_id: businessId,
    name: parsed.name,
    description: parsed.description,
    sku: parsed.sku,
    image_url: parsed.imageUrl,
    ...(parsed.photos ? { photos: parsed.photos } : {}),
    price_amount: parsed.price,
    ...(parsed.priceMode ? { price_mode: parsed.priceMode, price_max: parsed.priceMax, price_unit: parsed.priceUnit } : {}),
    currency: parsed.currency,
    ...(parsed.otherPrices ? { other_prices: parsed.otherPrices } : {}),
    is_active: parsed.isActive,
    ...(parsed.agentOrders === null ? {} : { agent_orders: parsed.agentOrders }),
    ...(parsed.selling === undefined ? {} : { selling: parsed.selling }),
    ...(parsed.variantPriceDisplay === undefined ? {} : { variant_price_display: parsed.variantPriceDisplay }),
    ...(parsed.fulfillmentMethodIds === undefined ? {} : { fulfillment_method_ids: parsed.fulfillmentMethodIds }),
    ...(parsed.itemKind ? { item_kind: parsed.itemKind, attributes: parsed.attributes, availability: parsed.availability } : {}),
    updated_at: new Date().toISOString(),
    ...(source ? { source } : {}),
  };
}

export async function createProduct(
  actor: CommandActor,
  form: FormData,
): Promise<{ error?: string; success?: string }> {
  const user = { id: actor.userId }, access = { business: actor.business };
  try { await requireActionAccess(access.business.id,user.id,"product.create"); } catch(e) { return {error:e instanceof Error?e.message:"Veprimi nuk lejohet."}; }

  const parsed = parseProductForm(form, { fields: (await loadItemSetup(access.business.id)).fields });
  if ("error" in parsed) return parsed;
  const methodsProblem = await productMethodsCheck(access.business.id, parsed);
  if (methodsProblem) return { error: methodsProblem };
  // A photo from outside is kept in the platform's storage before it is saved (an Instagram link expires).
  await keepParsedPhotos(access.business.id, parsed);
  if (form.get("save_mode") === "draft") parsed.isActive = false;
  if (parsed.isActive) {
    try { await requireCatalogActivation(access.business.id, [rowFromParsed(access.business.id, parsed)]); }
    catch (error) { return { error: error instanceof Error ? error.message : "Nuk u verifikua katalogu." }; }
  }
  const { data: created, error } = await createServiceSupabase()
    .from("products")
    .insert(rowFromParsed(access.business.id, parsed, "manual"))
    .select("id")
    .maybeSingle();
  if (error) {
    return {
      error:
        error.code === "23505"
          ? "Ky SKU përdoret tashmë nga një produkt tjetër."
          : "Produkti nuk u krijua. Provo përsëri.",
    };
  }
  if (parsed.variants?.length) {
    const saved = created?.id ? await saveVariants(access.business.id, user.id, created.id, parsed.variants) : { error: "Produkti u ruajt, por variantet jo. Hape produktin dhe shtoji përsëri." };
    if (saved.error) return saved;
  }
  const counted = created?.id ? await saveStock(access.business.id, user.id, created.id, parsed.stock) : {};
  if (counted.error) return counted;
  return { success: "Produkti u krijua." };
}

export async function updateProduct(
  actor: CommandActor,
  form: FormData,
): Promise<{ error?: string; success?: string }> {
  const user = { id: actor.userId }, access = { business: actor.business };

  const id = String(form.get("product_id") ?? "");
  if (!id) return { error: "Produkti nuk është i vlefshëm." };
  const expected = String(form.get("updated_at") ?? "");
  if (!Number.isFinite(Date.parse(expected))) return { error: "Rifresko produktin përpara ruajtjes." };

  const parsed = parseProductForm(form, { fields: (await loadItemSetup(access.business.id)).fields });
  if ("error" in parsed) return parsed;
  const methodsProblem = await productMethodsCheck(access.business.id, parsed);
  if (methodsProblem) return { error: methodsProblem };
  // A photo from outside is kept in the platform's storage before it is saved (an Instagram link expires).
  await keepParsedPhotos(access.business.id, parsed);
  if (form.get("save_mode") === "draft") parsed.isActive = false;
  if (parsed.isActive) {
    try { await requireCatalogActivation(access.business.id, [rowFromParsed(access.business.id, parsed)]); }
    catch (error) { return { error: error instanceof Error ? error.message : "Nuk u verifikua katalogu." }; }
  }
  const { data, error } = await createServiceSupabase()
    .from("products")
    .update({ ...rowFromParsed(access.business.id, parsed), updated_at: new Date(Math.max(Date.now(), Date.parse(expected) + 1)).toISOString() })
    .eq("updated_at", expected)
    .eq("id", id)
    .eq("business_id", access.business.id)
    .select("id")
    .maybeSingle();
  if (error) {
    return {
      error:
        error.code === "23505"
          ? "Ky SKU përdoret tashmë nga një produkt tjetër."
          : "Produkti nuk u përditësua.",
    };
  }
  if (!data) return { error: "Produkti ndryshoi ose u hoq. Rifresko faqen përpara ruajtjes." };
  const saved = await saveVariants(access.business.id, user.id, id, parsed.variants);
  if (saved.error) return saved;
  const counted = await saveStock(access.business.id, user.id, id, parsed.stock);
  if (counted.error) return counted;
  return { success: "Ndryshimet u ruajtën." };
}

export async function deleteProduct(actor: CommandActor, form: FormData) {
  const user = { id: actor.userId }, access = { business: actor.business };
  const id = String(form.get("product_id") ?? "");
  if (!id) return { error: "Produkti nuk është i vlefshëm." };

  try {
    const result = await changeProductLifecycle({ businessId: access.business.id, userId: user.id, id,
      expected: String(form.get("updated_at") ?? ""), operation: "delete" });
    return { success: result.message };
  } catch (error) { return { error: (error as Error).message }; }
}

export async function linkExternalProduct(actor: CommandActor, form: FormData) {
  const user = { id: actor.userId }, access = { business: actor.business };
  try { await requireActionAccess(access.business.id,user.id,"product.create"); } catch(e) { return {error:e instanceof Error?e.message:"Veprimi nuk lejohet."}; }

  const externalId = String(form.get("external_id") ?? "").trim();
  const name = String(form.get("name") ?? "").trim();
  if (!externalId || !name)
    return { error: "Produkti i jashtëm nuk është i vlefshëm." };

  const parsed = parseProductForm(form);
  if ("error" in parsed) return parsed;
  // A photo from outside is kept in the platform's storage before it is saved (an Instagram link expires).
  await keepParsedPhotos(access.business.id, parsed);

  const db = createServiceSupabase();
  const { data: existing, error: existingError } = await db
    .from("products")
    .select("id")
    .eq("business_id", access.business.id)
    .eq("external_id", externalId)
    .maybeSingle();
  if (existingError)
    return { error: "Nuk u verifikua lidhja e produktit. Provo përsëri." };
  if (parsed.isActive) {
    try { await requireCatalogActivation(access.business.id, [rowFromParsed(access.business.id, parsed)]); }
    catch (error) { return { error: error instanceof Error ? error.message : "Nuk u verifikua katalogu." }; }
  }

  const row = {
    ...rowFromParsed(access.business.id, { ...parsed, name }, "linked"),
    external_id: externalId,
  };
  let productId: string;
  if (existing) {
    const { error } = await db
      .from("products")
      .update(row)
      .eq("id", existing.id).eq("business_id", access.business.id);
    if (error) return { error: "Produkti i lidhur nuk u përditësua." };
    productId = existing.id;
  } else {
    const { data: inserted, error } = await db.from("products").insert(row).select("id").single();
    if (error || !inserted) return { error: "Produkti nuk u lidh. Provo përsëri." };
    productId = inserted.id;
  }
  // Prices, variants and the order's choices come from the live website catalog, not from the form.
  const sync = await syncLinkedProducts({ businessId: access.business.id, userId: user.id, productIds: [productId] })
    .catch((e: unknown) => ({ synced: 0, missing: [], failed: [{ name, error: e instanceof Error ? e.message : "Katalogu nuk u lexua." }] }));
  if (!sync.synced) {
    const reason = sync.failed[0]?.error ?? "Produkti nuk gjendet më në katalogun e webit.";
    return { error: `Produkti u lidh, por variantet dhe çmimet nuk u morën nga webi: ${reason} Provo «Rifresko nga webi».` };
  }
  return { success: "Produkti u lidh nga katalogu i jashtëm, me variantet dhe çmimet e webit." };
}

export async function importProductBatch(
  actor: CommandActor,
  payload: {
    items?: unknown;
  },
) {
  const user = { id: actor.userId }, access = { business: actor.business };
  try { await requireActionAccess(access.business.id,user.id,"product.create"); } catch(e) { return {error:e instanceof Error?e.message:"Veprimi nuk lejohet."}; }

  const parsed = parseProductBatch(payload?.items);
  if ("error" in parsed) return parsed;

  const db = createServiceSupabase();
  const externalIds = parsed.items.flatMap((item) =>
    item.externalId ? [item.externalId] : [],
  );
  const existing = new Map<string, string>();
  if (externalIds.length) {
    const { data, error } = await db
      .from("products")
      .select("id, external_id")
      .eq("business_id", access.business.id)
      .in("external_id", externalIds);
    if (error)
      return { error: "Produktet ekzistuese nuk u verifikuan. Provo përsëri." };
    for (const row of (data ?? []) as {
      id: string;
      external_id: string | null;
    }[]) {
      if (row.external_id && row.id) existing.set(row.external_id, row.id);
    }
  }

  let created = 0;
  let updated = 0;
  let skipped = parsed.skipped;
  let reason = "";
  const now = new Date().toISOString();

  // Photos from the posts or pages are kept in the platform's storage first; a photo that cannot be read keeps its link.
  const photos = await keepProductPhotos(access.business.id, parsed.items.map((item) => item.imageUrl));
  for (const [index, item] of parsed.items.entries()) {
    const fields = {
      name: item.name,
      description: item.description,
      image_url: photos[index],
      price_amount: item.price,
      currency: item.currency,
      updated_at: now,
      ...(item.sku ? { sku: item.sku } : {}),
    };
    const currentId = item.externalId
      ? existing.get(item.externalId)
      : undefined;
    const result = currentId
      ? await db
          .from("products")
          .update(fields)
          .eq("id", currentId)
          .eq("business_id", access.business.id)
      : await db.from("products").insert({
          ...fields,
          business_id: access.business.id,
          is_active: false,
          source: "manual",
          ...(item.externalId ? { external_id: item.externalId } : {}),
        });
    if (result.error) {
      skipped += 1;
      if (!reason) {
        reason =
          result.error.code === "23505"
            ? "Një SKU është i zënë."
            : "Një produkt nuk u ruajt.";
      }
    } else if (currentId) updated += 1;
    else created += 1;
  }

  if (!created && !updated)
    return { error: reason || "Asnjë produkt nuk u ruajt." };
  return { success: batchSummary(created, updated, skipped) };
}

export async function bulkConfigureProducts(
  actor: CommandActor,
  payload: {
    ids: string[];
    mode: "activate" | "draft";
    expected?: Record<string, string>;
  },
): Promise<{ error?: string; success?: string }> {
  const user = { id: actor.userId }, access = { business: actor.business };
  const ids = Array.isArray(payload?.ids) ? [...new Set(payload.ids)] : [];
  if (
    !ids.length ||
    ids.length > 100 ||
    ids.some((id) => typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) ||
    !["activate", "draft"].includes(payload.mode)
  )
    return { error: "Zgjidh 1–100 produkte të vlefshme." };
  const db = createServiceSupabase();
  const { data: rows, error } = await db
    .from("products")
    .select("id,price_amount,price_mode,price_max,currency,updated_at")
    .eq("business_id", access.business.id)
    .in("id", ids);
  if (error || rows?.length !== ids.length)
    return {
      error: "Disa produkte nuk u gjetën në këtë biznes. Rifresko listën.",
    };
  if (payload.mode === "activate") {
    try { await requireCatalogActivation(access.business.id, rows); }
    catch (error) { return { error: error instanceof Error ? error.message : "Nuk u verifikua katalogu." }; }
  }
  const changes = { is_active: payload.mode === "activate" };
  const saved = await db.rpc("configure_product_batch", {
    p_business: access.business.id, p_user: user.id, p_ids: ids,
    p_expected: payload.expected ?? Object.fromEntries(rows.map(row => [row.id, row.updated_at])),
    p_changes: changes,
  });
  if (saved.error || saved.data !== ids.length) return { error: "Produktet ndryshuan ose grupi nuk u ruajt. Rifresko përpara riprovimit." };
  return { success: `U përditësuan ${saved.data ?? 0} produkte.` };
}
