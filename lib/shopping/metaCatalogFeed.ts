/**
 * Meta product-catalog scheduled feed (issue #260) — the pure half of
 * GET /api/meta/catalog.csv.
 *
 * One row per ACTIVE variant of every feed-visible product (the caller
 * supplies getProductsResult() products: active, slugged, ≥1 active variant —
 * the same gate /katalog and the buyable PDPs use). The catalog must stay
 * consistent with the OG `product:` tags the PDP serves (lib/shopping/
 * metaProduct.ts) — Meta cross-checks catalog rows against landing pages:
 *   - availability parity: stock_quantity > 0 (exactly the PDP/OG rule)
 *   - price parity: discounted_price ?? price (exactly what the page sells)
 *   - retailer_item_id vs id: OG falls back to productId when a variant has
 *     no SKU; the feed falls back to variant.id — TODAY moot (every
 *     feed-visible variant has a SKU; the 12 null-SKU variants ride 3
 *     inactive wholesale products), see the issue's "Known parity gap".
 *
 * Format: RFC-4180 (quoted fields, doubled quotes, CRLF), no BOM, fixed
 * column order, header always present.
 */
import type { SupabaseProduct, SupabaseProductVariant } from "@/types/product";
import { stripHtml } from "@/lib/utils";
import { variantSizeGrams } from "@/lib/seo/arabica-pricing";
import { getVariantImageUrl } from "@/lib/supabase/queries/productUtils";

export const CATALOG_COLUMNS = [
  "id",
  "item_group_id",
  "title",
  "description",
  "link",
  "image_link",
  "availability",
  "price",
  "sale_price",
  "condition",
  "identifier_exists",
  "brand",
  "product_type",
] as const;

const DEFAULT_PRODUCT_TYPE = "Coffee > Roasted Beans";
const TITLE_MAX = 150;
const DESCRIPTION_MAX = 5000;

/** Format `185000 IDR` — plain integer rupiah, space + ISO code. */
export function idrPrice(amount: number): string {
  return `${Math.round(amount)} IDR`;
}

/** RFC-4180 field escaping: quote + double embedded quotes when needed. */
export function escapeCsvField(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * `<Name> — 250 g` / `1 kg` via the purchasablePackPrices size axis;
 * fallback: the variant's option-value labels joined with ` · `, then the
 * bare name. Capped at 150 chars.
 */
export function feedTitle(product: SupabaseProduct, variant: SupabaseProductVariant): string {
  const grams = variantSizeGrams(product, variant);
  let title = product.name;
  if (grams !== null) {
    const size = grams % 1000 === 0 ? `${grams / 1000} kg` : `${grams} g`;
    title = `${product.name} — ${size}`;
  } else {
    const valueIndex = new Map<string, string>();
    for (const option of product.product_options ?? []) {
      for (const value of option.product_option_values ?? []) {
        valueIndex.set(value.id, value.value);
      }
    }
    const labels = (variant.product_variant_option_values ?? [])
      .map((link) => valueIndex.get(link.option_value_id))
      .filter((v): v is string => Boolean(v));
    if (labels.length > 0) {
      title = `${product.name} — ${labels.join(" · ")}`;
    }
  }
  return title.slice(0, TITLE_MAX);
}

/**
 * The variant image (then product image/image_url), resolved to absolute
 * https — the getProductImageUrl fallback `/assets/placeholder.png` is
 * relative and must be prefixed with the site URL (defensive guard: no
 * feed-visible product hits it today, but a future imageless product must
 * not ship a relative image_link).
 */
export function feedImageUrl(
  product: SupabaseProduct,
  variant: SupabaseProductVariant,
  siteUrl: string
): string {
  const url = getVariantImageUrl(variant, product);
  if (/^https:\/\//i.test(url)) return url;
  if (/^http:\/\//i.test(url)) return url.replace(/^http:/i, "https:");
  return `${siteUrl}${url.startsWith("/") ? "" : "/"}${url}`;
}

/** `short_description` else the PDP's stripHtml(description), cap ~5000. */
export function feedDescription(product: SupabaseProduct): string {
  const text =
    product.short_description?.trim() || stripHtml(product.description ?? "").trim() || product.name;
  return text.slice(0, DESCRIPTION_MAX);
}

export type CatalogRow = Record<(typeof CATALOG_COLUMNS)[number], string>;

export function buildCatalogRow(
  product: SupabaseProduct,
  variant: SupabaseProductVariant,
  siteUrl: string
): CatalogRow {
  const price = idrPrice(variant.price);
  // discounted_price is set by getProducts' discount enrichment ONLY when a
  // discount applies. compare_at_price is deliberately NOT mapped: populated
  // on ~97 variants but rendered nowhere in the UI — advertising a
  // strikethrough the page never shows would poison catalog health.
  const salePrice =
    variant.discounted_price !== undefined && variant.discounted_price !== null
      ? idrPrice(variant.discounted_price)
      : "";
  return {
    // sku ?? variant.id — NOT the OG productId fallback (multi-variant
    // products would collide); unique per row required.
    id: variant.sku ?? variant.id,
    item_group_id: product.id,
    title: feedTitle(product, variant),
    description: feedDescription(product),
    // resolveInitialSelection matches on variant id → the PDP shows THIS
    // variant, keeping the row and the landing page's OG tags in sync.
    link: `${siteUrl}/product/${product.slug}?variant=${variant.id}`,
    image_link: feedImageUrl(product, variant, siteUrl),
    // Parity with the PDP/OG rule: in stock iff stock_quantity > 0
    // (0 and null are both false — never special-cased).
    availability: variant.stock_quantity > 0 ? "in_stock" : "out_of_stock",
    price,
    sale_price: salePrice,
    condition: "new",
    // SKUs are internal merchant ids — no GTIN/MPN exists; omission would
    // make Meta flag every row for missing identifiers.
    identifier_exists: "false",
    brand: "Agroastery",
    // category_ids stores category NAME strings (no joinable table); empty
    // is common → default.
    product_type: product.category_ids?.[0] || DEFAULT_PRODUCT_TYPE,
  };
}

export function buildCatalogRows(products: SupabaseProduct[], siteUrl: string): CatalogRow[] {
  const rows: CatalogRow[] = [];
  for (const product of products) {
    // Issue #264: defense-in-depth at the feed's own choke point — the
    // shared getter filters private/inactive products, but a future refactor
    // that swaps the source must not leak client-specific SKUs to Meta's
    // commerce catalog. Private product orderability is separately 400'd in
    // the checkout route.
    if (product.is_active !== true || product.is_global !== true) continue;
    for (const variant of product.product_variants ?? []) {
      if (!variant.is_active) continue; // payload still carries inactive variants
      rows.push(buildCatalogRow(product, variant, siteUrl));
    }
  }
  return rows;
}

export function buildCatalogCsv(products: SupabaseProduct[], siteUrl: string): string {
  const lines = [CATALOG_COLUMNS.join(",")];
  for (const row of buildCatalogRows(products, siteUrl)) {
    lines.push(CATALOG_COLUMNS.map((c) => escapeCsvField(row[c])).join(","));
  }
  return lines.join("\r\n");
}
