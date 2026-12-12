"use client";

/**
 * Cart delivery-window state (issue #248, req 1's client side).
 *
 * Fetches POST /api/checkout/delivery-window once per distinct variantId-set
 * and exposes:
 * - `windowState` — identity-stable `{ window, pastCutoff }` (memoized on the
 *   primitives so consumer referential-equality guards, e.g.
 *   ShippingSelector's prevRates reset, don't churn per render/timer arm);
 *   null while unknown/down (filter is a no-op then, /api/checkout stays the
 *   hard gate);
 * - `info` — the full endpoint response for banner/disclosure copy (times come
 *   from HERE, never from a client-side reconstruction of the cutoff — no
 *   `NEXT_PUBLIC_` mirror exists and scheduledDelivery.ts reads server env);
 * - `retryOnce()` — bounded retry used by the 400 mapping when `windowState`
 *   was null (single in-flight guard; stops after the second consecutive
 *   failure so a down endpoint can't loop the buyer).
 *
 * Cutoff-crossing detection is an effect on the state itself: while
 * `pastCutoff === false`, a timer armed at the ABSOLUTE `cutoffAt` instant +
 * 1 s refetches, so a session that stays open across 16:00 drops same-day
 * rows exactly when the server starts rejecting them.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CartItem } from "@/lib/stores/cart";
import type { DeliveryWindow } from "@/lib/shipping/deliveryWindow";

export interface DeliveryWindowInfo {
  window: DeliveryWindow;
  pastCutoff: boolean;
  cutoffAt: string; // absolute ISO instant of the next cutoff (WIB)
  cutoffHour: number;
  cutoffMinute: number;
  morningPickupHour: number;
  morningPickupMinute: number;
  morningPickupDate: string; // YYYY-MM-DD
  pickupIsTomorrow: boolean;
  // Issue #251: staffed-hours + deferral state (all server-computed).
  instantAllowed: boolean;
  /** Row-level deferred: same_day-window cart outside dispatch hours. */
  deferred: boolean;
  /** Server-computed promise text for deferred rows. */
  promiseText: string;
  /** Pre-cap subsidy max across the cart's products (IDR). */
  orderSubsidy: number;
}

const MAX_CART_VARIANTS = 100;
const VALID_WINDOWS = new Set(["standard", "same_day", "instant"]);

export function useDeliveryWindow(cartItems: CartItem[]) {
  const variantKey = useMemo(
    () =>
      [...new Set(cartItems.map((i) => i.variantId).filter(Boolean))]
        .sort()
        .join(","),
    [cartItems]
  );

  const [info, setInfo] = useState<DeliveryWindowInfo | null>(null);
  const [nonce, setNonce] = useState(0);
  const inFlight = useRef(false);
  const consecutiveFailures = useRef(0);

  useEffect(() => {
    if (!variantKey) {
      setInfo(null);
      return;
    }
    let cancelled = false;
    inFlight.current = true;
    void (async () => {
      try {
        const res = await fetch("/api/checkout/delivery-window", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ variantIds: variantKey.split(",") }),
        });
        if (!res.ok) throw new Error(`status ${res.status}`);
        const json = (await res.json()) as DeliveryWindowInfo;
        // Shape-validate: a malformed/garbage response must NOT become an
        // undefined-window state (would render nonsense banners and flip the
        // no-op filter) — treat it as endpoint-down (null).
        if (
          !json ||
          typeof json !== "object" ||
          !VALID_WINDOWS.has(json.window) ||
          typeof json.cutoffAt !== "string" ||
          typeof json.pastCutoff !== "boolean" ||
          // Issue #251: the four new fields are part of the contract — a
          // response missing any of them is a stale/mismatched server, not a
          // state to render (undefined deferred would suppress badges, an
          // undefined orderSubsidy would silently zero the totals line).
          typeof json.instantAllowed !== "boolean" ||
          typeof json.deferred !== "boolean" ||
          typeof json.promiseText !== "string" ||
          typeof json.orderSubsidy !== "number"
        ) {
          throw new Error("malformed delivery-window payload");
        }
        if (cancelled) return;
        consecutiveFailures.current = 0;
        setInfo(json);
      } catch {
        if (!cancelled) {
          consecutiveFailures.current += 1;
          setInfo(null); // fetch failure → treat cart as standard (UX degrade; req 4 gates)
        }
      } finally {
        inFlight.current = false;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [variantKey, nonce]);

  // Cutoff-crossing timer (effect on windowState, not per-fetch): armed only
  // while pastCutoff is false; cleared/re-armed on every info change, so cart
  // edits re-arm with the fresh cutoffAt. Past-cutoff loads never arm.
  useEffect(() => {
    if (!info || info.pastCutoff) return;
    const ms = Math.max(0, Date.parse(info.cutoffAt) - Date.now()) + 1000;
    const timer = setTimeout(() => setNonce((n) => n + 1), ms);
    return () => clearTimeout(timer);
  }, [info]);

  const retryOnce = useCallback(() => {
    if (inFlight.current || consecutiveFailures.current >= 2) return;
    setNonce((n) => n + 1);
  }, []);

  // Identity-stable state for the quote filter + badge copy (memoized on the
  // primitives — issue #251: gains instantAllowed (the filter law) plus
  // deferred/promiseText (ShippingSelector badge copy) fed by the response).
  const windowState = useMemo(
    () =>
      info
        ? {
            window: info.window,
            pastCutoff: info.pastCutoff,
            instantAllowed: info.instantAllowed,
            deferred: info.deferred,
            promiseText: info.promiseText,
          }
        : null,
    [info?.window, info?.pastCutoff, info?.instantAllowed, info?.deferred, info?.promiseText]
  );

  return {
    windowState,
    info,
    retryOnce,
  };
}
