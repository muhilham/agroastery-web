"use client";

import { useCallback, useEffect, useMemo } from "react";
import { useWatch, type Control } from "react-hook-form";
import { z } from "zod";
import { useDebounce } from "@/lib/hooks/useDebounce";
import { useShippingCalculator } from "@/lib/hooks/useShippingCalculator";
import { buildQuoteItems, CHECKOUT_COURIERS_POSTAL, CHECKOUT_COURIERS_GEO } from "@/lib/checkout/shippingQuote";
import { filterRatesByWindow, DELIVERY_WINDOW_GEO_COPY } from "@/lib/shipping/deliveryWindow";
import type { DeliveryWindow } from "@/lib/shipping/deliveryWindow";
import type { CartItem } from "@/lib/stores/cart";
import type { Address } from "@/lib/hooks/useAddresses";
import type { TForm } from "@/app/(root)/checkout/checkoutSchemas";

/**
 * Usable shipping destination from a saved address: geo wins, then the saved
 * postal_code, then a 5-digit code embedded in the address line — the SAME
 * fallbacks `applyAddressToForm` uses to fill the form. Returns null when the
 * address yields no destination (buyer must supply one).
 */
export function destinationFromAddress(
  addr: Pick<Address, "latitude" | "longitude" | "postal_code" | "address_line">
): { lat: number; lng: number } | { postalCode: string } | null {
  if (typeof addr.latitude === "number" && typeof addr.longitude === "number") {
    return { lat: addr.latitude, lng: addr.longitude };
  }
  if (addr.postal_code) return { postalCode: addr.postal_code };
  const embedded = addr.address_line?.match(/\b(\d{5})\b/);
  if (embedded) return { postalCode: embedded[1] };
  return null;
}

/**
 * Checkout shipping-quote lifecycle (extracted from checkout-page-content.tsx
 * for issue #143 — zero behavior changes intended).
 *
 * Owns: watched postal/geo inputs → debounce → calculateShipping, the
 * cart-change re-quote effect, and the post-409 drift refresh. The component
 * keeps address selection state and passes it in as `quoteGateOpen`
 * (true while "new address"/guest mode is active, matching the old
 * `selectedAddressId !== "new" && selectedAddressId !== null` early-returns).
 */
