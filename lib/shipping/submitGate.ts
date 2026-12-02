/**
 * #248 req 4: pure submit-error-code → client state mapping for the checkout
 * page. Extracted (and unit-tested) so the canonical ORDER of state actions —
 * resetShipping → setShippingError(copy) → destination/map flags →
 * submitError banner → refresh/requote — is locked by tests without driving a
 * full form submit; the page applies the returned plan against its own
 * setters (showMap etc. are page state; the hook has no handle on them).
 */

import { DELIVERY_WINDOW_GEO_COPY } from "./deliveryWindow";

export type SubmitGateCode = "GEO_REQUIRED" | "COURIER_NOT_ALLOWED" | "CUTOFF_PASSED";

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
   * stale selection; CUTOFF_PASSED: refreshed window may expose Instan rows). */
  requote: boolean;
}

export const GEO_REQUIRED_COPY = DELIVERY_WINDOW_GEO_COPY;

const fmt = (h: number, m: number) => `${h}:${String(m).padStart(2, "0")}`;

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
  if (code === "COURIER_NOT_ALLOWED") {
    return {
      shippingError:
        "Pilihan pengiriman tidak tersedia untuk produk di keranjang ini — silakan pilih ulang.",
      submitError: null, // the re-quote result speaks; no banner unless it dead-ends
      setNoDestination: false, // page flips it ONLY when refreshAfterDrift() returns false
      setShowMap: false,
      requote: true, // drift path: voids selection, flows through the filtered pipeline
    };
  }
  // CUTOFF_PASSED — terminal banner (time from req-1 fields, not a literal).
  const banner = payload.cutoff
    ? `Batas order same-day ${fmt(payload.cutoff.hour, payload.cutoff.minute)} WIB sudah lewat untuk produk ini — pilih kurir Instan atau Ambil Sendiri`
    : payload.serverError ?? "Batas order same-day sudah lewat untuk produk ini.";
  return {
    shippingError: null, // empty list + amber panel would misread as "no couriers"
    submitError: banner,
    setNoDestination: false,
    setShowMap: false,
    requote: true, // window state refreshed past-cutoff → buyer can pick Instan
  };
}
