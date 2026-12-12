/**
 * Perishable-product delivery windows (issue #248).
 *
 * `products.delivery_window` (agr-ops migration 083; replaces the old
 * requires_same_day_delivery boolean) names the SLOWEST courier class a
 * product tolerates:
 *
 *   standard -> every service_type
 *   same_day -> { instant, same_day }
 *   instant  -> { instant }
 *
 * A cart's effective window is the MOST RESTRICTIVE among its products
 * (`instant` > `same_day` > `standard`). Issue #251 class law: the `same_day`
 * class is NEVER filtered out — past cutoff/outside staffed hours a
 * same_day row stays quotable, badged deferred, and the server accepts it
 * with delivery_deferred=true. Only `instant` rows filter out when staff are
 * not present (instantAllowed).
 *
 * Display grouping (`classifyRateGroup` in labels.ts) collapses
 * instant+same_day into one "Instan" section and CANNOT express the
 * `instant` window's allowed set — never filter with it; use
 * `classifyServiceClass`.
 */

import type { NormalizedRate } from "@/lib/types/shipping";

export type DeliveryWindow = "standard" | "same_day" | "instant";

/** #248 req 3: shared copy for the restricted-cart postal/no-destination
 * path (hook postal skip, page GEO_REQUIRED mapping). */
export const DELIVERY_WINDOW_GEO_COPY =
  "Produk ini hanya bisa dikirim Instan/Same-day — tandai lokasi di peta untuk menghitung ongkir, atau pilih Ambil Sendiri.";

/** Restriction rank for most-restrictive-wins (higher = stricter). */
const WINDOW_RANK: Record<DeliveryWindow, number> = {
  standard: 0,
  same_day: 1,
  instant: 2,
};

export type ServiceClass = "instant" | "same_day" | "regular";

/**
 * Three-way service taxonomy for window filtering — single source of truth.
 * Case-insensitive; tolerates both `same_day` and `sameday` spellings (same
 * tolerance as classifyRateGroup). Anything else/missing → `regular`
 * (fail-closed for restricted carts: a rate we cannot classify is never
 * allowed through a restriction).
 */
export function classifyServiceClass(
  serviceType: string | null | undefined
): ServiceClass {
  const t = serviceType?.toLowerCase();
  if (t === "instant") return "instant";
  if (t === "same_day" || t === "sameday") return "same_day";
  return "regular";
}

/** Service classes a window permits (cutoff-independent). */
export function allowedClassesForWindow(window: DeliveryWindow): ServiceClass[] {
  switch (window) {
    case "instant":
      return ["instant"];
    case "same_day":
      return ["instant", "same_day"];
    default:
      return ["instant", "same_day", "regular"];
  }
}

/**
 * Effective allowed classes at quote/render time (issue #251 class law —
 * replaces #248's "restricted window past cutoff drops same_day"):
 * `same_day` is NEVER removed from the window base set — it is the deferred
 * vehicle (an out-of-hours same_day row stays visible, badged deferred, and
 * the server accepts it with delivery_deferred=true). Only `instant` filters
 * out when `!instantAllowed` (staff not present). So a `same_day`-window cart
 * always has ≥ one quotable row; an `instant`-window cart outside staffed
 * hours is the disclosed empty-set exception (the server's
 * COURIER_NOT_ALLOWED 400 is the correct behavior there).
 */
export function allowedClassesForCart(
  window: DeliveryWindow,
  instantAllowed: boolean
): ServiceClass[] {
  const allowed = allowedClassesForWindow(window);
  return instantAllowed ? allowed : allowed.filter((c) => c !== "instant");
}

/** Most restrictive window over a list (empty/unknown → standard). */
export function mostRestrictiveWindow(
  windows: (DeliveryWindow | null | undefined)[]
): DeliveryWindow {
  let best: DeliveryWindow = "standard";
  for (const w of windows) {
    if (!w || !(w in WINDOW_RANK)) continue;
    if (WINDOW_RANK[w] > WINDOW_RANK[best]) best = w;
  }
  return best;
}

/**
 * Rate predicate using the NormalizedRate shape the checkout hook holds.
 * `serviceType` is optional on the wire — missing/unknown → `regular` →
 * dropped for any restricted cart (fail-closed).
 */
export function rateAllowed(
  rate: Pick<NormalizedRate, "serviceType">,
  window: DeliveryWindow,
  instantAllowed: boolean
): boolean {
  return allowedClassesForCart(window, instantAllowed).includes(
    classifyServiceClass(rate.serviceType)
  );
}

/** Filter-state shape the client hook threads through (issue #251: gains
 * `instantAllowed`; `deferred`/`promiseText` ride along for badge copy but
 * the filter itself keys on the allowed set only). */
export interface WindowFilterState {
  window: DeliveryWindow;
  pastCutoff: boolean;
  instantAllowed: boolean;
}

/**
 * Filter quoted rates down to what the cart's window allows.
 * `windowState === null` (delivery-window endpoint down / not yet loaded) →
 * no-op: the UI degrades to the unrestricted list and /api/checkout remains
 * the hard gate.
 */
export function filterRatesByWindow(
  rates: NormalizedRate[],
  windowState: WindowFilterState | null
): NormalizedRate[] {
  if (!windowState || windowState.window === "standard") return rates;
  return rates.filter((r) => rateAllowed(r, windowState.window, windowState.instantAllowed));
}

/**
 * #248 req 4/6: the same-day-class test for a LIVE rate (BiteshipPricing or
 * NormalizedRate shape). Conjunction: courier in {grab, gojek} AND
 * classifyServiceClass(service_type) === 'same_day'. NEVER reuse
 * scheduledDelivery.isSameDayCourier here — it matches courier_service_code,
 * so a code/type-mismatched rate gets a false label/gate. (The draft path
 * keeps the code predicate because orders persist no service_type.)
 */
export function isSameDayWindowRate(
  rate: {
    courier_code?: string;
    courier?: string;
    service_type?: string | null;
    serviceType?: string | null;
  }
): boolean {
  const courier = (rate.courier_code ?? rate.courier ?? "").toLowerCase();
  if (courier !== "grab" && courier !== "gojek") return false;
  return classifyServiceClass(rate.service_type ?? rate.serviceType) === "same_day";
}
