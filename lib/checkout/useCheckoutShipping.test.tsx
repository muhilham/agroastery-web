import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useForm } from "react-hook-form";
import { useCheckoutShipping, destinationFromAddress } from "./useCheckoutShipping";

describe("destinationFromAddress (#148 S2)", () => {
  it("prefers geo over postal", () => {
    expect(
      destinationFromAddress({ latitude: -6.2, longitude: 106.8, postal_code: "40115", address_line: "x" })
    ).toEqual({ lat: -6.2, lng: 106.8 });
  });
  it("falls back to the code embedded in address_line when postal_code is null", () => {
    expect(
      destinationFromAddress({ latitude: null, longitude: null, postal_code: null, address_line: "Jl. Kemang, Jakarta Selatan 12790, Indonesia" })
    ).toEqual({ postalCode: "12790" });
  });
  it("returns null when nothing quotable exists", () => {
    expect(
      destinationFromAddress({ latitude: null, longitude: null, postal_code: null, address_line: "Jl. Tanpa Kode" })
    ).toBeNull();
  });
});

import { CHECKOUT_COURIERS_POSTAL, CHECKOUT_COURIERS_GEO } from "./shippingQuote";
import type { TForm } from "@/app/(root)/checkout/checkoutSchemas";
import type { CartItem } from "@/lib/stores/cart";

const mockFetch = vi.fn();
global.fetch = mockFetch;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// debounce is 800ms; outlast it with margin, inside act() so the settle's
// setState (loading flags, rates) is flushed before assertions
const settleDebounce = () => act(async () => { await sleep(950); });

const cartItem = (over: Partial<CartItem> = {}): CartItem => ({
  variantId: "v1",
  productSlug: "s",
  productName: "Kopi Gayo",
  variantDescription: "250g",
  unitPrice: 100000,
  originalPrice: 100000,
  quantity: 1,
  shipWeightGrams: 250,
  image: "/x.png",
  ...over,
});

const rateJson = (price = 12000) => ({
  ok: true,
  json: async () => ({
    success: true,
    pricing: [
      {
        courier_name: "JNE",
        courier_code: "jne",
        courier_service_name: "REG",
        courier_service_code: "reg",
        price,
        duration: "2 - 3 days",
        currency: "IDR",
      },
    ],
  }),
});

function harness(opts: {
  defaultValues?: Partial<TForm>;
  cartItems?: CartItem[];
  quoteGateOpen?: boolean;
}) {
  // stable reference: a fresh array per render would churn quoteItems and
  // re-trigger the quote effect forever
  const cart = opts.cartItems ?? [cartItem()];
  const { result } = renderHook(() => {
    const form = useForm<TForm>({
      defaultValues: {
        fullName: "",
        phone: "",
        fulfillmentMethod: "delivery",
        ...opts.defaultValues,
      } as TForm,
    });
    const api = useCheckoutShipping({
      control: form.control,
      cartItems: cart,
      quoteGateOpen: opts.quoteGateOpen ?? true,
      getValues: () => {
        const [postalCode, lat, lng] = form.getValues(["postalCode", "lat", "lng"]);
        return { postalCode, lat, lng };
      },
    });
    return { form, ...api };
  });
  return result;
}

beforeEach(() => {
  mockFetch.mockReset();
});

