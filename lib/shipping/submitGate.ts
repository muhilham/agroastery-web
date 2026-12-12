/**
 * #248 req 4 + #251: pure submit-error-code → client state mapping for the
 * checkout page. Extracted (and unit-tested) so the canonical ORDER of state
 * actions — resetShipping → setShippingError(copy) → destination/map flags →
 * submitError banner → refresh/requote — is locked by tests without driving a
 * full form submit; the page applies the returned plan against its own
 * setters (showMap etc. are page state; the hook has no handle on them).
 *
 * Issue #251: the CUTOFF_PASSED variant is DELETED (nothing emits it — a
 * same_day selection outside dispatch hours is accepted 200 with
 * delivery_deferred=true; temporal state never 400s).
 */

import { DELIVERY_WINDOW_GEO_COPY } from "./deliveryWindow";

export type SubmitGateCode = "GEO_REQUIRED" | "COURIER_NOT_ALLOWED";

export interface GatePayload {
  /** cutoffHour/cutoffMinute from the delivery-window endpoint (server fields
   * — never a NEXT_PUBLIC mirror); null while the endpoint is down. */
  cutoff: { hour: number; minute: number } | null;
  /** Server's own message, last-resort banner fallback. */
  serverError: string | null;
}

export interface SubmitGatePlan {
  /** "reset:" prefix carries the shared geo-required copy. */
  shippingError: string | null;
  submitError: string | null;
  setNoDestination: boolean;
  setShowMap: boolean;
  /** Re-quote the current destination after the reset (COURIER_NOT_ALLOWED:
   * stale selection — refreshed window may expose allowed rows). */
  requote: boolean;
}

export const GEO_REQUIRED_COPY = DELIVERY_WINDOW_GEO_COPY;

export function planSubmitGate(code: SubmitGateCode, payload: GatePayload): SubmitGatePlan {
  if (code === "GEO_REQUIRED") {
    return {
      shippingError: GEO_REQUIRED_COPY,
      submitError: GEO_REQUIRED_COPY,
      setNoDestination: true,
      setShowMap: true,
      requote: false, // no destination to re-quote
    };
  }
  // COURIER_NOT_ALLOWED
  return {
    shippingError:
      "Pilihan pengiriman tidak tersedia untuk produk di keranjang ini — silakan pilih ulang.",
    submitError: null, // the re-quote result speaks; no banner unless it dead-ends
    setNoDestination: false, // page flips it ONLY when refreshAfterDrift() returns false
    setShowMap: false,
    requote: true, // drift path: voids selection, flows through the filtered pipeline
  };
}
