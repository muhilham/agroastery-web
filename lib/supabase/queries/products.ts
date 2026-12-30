import { createSupabaseAdminClient } from "@/lib/supabase/server";
import type { SupabaseProduct } from "@/types/product";
import type { ProductDiscount, GlobalDiscount } from "@/types/discount";
import { getActiveGlobalDiscounts, getActiveProductDiscounts, getActiveProductDiscountsByProductId } from "./discounts";
import { calculateDiscountedPrice } from "@/lib/utils/discount";

export type { SupabaseProduct, SupabaseProductOption, SupabaseProductVariant, SupabaseOptionValue } from "@/types/product";
export { findMatchingVariant, getMinPrice, getMinOriginalPrice, hasAnyDiscount, getProductImageUrl } from "./productUtils";

const PRODUCT_SELECT = `
  id,
  name,
  slug,
  description,
  short_description,
  category_ids,
  images,
  image_url,
  is_active,
  is_global,
  is_global_discountable,
  delivery_window,
  unit,
  shipping_subsidy,
  brew_intents,
  total_sold_count,
  product_options (
    id, name, display_order,
    product_option_values (id, value, display_order)
  ),
  product_variants (
    id, sku, price, compare_at_price, stock_quantity, ship_weight_grams, is_active, images,
    product_variant_option_values (option_value_id)
  )
`;

/**
 * Sum of per-channel sold counts for a product, from `product_sold_counts`
 * (populated by agr-ops sync: absolute lifetime values per channel, as_of).
 *
 * Returns `null` when the table does not exist yet (agr-ops migration not
 * applied) or has no rows — callers fall back to `products.total_sold_count`.
 * The web app must never fail the PDP just because the data layer lags.
 */
export async function getAggregateSoldCount(productId: string): Promise<number | null> {
  try {
    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("product_sold_counts")
      .select("sold_count")
      .eq("product_id", productId);

    if (error || !data || data.length === 0) return null;
    return data.reduce((sum, row) => sum + (row.sold_count ?? 0), 0);
  } catch {
    // Table missing, DB down, network failure — PDP must stay up
    return null;
  }
}

export type ProductRoastInfo = {
  kind: "none" | "incomplete" | "complete";
  roast_day: string | null;
  age_days: number | null;
  bean_count: number;
  missing: string[] | null;
};

/**
 * Issue #220: the web-facing roast-freshness row, from the anon RPC
 * `product_roast_info` (agr-ops migration 108). One row: `none` = zero
 * product_beans links (non-coffee, PDP renders nothing); `complete` = every
 * linked bean has in-bin roasted stock, product day = NEWEST bean day, with
 * age_days computed WIB-pinned in SQL; `incomplete` names the beans that
 * currently have no dated in-bin stock, no date.
 *
 * Returns `null` on any failure (RPC missing pre-migration, DB down, shape
 * drift) — the PDP must never fail just because the freshness layer lags.
 * The row is shape-validated defensively: this crosses a fleet boundary.
 */
export async function getProductRoastInfo(productId: string): Promise<ProductRoastInfo | null> {
  try {
    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase.rpc("product_roast_info", {
      p_product_id: productId,
    });

    if (error || !data || data.length === 0) return null;

    const row = data[0] as Partial<ProductRoastInfo> | null;
    if (
      !row ||
      (row.kind !== "none" && row.kind !== "incomplete" && row.kind !== "complete") ||
      typeof row.bean_count !== "number" ||
      (row.roast_day != null && !/^\d{4}-\d{2}-\d{2}$/.test(row.roast_day)) ||
      (row.age_days != null && typeof row.age_days !== "number")
    ) {
      return null;
    }

    return {
      kind: row.kind,
      roast_day: row.roast_day ?? null,
      age_days: row.age_days ?? null,
      bean_count: row.bean_count,
      missing: Array.isArray(row.missing) ? row.missing : null,
    };
  } catch {
    // RPC missing, DB down, network failure — PDP must stay up
    return null;
  }
}

