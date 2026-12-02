/**
 * Fail-loud resolver: the delivery window of a persisted ecom order (issue #248).
 *
 * Both draft-time cutoff override (createDraft → getSchedulingFields) and
 * courier-fallback tiering (attemptCourierFallback) need the same answer from
 * the order's own items, and neither call site's items projection carries
 * `variant_id` today — two ad-hoc paths would invite a fail-open `standard`
 * default. This resolver queries items → variants → products itself via the
 * admin client and THROWS on any query error (never returns `standard` on
 * failure): the draft path retries, the fallback path degrades to the human
 * alert — neither silently books a perishable order outside its window.
 *
 * `ecom_order_items.variant_id` is real for every order created by
 * /api/checkout (route.ts inserts it; FK schema.sql:1733). Rows predating it
 * (variant_id null) carry no product edge — they resolve to `standard`,
 * matching the pre-#248 behavior they were placed under.
 */

import { createSupabaseAdminClient } from "@/lib/supabase/server";
import {
  mostRestrictiveWindow,
  type DeliveryWindow,
} from "@/lib/shipping/deliveryWindow";

export async function getOrderDeliveryWindow(orderId: string): Promise<DeliveryWindow> {
  const supabase = createSupabaseAdminClient();

  const { data: items, error: itemsError } = await supabase
    .from("ecom_order_items")
    .select("variant_id")
    .eq("order_id", orderId);

  if (itemsError) {
    throw new Error(
      `[orderWindow] items query failed for order ${orderId}: ${itemsError.message}`
    );
  }

  const variantIds = [
    ...new Set(
      (items ?? [])
        .map((i) => i.variant_id)
        .filter((v): v is string => typeof v === "string" && v.length > 0)
    ),
  ];
  if (variantIds.length === 0) return "standard";

  const { data: variants, error: variantsError } = await supabase
    .from("product_variants")
    .select("id, product_id")
    .in("id", variantIds);

  if (variantsError) {
    throw new Error(
      `[orderWindow] variant query failed for order ${orderId}: ${variantsError.message}`
    );
  }

  const productIds = [
    ...new Set(
      (variants ?? [])
        .map((v) => v.product_id)
        .filter((p): p is string => typeof p === "string" && p.length > 0)
    ),
  ];
  if (productIds.length === 0) return "standard";

  const { data: products, error: productsError } = await supabase
    .from("products")
    .select("id, delivery_window")
    .in("id", productIds);

  if (productsError || !products) {
    throw new Error(
      `[orderWindow] products query failed for order ${orderId}: ${
        productsError?.message ?? "null result"
      }`
    );
  }

  return mostRestrictiveWindow(
    products.map((p) => p.delivery_window as DeliveryWindow | null)
  );
}