export function useCheckoutShipping(options: {
  control: Control<TForm>;
  cartItems: CartItem[];
  /** Fire the postal/geo watch effects only in "new address" or guest mode. */
  quoteGateOpen: boolean;
  /** Live form values for the post-drift refresh (form.getValues). */
  getValues: () => Pick<TForm, "postalCode" | "lat" | "lng">;
  /** #248 + #251: cart delivery-window state from useDeliveryWindow. null
   * (endpoint down / not loaded) => filtering is a no-op; /api/checkout stays
   * the gate. Filter keys on `instantAllowed` (#251 class law); the rest of
   * the fields feed badge copy downstream. Must be identity-stable
   * (useMemo'd) — consumers guard on reference. */
  windowState?: {
    window: DeliveryWindow;
    pastCutoff: boolean;
    instantAllowed: boolean;
    deferred?: boolean;
    promiseText?: string;
  } | null;
  /** #248 req 3: page wires () => setShowMap(true) — showMap is page state;
   * the hook has no handle on it. */
  onRequireMap?: () => void;
  /** #248 req 2: page wires useDeliveryWindow().retryOnce; the 400 mappings
   * call it before refreshAfterDrift when windowState was null. */
  onWindowRetry?: () => void;
}) {
  const {
    control,
    cartItems,
    quoteGateOpen,
    getValues,
    windowState = null,
    onRequireMap,
    onWindowRetry,
  } = options;

  const {
    shippingRates,
    location,
    isLoadingShipping,
    shippingError,
    selectedShipping,
    setSelectedShipping,
    calculateShipping,
    resetShipping,
    setShippingError,
  } = useShippingCalculator();

  const watchedPostalCode = useWatch({ control, name: "postalCode" });
  const debouncedPostalCode = useDebounce(watchedPostalCode, 800);
  const watchedLat = useWatch({ control, name: "lat" });
  const watchedLng = useWatch({ control, name: "lng" });

  // One quote line per cart line: totalized weight, qty collapsed to 1,
  // dims matching createDraft (issue #138 — Biteship multiplies weight×qty
  // per item, so merged weight + real quantity inflated rates up to 4x).
  const quoteItems = useMemo(
    () =>
      buildQuoteItems(
        cartItems.map((i) => ({
          name: i.productName,
          unitPrice: i.unitPrice,
          weightGramsPerUnit: i.shipWeightGrams,
          quantity: i.quantity,
        }))
      ),
    [cartItems]
  );

  // #248 req 3: restricted carts cannot buy from a postal-only destination —
  // CHECKOUT_COURIERS_POSTAL never includes the geo couriers, so the filtered
  // list would be empty with the wrong message. Skip the quote and drive the
  // pin UI open instead (canonical order: reset → error copy → map). The
  // skip lives HERE, not in the watch effect, so every re-entry (typing,
  // saved-address postal, drift re-quote) honors it.
  const restrictedNoGeo = Boolean(windowState && windowState.window !== "standard");
  const WINDOW_UNREACHABLE_COPY =
    "produk ini hanya bisa dikirim Instan; alamat di luar jangkauan";

  const handleCalculateShippingByPostal = useCallback(async (postalCode: string) => {
    if (cartItems.length === 0) return;
    if (restrictedNoGeo) {
      resetShipping(); // stale geo rates would suppress the amber panel (:443 gate)
      setShippingError(DELIVERY_WINDOW_GEO_COPY);
      onRequireMap?.(); // the "Coba tandai lokasi di peta" affordance must be live
      return;
    }
    try {
      await calculateShipping({
        originPostalCode: process.env.NEXT_PUBLIC_ORIGIN_POSTAL_CODE || "12440",
        destinationPostalCode: postalCode,
        couriers: CHECKOUT_COURIERS_POSTAL,
        items: quoteItems,
      });
    } catch {
      // error already surfaced via shippingError state
    }
  }, [cartItems, quoteItems, calculateShipping, restrictedNoGeo, resetShipping, setShippingError, onRequireMap]);

  const handleCalculateShippingByGeo = useCallback(async (lat: number, lng: number) => {
    if (cartItems.length === 0) return;
    try {
      // #248: geo quotes keep requesting CHECKOUT_COURIERS_GEO unchanged —
      // restricted carts narrow via ROW FILTERING (below), never via the
      // requested courier list.
      await calculateShipping({
        originPostalCode: process.env.NEXT_PUBLIC_ORIGIN_POSTAL_CODE || "12440",
        destinationLatitude: lat,
        destinationLongitude: lng,
        couriers: CHECKOUT_COURIERS_GEO,
        items: quoteItems,
      });
    } catch {
      // error already surfaced via shippingError state
    }
  }, [cartItems, quoteItems, calculateShipping]);

  // #248 req 2 — SINGLE CHOKE POINT: every quote-set path (postal, geo,
  // requoteDestination, refreshAfterDrift via requoteDestination, quoteForAddress
  // via the two handlers) funnels through useShippingCalculator's state, and
  // the hook's RETURNED rates below are window-filtered, so no path bypasses
  // the filter. windowState null (down/not loaded) => no-op (standard render;
  // /api/checkout stays the hard gate).
  const visibleRates = useMemo(
    () => filterRatesByWindow(shippingRates, windowState),
    [shippingRates, windowState]
  );

  // Post-filter emptiness (raw non-empty, filtered empty — e.g. pinned address
  // with only regular couriers): run the void recipe so rates and a phantom
  // selection can never sit between the selector gate (:430) and the amber
  // panel gate (:443). Partial drops (selected row filtered out, list
  // non-empty) are handled by ShippingSelector's existing selection-sync
  // effect (:70-83).
  useEffect(() => {
    if (isLoadingShipping) return;
    if (shippingRates.length > 0 && visibleRates.length === 0 && windowState) {
      resetShipping();
      setShippingError(WINDOW_UNREACHABLE_COPY);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleRates.length, shippingRates.length, !!windowState, isLoadingShipping]);

  // Postal path: quote when a valid 5-digit code settles; reset when invalid.
  // quoteItems in deps re-quotes live when cart contents change (#139).
  useEffect(() => {
    if (!quoteGateOpen) return;
    const latValid = typeof watchedLat === "number" && Number.isFinite(watchedLat);
    const lngValid = typeof watchedLng === "number" && Number.isFinite(watchedLng);
    if (latValid && lngValid) return;

    const postalValid = z.string().length(5).safeParse(debouncedPostalCode);
    if (postalValid.success) {
      handleCalculateShippingByPostal(postalValid.data);
    } else {
      resetShipping();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedPostalCode, watchedLat, watchedLng, quoteGateOpen, quoteItems]);

  // Geo path: a map pin (lat+lng) always wins over the postal quote.
  useEffect(() => {
    if (!quoteGateOpen) return;
    const latValid = typeof watchedLat === "number" && Number.isFinite(watchedLat);
    const lngValid = typeof watchedLng === "number" && Number.isFinite(watchedLng);
    if (latValid && lngValid) {
      handleCalculateShippingByGeo(watchedLat as number, watchedLng as number);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watchedLat, watchedLng, quoteGateOpen, quoteItems]);

  /**
   * Re-quote the live form destination (pin first, then a valid 5-digit
   * postal). Returns false when no destination is resolvable — callers use
   * that to tell the buyer why nothing can be quoted.
   */
  const requoteDestination = useCallback(() => {
    const { postalCode, lat, lng } = getValues();
    if (typeof lat === "number" && typeof lng === "number") {
      void handleCalculateShippingByGeo(lat, lng);
      return true;
    }
    if (typeof postalCode === "string" && /^\d{5}$/.test(postalCode)) {
      void handleCalculateShippingByPostal(postalCode);
      return true;
    }
    return false;
  }, [getValues, handleCalculateShippingByGeo, handleCalculateShippingByPostal]);

  /**
   * Quote for a saved address: geo preferred, then saved postal, then a
   * 5-digit code embedded in the address line (same fallback the form uses).
   * Returns false when the address yields no destination at all.
   */
  const quoteForAddress = useCallback(
    (addr: Address) => {
      const dest = destinationFromAddress(addr);
      if (!dest) return false;
      if ("lat" in dest) {
        void handleCalculateShippingByGeo(dest.lat, dest.lng);
      } else {
        void handleCalculateShippingByPostal(dest.postalCode);
      }
      return true;
    },
    [handleCalculateShippingByGeo, handleCalculateShippingByPostal]
  );

  /**
   * After a server 409 SHIPPING_RATE_STALE / unavailable — and when returning
   * to "delivery" after a pickup toggle (the watch effects don't re-fire on
   * toggles because their inputs never changed) — clear the stale
   * selection and re-quote the current destination so the buyer confirms
   * fresh prices instead of retrying the old one.
   */
  const refreshAfterDrift = useCallback(() => {
    setSelectedShipping(null);
    // #248: when the window endpoint was down (windowState null), give the
    // req-1 fetch one bounded retry before the drift re-quote, so a transient
    // blip doesn't leave the re-quoted list unfiltered for restricted carts.
    if (!windowState) onWindowRetry?.();
    return requoteDestination();
  }, [setSelectedShipping, requoteDestination, windowState, onWindowRetry]);

  return {
    // #248: WINDOW-FILTERED rates, not the calculator's raw list — the page's
    // selector gate, amber panel gate and totals all read through here.
    shippingRates: visibleRates,
    location,
    isLoadingShipping,
    shippingError,
    setShippingError,
    selectedShipping,
    setSelectedShipping,
    resetShipping,
    watchedLat,
    watchedLng,
    quoteItems,
    handleCalculateShippingByPostal,
    handleCalculateShippingByGeo,
    quoteForAddress,
    refreshAfterDrift,
    requoteDestination,
  };
}
