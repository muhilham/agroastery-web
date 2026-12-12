/**
 * Product-level shipping subsidy arithmetic (issue #251 §2) — PURE, one home
 * imported by the delivery-window route (display fields), the checkout route
 * (persisted truth) and the client totals line (so the UI cannot lie: same
 * code, server re-verifies independently).
 *
 * Laws:
 * - Order subsidy = MAX across the cart's DISTINCT products (never SUM —
 *   kills the N-bottle exploit: 3 bottles of a Rp10k-subsidy product still
 *   discount Rp10k, not Rp30k).
 * - Cap: applied = min(orderSubsidy, grossShipping); net ≥ 0. Pickup carts
 *   (gross 0) automatically apply 0.
 */

export interface SubsidyRow {
  shipping_subsidy: number | null;
}

/** Pre-cap order subsidy: MAX across distinct products (NULL = disabled). */
export function orderSubsidyMax(rows: SubsidyRow[]): number {
  let max = 0;
  for (const row of rows) {
    const s = row.shipping_subsidy;
    if (typeof s === "number" && Number.isFinite(s) && s > max) max = s;
  }
  return max;
}

/**
 * Apply the cap: gross shipping + pre-cap subsidy max → net shipping and the
 * applied (displayed/persisted) amount. applied ≤ gross always, so net ≥ 0.
 */
export function netShipping(
  gross: number,
  subsidyMax: number
): { net: number; applied: number } {
  const applied = Math.min(Math.max(subsidyMax, 0), Math.max(gross, 0));
  return { net: gross - applied, applied };
}