describe("useCheckoutShipping — postal quoting", () => {
  it("waits out the debounce, then quotes with CHECKOUT_COURIERS_POSTAL and per-line items", async () => {
    mockFetch.mockResolvedValue(rateJson());
    const result = harness({
      defaultValues: { postalCode: "40115" },
      cartItems: [cartItem(), cartItem({ variantId: "v2", quantity: 2, shipWeightGrams: 500 })],
    });

    // useDebounce lazy-initializes, so the mount value quotes after one
    // debounce window; further re-renders must NOT stack calls (coalescing)
    await settleDebounce();
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    await sleep(300);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    const body = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(body.origin_postal_code).toBe(Number(process.env.NEXT_PUBLIC_ORIGIN_POSTAL_CODE || "12440"));
    expect(body.destination_postal_code).toBe(40115);
    expect(body.couriers).toBe(CHECKOUT_COURIERS_POSTAL);
    // issue #138 shape: 2 lines, qty collapsed to 1, totalized weight
    expect(body.items).toHaveLength(2);
    expect(body.items.map((i: { quantity: number }) => i.quantity)).toEqual([1, 1]);
    expect(body.items.map((i: { weight: number }) => i.weight)).toEqual([250, 1000]);

    await waitFor(() => expect(result.current.shippingRates).toHaveLength(1));
    expect(result.current.shippingRates[0].price).toBe(12000);
  });

  it("ignores sub-5-digit postal codes and keeps rates empty", async () => {
    mockFetch.mockResolvedValue(rateJson());
    const result = harness({ defaultValues: { postalCode: "4011" } });

    await settleDebounce();
    expect(mockFetch).not.toHaveBeenCalled();
    expect(result.current.shippingRates).toEqual([]);
  });

  it("does not quote while the address gate is closed", async () => {
    harness({ defaultValues: { postalCode: "40115" }, quoteGateOpen: false });
    await settleDebounce();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("empty cart never quotes", async () => {
    harness({ defaultValues: { postalCode: "40115" }, cartItems: [] });
    await settleDebounce();
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe("useCheckoutShipping — geo quoting", () => {
  it("prefers geo when a map pin is present, using CHECKOUT_COURIERS_GEO", async () => {
    mockFetch.mockResolvedValue(rateJson());
    harness({ defaultValues: { postalCode: "40115", lat: -6.9, lng: 107.6 } });

    await settleDebounce();
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));

    const body = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(body.destination_latitude).toBe(-6.9);
    expect(body.destination_longitude).toBe(107.6);
    expect(body.destination_postal_code).toBeUndefined();
    expect(body.couriers).toBe(CHECKOUT_COURIERS_GEO);
  });
});

describe("useCheckoutShipping — cart-change re-quote", () => {
  it("re-quotes when cart contents change while destination stays", async () => {
    mockFetch.mockResolvedValue(rateJson());
    const { rerender } = renderHook(
      ({ cart }: { cart: CartItem[] }) => {
        const form = useForm<TForm>({
          defaultValues: { fullName: "", phone: "", fulfillmentMethod: "delivery", postalCode: "40115" } as TForm,
        });
        return useCheckoutShipping({
          control: form.control,
          cartItems: cart,
          quoteGateOpen: true,
          getValues: () => {
            const [postalCode, lat, lng] = form.getValues(["postalCode", "lat", "lng"]);
            return { postalCode, lat, lng };
          },
        });
      },
      { initialProps: { cart: [cartItem()] } }
    );

    await settleDebounce();
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));

    // buyer adds a second line: quoteItems identity changes → re-quote
    rerender({ cart: [cartItem(), cartItem({ variantId: "v2", quantity: 2 })] });
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2), { timeout: 3000 });
    const body = JSON.parse(mockFetch.mock.calls[1][1].body);
    expect(body.items).toHaveLength(2);
  });
});

describe("useCheckoutShipping — drift refresh (409 path)", () => {
  it("clears the stale selection and re-quotes geo when pinned", async () => {
    mockFetch.mockResolvedValue(rateJson());
    const geo = harness({ defaultValues: { postalCode: "40115", lat: -6.9, lng: 107.6 } });

    await settleDebounce();
    await waitFor(() => expect(geo.current.shippingRates).toHaveLength(1));
    await act(async () => {
      geo.current.setSelectedShipping(geo.current.shippingRates[0]);
    });

    const before = mockFetch.mock.calls.length;
    act(() => {
      geo.current.refreshAfterDrift();
    });
    expect(geo.current.selectedShipping).toBeNull();
    await waitFor(() => expect(mockFetch.mock.calls.length).toBe(before + 1));
    const last = JSON.parse(mockFetch.mock.calls[mockFetch.mock.calls.length - 1][1].body);
    expect(last.destination_latitude).toBe(-6.9);
  });

  it("postal fallback branch re-quotes the submitted code", async () => {
    mockFetch.mockResolvedValue(rateJson());
    const postal = harness({ defaultValues: { postalCode: "40115" } });
    await settleDebounce();
    await waitFor(() => expect(postal.current.shippingRates).toHaveLength(1));

    const before = mockFetch.mock.calls.length;
    act(() => {
      postal.current.refreshAfterDrift();
    });
    await waitFor(() => expect(mockFetch.mock.calls.length).toBe(before + 1));
    const last = JSON.parse(mockFetch.mock.calls[mockFetch.mock.calls.length - 1][1].body);
    expect(last.destination_postal_code).toBe(40115);
  });
});