function enrichProductWithDiscounts(
  product: SupabaseProduct,
  productDiscounts: ProductDiscount[],
  globalDiscounts: GlobalDiscount[]
): SupabaseProduct {
  const applicableProductDiscounts = productDiscounts.filter(
    (d) => d.product_id === product.id
  );
  // Use is_global_discountable if set, otherwise fall back to is_global for backwards compatibility
  const isDiscountable = product.is_global_discountable ?? product.is_global;
  const applicableGlobalDiscounts = isDiscountable ? globalDiscounts : [];

  return {
    ...product,
    product_variants: product.product_variants.map((variant) => {
      const { discountedPrice } = calculateDiscountedPrice(
        variant.price,
        applicableProductDiscounts,
        applicableGlobalDiscounts
      );
      return {
        ...variant,
        discounted_price: discountedPrice !== variant.price ? discountedPrice : undefined,
      };
    }),
  };
}

export type ProductsResult =
  | { ok: true; products: SupabaseProduct[] }
  | { ok: false; error: unknown };

/**
 * Same fetch + enrichment as getProducts, but the Supabase error is
 * RETURNED instead of swallowed — callers that must never render a truncated
 * success (the Meta catalog feed, issue #260: a partial feed silently deletes
 * catalog items on Meta's side) can 500 instead of shipping a header-only CSV.
 */
export async function getProductsResult(): Promise<ProductsResult> {
  const supabase = createSupabaseAdminClient();

  const [productsResult, globalDiscounts, productDiscounts] = await Promise.all([
    supabase
      .from("products")
      .select(PRODUCT_SELECT)
      .eq("is_active", true)
      // Issue #264: is_global is the web-visibility switch (global = retail
      // shelf, listed on agroastery.com + /katalog + the Meta feed; private =
      // per-client portal SKU). The storefront never honored it — 26 active
      // private SKUs were publicly listed AND orderable. Private products
      // must not reach ANY browsable/orderable surface.
      .eq("is_global", true)
      .not("slug", "is", null)
      .order("name"),
    getActiveGlobalDiscounts(),
    getActiveProductDiscounts(),
  ]);

  if (productsResult.error) {
    console.error("getProducts error:", productsResult.error);
    return { ok: false, error: productsResult.error };
  }

  const products = (productsResult.data ?? []) as unknown as SupabaseProduct[];
  return {
    ok: true,
    products: products
      .filter((p) => p.product_variants?.some((v) => v.is_active))
      .map((p) => enrichProductWithDiscounts(p, productDiscounts, globalDiscounts)),
  };
}

/**
 * Feed-visible products (active, slugged, ≥1 active variant) with discounts
 * applied — the SAME gate every browsable surface uses. Errors are swallowed
 * to an empty list on purpose: PDP/katalog surfaces degrade gracefully.
 * The catalog feed uses getProductsResult() instead (issue #260).
 */
export async function getProducts(): Promise<SupabaseProduct[]> {
  const result = await getProductsResult();
  return result.ok ? result.products : [];
}

export async function getProductBySlug(slug: string): Promise<SupabaseProduct | null> {
  const supabase = createSupabaseAdminClient();

  const { data, error } = await supabase
    .from("products")
    .select(PRODUCT_SELECT)
    .eq("slug", slug)
    .eq("is_active", true)
    // Issue #264: private (client-specific) slugs 404 on the PDP — same
    // visibility law as the listing. null → the page renders notFound().
    .eq("is_global", true)
    .single();

  if (error) {
    if (error.code !== "PGRST116") {
      console.error("getProductBySlug error:", error);
    }
    return null;
  }

  const product = data as unknown as SupabaseProduct;
  const [globalDiscounts, productDiscounts] = await Promise.all([
    getActiveGlobalDiscounts(),
    getActiveProductDiscountsByProductId(product.id),
  ]);

  return enrichProductWithDiscounts(product, productDiscounts, globalDiscounts);
}

export function deriveCategoriesFromProducts(products: SupabaseProduct[]): string[] {
  const seen = new Set<string>();
  for (const p of products) {
    for (const cat of p.category_ids) {
      if (cat) seen.add(cat);
    }
  }
  return [...seen].sort();
}