describe("useCheckoutShipping — quoteForAddress", () => {
  const addr = (over: Record<string, unknown>) => ({
    id: "a1",
    recipient_name: "Budi",
    phone: "+6281234567890",
    address_line: "Jl. X No 1",
    postal_code: "40115",
    latitude: null,
    longitude: null,
    is_default: true,
    created_at: "",
    ...over,
  });

  it("geo-first, postal-next for saved addresses", async () => {
    mockFetch.mockResolvedValue(rateJson());
    const result = harness({ quoteGateOpen: false });

    await act(async () => {
      result.current.quoteForAddress(addr({ latitude: -6.91, longitude: 107.6 }) as never);
    });
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    let body = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(body.destination_latitude).toBe(-6.91);

    mockFetch.mockClear();
    await act(async () => {
      result.current.quoteForAddress(addr({ postal_code: "40116" }) as never);
    });
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    body = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(body.destination_postal_code).toBe(40116);
  });

  it("does nothing for an address with neither geo nor postal", async () => {
    mockFetch.mockResolvedValue(rateJson());
    const result = harness({ quoteGateOpen: false });
    await act(async () => {
      result.current.quoteForAddress(addr({ postal_code: null }) as never);
    });
    await settleDebounce();
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

// ---- #248: delivery-window filter inside the quote choke point ----

import type { DeliveryWindow } from "@/lib/shipping/deliveryWindow";
import { DELIVERY_WINDOW_GEO_COPY } from "@/lib/shipping/deliveryWindow";

const multiRateJson = () => ({
  ok: true,
  json: async () => ({
    success: true,
    pricing: [
      {
        courier_name: "JNE", courier_code: "jne",
        courier_service_name: "REG", courier_service_code: "reg",
        service_type: "regular", price: 12000, duration: "2 - 3 days", currency: "IDR",
      },
      {
        courier_name: "Grab", courier_code: "grab",
        courier_service_name: "Instan", courier_service_code: "instant",
        service_type: "instant", price: 25000, duration: "1 - 2 hours", currency: "IDR",
      },
      {
        courier_name: "Grab", courier_code: "grab",
        courier_service_name: "Same Day", courier_service_code: "same_day",
        service_type: "same_day", price: 18000, duration: "1 days", currency: "IDR",
      },
    ],
  }),
});

function windowHarness(opts: {
  defaultValues?: Partial<TForm>;
  // issue #251: filter law keys on instantAllowed; deferred/promiseText are
  // badge-copy ride-alongs (optional downstream).
  windowState: {
    window: DeliveryWindow;
    pastCutoff: boolean;
    instantAllowed: boolean;
    deferred?: boolean;
    promiseText?: string;
  } | null;
  onRequireMap?: () => void;
  onWindowRetry?: () => void;
}) {
  const cart = [cartItem()];
  const { result } = renderHook(() => {
    const form = useForm<TForm>({
      defaultValues: {
        fullName: "", phone: "", fulfillmentMethod: "delivery",
        ...opts.defaultValues,
      } as TForm,
    });
    const api = useCheckoutShipping({
      control: form.control,
      cartItems: cart,
      quoteGateOpen: true,
      getValues: () => {
        const [postalCode, lat, lng] = form.getValues(["postalCode", "lat", "lng"]);
        return { postalCode, lat, lng };
      },
      windowState: opts.windowState,
      onRequireMap: opts.onRequireMap,
      onWindowRetry: opts.onWindowRetry,
    });
    return { form, ...api };
  });
  return result;
}

describe("useCheckoutShipping — #248 window filtering", () => {
  it("restricted windowState filters the RETURNED list (hook returns [] when all rows drop)", async () => {
    mockFetch.mockResolvedValue(multiRateJson());
    // instant window: jne regular + same_day drop -> only grab instant survives
    const result = windowHarness({
      defaultValues: { lat: -6.2, lng: 106.8, postalCode: "" },
      windowState: { window: "instant", pastCutoff: false, instantAllowed: true },
    });
    // geo watch effect quotes on mount
    await settleDebounce();
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    await waitFor(() => expect(result.current.shippingRates.length).toBe(1));
    expect(result.current.shippingRates[0].carrier).toMatch(/Grab/i);
    expect(result.current.shippingRates[0].serviceType).toBe("instant");
  });

  it("post-filter EMPTY (raw non-empty, all rows dropped) -> void recipe + error copy + hook returns []", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        pricing: [
          {
            courier_name: "JNE", courier_code: "jne",
            courier_service_name: "REG", courier_service_code: "reg",
            service_type: "regular", price: 12000, duration: "2 - 3 days", currency: "IDR",
          },
        ],
      }),
    });
    const r2 = windowHarness({
      defaultValues: { lat: -6.2, lng: 106.8, postalCode: "" },
      windowState: { window: "instant", pastCutoff: false, instantAllowed: true },
    });
    await settleDebounce();
    await waitFor(() => expect(r2.current.shippingError).toBe(
      "produk ini hanya bisa dikirim Instan; alamat di luar jangkauan"
    ));
    expect(r2.current.shippingRates).toEqual([]);
    expect(r2.current.selectedShipping).toBeNull();
  });

  // issue #251 class law: the filter keys on instantAllowed ONLY — pastCutoff
  // no longer drops same_day rows (they stay quotable, badged deferred, and
  // the server accepts them with delivery_deferred=true). Partial drop is now
  // proven by toggling instantAllowed via rerender: instant rows drop, the
  // same_day row survives.
  it("partial drop via instantAllowed:false: instant rows filtered out, same_day row SURVIVES (rerender re-filters)", async () => {
    mockFetch.mockResolvedValue(multiRateJson());
    const cart = [cartItem()]; // stable ref — a fresh array per render spins the watch effect
    type Ws = { window: DeliveryWindow; pastCutoff: boolean; instantAllowed: boolean };
    const { result, rerender } = renderHook(
      ({ ws }: { ws: Ws }) => {
        const form = useForm<TForm>({
          defaultValues: {
            fullName: "", phone: "", fulfillmentMethod: "delivery",
            lat: -6.2, lng: 106.8, postalCode: "",
          } as TForm,
        });
        const api = useCheckoutShipping({
          control: form.control,
          cartItems: cart,
          quoteGateOpen: true,
          getValues: () => {
            const [postalCode, lat, lng] = form.getValues(["postalCode", "lat", "lng"]);
            return { postalCode, lat, lng };
          },
          windowState: ws,
        });
        return api;
      },
      { initialProps: { ws: { window: "same_day", pastCutoff: true, instantAllowed: true } } }
    );
    await settleDebounce();
    await waitFor(() => expect(result.current.shippingRates.length).toBe(2)); // jne regular drops; grab same_day + grab instant stay (even past cutoff)
    expect(result.current.shippingRates.map((r) => r.serviceType).sort()).toEqual(["instant", "same_day"]);

    // staffed hours end: instantAllowed flips false -> instant class drops,
    // same_day row NEVER drops (the deferred vehicle stays quotable)
    rerender({ ws: { window: "same_day", pastCutoff: true, instantAllowed: false } });
    await waitFor(() => expect(result.current.shippingRates.length).toBe(1));
    expect(result.current.shippingRates[0].serviceType).toBe("same_day");
    // the instant code is GONE from the returned seam
    expect(result.current.shippingRates.some((r) => r.raw?.courier_service_code === "instant")).toBe(false);

    // and back: re-allowing instant re-filters the other way (no stale list)
    rerender({ ws: { window: "same_day", pastCutoff: true, instantAllowed: true } });
    await waitFor(() => expect(result.current.shippingRates.length).toBe(2));
  });
  it("pastCutoff alone (instantAllowed still true) drops NOTHING from a same_day-window cart", async () => {
    // #248's "cutoff crossing drops same_day" is DELETED by #251 — pin the new
    // law so a regression to pastCutoff-keyed filtering cannot sneak back in.
    mockFetch.mockResolvedValue(multiRateJson());
    const result = windowHarness({
      defaultValues: { lat: -6.2, lng: 106.8, postalCode: "" },
      windowState: { window: "same_day", pastCutoff: true, instantAllowed: true },
    });
    await settleDebounce();
    await waitFor(() => expect(result.current.shippingRates.length).toBe(2));
    expect(result.current.shippingRates.map((r) => r.serviceType).sort()).toEqual(["instant", "same_day"]);
  });
  it("postal-only destination with restricted window -> skip quote, geo copy, onRequireMap fired, no stale rates", async () => {
    const onRequireMap = vi.fn();
    mockFetch.mockResolvedValue(multiRateJson());
    const result = windowHarness({
      defaultValues: { postalCode: "40115" },
      windowState: { window: "same_day", pastCutoff: false, instantAllowed: true },
      onRequireMap,
    });
    await settleDebounce();
    // NO postal quote fired at all (skip before calculate)
    expect(mockFetch).not.toHaveBeenCalled();
    expect(result.current.shippingError).toBe(DELIVERY_WINDOW_GEO_COPY);
    expect(result.current.shippingRates).toEqual([]);
    expect(onRequireMap).toHaveBeenCalledTimes(1);
  });

  it("geo quote under windowState != null STILL posts couriers === CHECKOUT_COURIERS_GEO (narrowing is row filtering)", async () => {
    mockFetch.mockResolvedValue(multiRateJson());
    const result = windowHarness({
      defaultValues: { lat: -6.2, lng: 106.8, postalCode: "" },
      windowState: { window: "same_day", pastCutoff: false, instantAllowed: true },
    });
    await settleDebounce();
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    const body = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(body.couriers).toBe(CHECKOUT_COURIERS_GEO);
    // filtered: regular row dropped, same_day + instant kept
    await waitFor(() => expect(result.current.shippingRates.length).toBe(2));
  });

  it("windowState null -> filter NO-OP (unfiltered list renders)", async () => {
    mockFetch.mockResolvedValue(multiRateJson());
    const result = windowHarness({
      defaultValues: { lat: -6.2, lng: 106.8, postalCode: "" },
      windowState: null,
    });
    await settleDebounce();
    await waitFor(() => expect(result.current.shippingRates.length).toBe(3));
  });

  it("refreshAfterDrift with null windowState calls onWindowRetry exactly once, then requotes", async () => {
    mockFetch.mockResolvedValue(multiRateJson());
    const onWindowRetry = vi.fn();
    const result = windowHarness({
      defaultValues: { lat: -6.2, lng: 106.8, postalCode: "" },
      windowState: null,
      onWindowRetry,
    });
    await settleDebounce();
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    mockFetch.mockClear();
    await act(async () => {
      result.current.refreshAfterDrift();
    });
    expect(onWindowRetry).toHaveBeenCalledTimes(1);
    expect(result.current.selectedShipping).toBeNull();
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1)); // re-quote went out

    // with a non-null windowState the retry must NOT fire
    mockFetch.mockClear();
    const r2 = windowHarness({
      defaultValues: { lat: -6.2, lng: 106.8, postalCode: "" },
      windowState: { window: "same_day", pastCutoff: false, instantAllowed: true },
      onWindowRetry,
    });
    await settleDebounce();
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    onWindowRetry.mockClear();
    await act(async () => {
      r2.current.refreshAfterDrift();
    });
    expect(onWindowRetry).not.toHaveBeenCalled();
  });
});
