import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { checkoutOriginGeo, CHECKOUT_COURIERS_GEO } from "@/lib/checkout/shippingQuote";

const mockFrom = vi.fn();
const mockRpc = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: () => ({ from: mockFrom, rpc: mockRpc }),
  createSupabaseServerClient: () => ({
    auth: { getUser: () => Promise.resolve({ data: { user: null }, error: null }) },
  }),
}));

const mockCreateQrisPaymentSession = vi.fn();
vi.mock("@/lib/pivot/client", () => ({
  createQrisPaymentSession: (...a: unknown[]) => mockCreateQrisPaymentSession(...a),
}));

vi.mock("@/lib/telegram/notify", () => ({
  sendOrderNotification: vi.fn(),
}));

const mockSendPaymentLinkEmail = vi.fn();
vi.mock("@/lib/resend/sendPaymentLinkEmail", () => ({
  sendPaymentLinkEmail: (...args: unknown[]) => mockSendPaymentLinkEmail(...args),
}));

vi.mock("@/lib/supabase/queries/discounts", () => ({
  getActiveGlobalDiscounts: vi.fn().mockResolvedValue([]),
  getActiveProductDiscounts: vi.fn().mockResolvedValue([]),
}));

vi.mock("@/lib/utils/discount", () => ({
  calculateDiscountedPrice: vi.fn().mockImplementation((price: number) => ({ discountedPrice: price, appliedDiscounts: [] })),
}));

vi.mock("@/lib/checkout/validateShippingCost", () => ({
  isShippingCostInvalid: vi.fn().mockReturnValue(false),
}));

const mockFetchBiteshipRates = vi.fn();
vi.mock("@/lib/biteship/rates", async () => {
  const actual = await vi.importActual<typeof import("@/lib/biteship/rates")>("@/lib/biteship/rates");
  return {
    ...actual,
    fetchBiteshipRates: (...a: unknown[]) => mockFetchBiteshipRates(...a),
  };
});

const mockIsPastCutoff = vi.fn(() => false);
vi.mock("@/lib/biteship/scheduledDelivery", async () => {
  const actual = await vi.importActual<typeof import("@/lib/biteship/scheduledDelivery")>(
    "@/lib/biteship/scheduledDelivery"
  );
  return { ...actual, isTimePastCutoff: (..._a: unknown[]) => mockIsPastCutoff() };
});

const mockValidateStockAvailability = vi.fn();
const mockDecrementStock = vi.fn();

vi.mock("@/lib/checkout/stockValidation", () => ({
  validateStockAvailability: (...a: unknown[]) => mockValidateStockAvailability(...a),
  decrementStock: (...a: unknown[]) => mockDecrementStock(...a),
}));

import { POST } from "./route";

const baseBody = {
  items: [{ variantId: "11111111-1111-1111-1111-111111111111", quantity: 1 }],
  customerName: "Budi",
  customerPhone: "081234567890",
  shippingAddress: {
    recipientName: "Budi",
    phone: "081234567890",
    addressLine: "Jl. Contoh No. 1",
    postalCode: "40115",
  },
  shippingCourier: "jne",
  shippingService: "reg",
  shippingCost: 15000,
};

function checkoutReq(body: Record<string, unknown>): NextRequest {
  return new NextRequest("http://localhost/api/checkout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/checkout", () => {
  let lastOrderInsert: Record<string, unknown> | null = null;
  let lastSessionUpdate: Record<string, unknown> | null = null;
  // Issue #251: the shop_settings singleton read result served by the
  // mockHappyDb branch (reset to the live 09:00–18:00 Mon–Sat row each test;
  // tests may swap in the read-error variant to pin the fail-safe defaults).
  let shopSettingsResult: { data: unknown; error: unknown } = {
    data: { open_hour: "09:00:00", close_hour: "18:00:00", working_days: [1, 2, 3, 4, 5, 6] },
    error: null,
  };

  /** Pin the fake clock (WIB wall-clock math in the route reads `Date`). */
  function atWib(utcDate: Date) {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(utcDate);
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    lastOrderInsert = null;
    lastSessionUpdate = null;
    vi.clearAllMocks();
    shopSettingsResult = {
      data: { open_hour: "09:00:00", close_hour: "18:00:00", working_days: [1, 2, 3, 4, 5, 6] },
      error: null,
    };
    mockValidateStockAvailability.mockReturnValue({ valid: true });
    mockDecrementStock.mockResolvedValue({ success: true });
    // Default: a fresh quote agreeing with baseBody.shippingCost (15000),
    // so legacy tests exercise the happy re-quote path unless overridden.
    mockFetchBiteshipRates.mockResolvedValue([rateEntry(15000)]);
    mockSendPaymentLinkEmail.mockResolvedValue(undefined);
  });

  // ---- Shipping re-quote (issue #138) ----
  const deliveryBody = {
    ...baseBody,
    shippingAddress: { ...baseBody.shippingAddress, postalCode: "40115" },
    shippingCourier: "jne",
    shippingService: "reg",
  };

  function rateEntry(price: number, courier = "jne", service = "reg") {
    return {
      courier_code: courier,
      courier_name: courier.toUpperCase(),
      courier_service_code: service,
      courier_service_name: service.toUpperCase(),
      price,
      currency: "IDR",
    };
  }

  function mockHappyDb() {
    mockFrom.mockImplementation((table: string) => {
      if (table === "product_variants") {
        return { select: () => ({ in: () => Promise.resolve({ data: [{ id: "11111111-1111-1111-1111-111111111111", product_id: "p1", sku: "SKU1", price: 100000, ship_weight_grams: 500, stock_quantity: 10, is_active: true }], error: null }) }) };
      }
      if (table === "products") {
        return { select: () => ({ in: () => Promise.resolve({ data: [{ id: "p1", name: "Kopi Arabika", is_active: true, is_global: true, is_global_discountable: true }], error: null }) }) };
      }
      if (table === "product_variant_option_values") {
        return { select: () => ({ in: () => Promise.resolve({ data: [], error: null }) }) };
      }
      if (table === "shop_settings") {
        // Issue #251: getShopSettings() reads the singleton via
        // .eq("id", true).maybeSingle() — serve the configurable result.
        return {
          select: () => ({
            eq: () => ({ maybeSingle: () => Promise.resolve(shopSettingsResult) }),
          }),
        };
      }
      if (table === "ecom_orders") {
        return {
          select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }) }),
          insert: (payload: Record<string, unknown>) => {
            lastOrderInsert = payload;
            return { select: () => ({ single: () => Promise.resolve({ data: { id: "order-1", order_number: "AGR-X", total: 115000, status: "pending_payment" }, error: null }) }) };
          },
          update: (payload: Record<string, unknown>) => {
            lastSessionUpdate = payload;
            return { eq: () => Promise.resolve({ error: null }) };
          },
        };
      }
      if (table === "ecom_order_items") return { insert: () => Promise.resolve({ error: null }) };
      if (table === "profiles") return { upsert: () => Promise.resolve({ error: null }) };
      return { select: () => Promise.resolve({ data: null, error: null }) };
    });
    mockCreateQrisPaymentSession.mockResolvedValue({
      paymentSessionId: "ps_1", qrUrl: "https://qr.test", qrString: "qr", qrExpiresAt: "2026-08-31T12:00:00Z", acquirer: "BRI",
    });
  }

  it("delivery checkout passes when server re-quote matches the submitted cost", async () => {
    mockHappyDb();
    mockFetchBiteshipRates.mockResolvedValue([{ ...rateEntry(15000), duration: "2 - 3 days" }]);

    const res = await POST(checkoutReq({ ...deliveryBody, shippingEtd: "99 days" }));
    expect(res.status).toBe(200);
    const args = mockFetchBiteshipRates.mock.calls[0][0];
    // per-line totalized, qty collapsed to 1, dims 20x15x10
    expect(args.items).toEqual([
      { name: "Kopi Arabika", description: "Kopi Arabika", value: 100000, weight: 500, quantity: 1, length: 20, width: 15, height: 10 },
    ]);
    expect(args.destinationPostalCode).toBe(40115);
    // server-verified etd persisted, not the client-submitted "99 days"
    expect(lastOrderInsert).not.toBeNull();
    expect(lastOrderInsert!.shipping_etd).toBe("2 - 3 days");
    expect(lastOrderInsert!.shipping_cost).toBe(15000);
    expect(lastSessionUpdate).toMatchObject({ pivot_qr_acquirer: "BRI" });
  });

  it("returns 409 SHIPPING_RATE_STALE when the quoted price drifted", async () => {
    mockHappyDb();
    mockFetchBiteshipRates.mockResolvedValue([rateEntry(18000)]);

    const res = await POST(checkoutReq(deliveryBody));
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.code).toBe("SHIPPING_RATE_STALE");
    expect(json.latestCost).toBe(18000);
    // no order inserted, no payment session
    expect(mockDecrementStock).not.toHaveBeenCalled();
    expect(mockCreateQrisPaymentSession).not.toHaveBeenCalled();
  });

  // ---- Issue #264: visibility is orderable-ness (server-side gate) ----

  function dbWithProductRow(row: Record<string, unknown> | null) {
    mockHappyDb();
    const base = mockFrom.getMockImplementation()!;
    mockFrom.mockImplementation((table: string) => {
      if (table === "products") {
        return {
          select: () => ({
            in: () => Promise.resolve({ data: row ? [row] : [], error: null }),
          }),
        };
      }
      return base(table);
    });
  }

  it("400 PRODUCT_UNAVAILABLE when a cart item's product is private (is_global=false) — the PALUM leak (#264)", async () => {
    dbWithProductRow({ id: "p1", name: "Biji Kopi Essential 46 - PALUM", is_active: true, is_global: false, is_global_discountable: false });

    const res = await POST(checkoutReq(deliveryBody));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.code).toBe("PRODUCT_UNAVAILABLE");
    // the guard is the actual gate: no stock decrement, no payment session
    expect(mockDecrementStock).not.toHaveBeenCalled();
    expect(mockCreateQrisPaymentSession).not.toHaveBeenCalled();
  });

  it("400 PRODUCT_UNAVAILABLE when the product row is inactive (#264)", async () => {
    dbWithProductRow({ id: "p1", name: "X", is_active: false, is_global: true, is_global_discountable: false });

    const res = await POST(checkoutReq(deliveryBody));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("PRODUCT_UNAVAILABLE");
  });

  it("400 PRODUCT_UNAVAILABLE when the variant's product row is missing from the products read (fail-closed, #264)", async () => {
    dbWithProductRow(null);

    const res = await POST(checkoutReq(deliveryBody));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("PRODUCT_UNAVAILABLE");
  });

  // #151: Biteship hides geo-dispatch couriers (instant/sameday) without
  // origin coords. The client selector sends them; the server re-quote must
  // send the SAME values or every geo-courier selection 400s forever.
  it("re-quote carries origin geo identical to the client selector (#151)", async () => {
    mockHappyDb();
    mockFetchBiteshipRates.mockResolvedValue([{ ...rateEntry(31000, "gojek", "instant"), duration: "2 hours" }]);

    const geoBody = {
      ...deliveryBody,
      shippingAddress: { ...deliveryBody.shippingAddress, latitude: -6.2018, longitude: 106.8088 },
      shippingCourier: "gojek",
      shippingService: "instant",
      shippingCost: 31000,
    };
    const res = await POST(checkoutReq(geoBody));
    expect(res.status).toBe(200);

    const args = mockFetchBiteshipRates.mock.calls[0][0];
    const origin = checkoutOriginGeo();
    expect(origin).not.toBeNull();
    expect(args.originLatitude).toBe(origin!.originLatitude);
    expect(args.originLongitude).toBe(origin!.originLongitude);
    expect(args.destinationLatitude).toBe(-6.2018);
    expect(args.couriers).toBe(CHECKOUT_COURIERS_GEO);
  });

  it("returns 400 SHIPPING_RATE_UNAVAILABLE when courier pair gone from quote", async () => {
    mockHappyDb();
    mockFetchBiteshipRates.mockResolvedValue([rateEntry(15000, "sicepat", "reg")]);

    const res = await POST(checkoutReq(deliveryBody));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.code).toBe("SHIPPING_RATE_UNAVAILABLE");
  });

  it("returns 503 when Biteship re-quote fails", async () => {
    mockHappyDb();
    mockFetchBiteshipRates.mockRejectedValue(new Error("biteship down"));

    const res = await POST(checkoutReq(deliveryBody));
    expect(res.status).toBe(503);
    const json = await res.json();
    expect(json.code).toBe("SHIPPING_SERVICE_UNAVAILABLE");
  });

  it("rejects delivery checkout that omits courier+service (no re-quote bypass)", async () => {
    mockHappyDb();
    const res = await POST(checkoutReq({
      ...baseBody,
      shippingCourier: undefined,
      shippingService: undefined,
      shippingCost: 0,
    }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.code).toBe("VALIDATION_ERROR");
    expect(mockFetchBiteshipRates).not.toHaveBeenCalled();
    expect(mockDecrementStock).not.toHaveBeenCalled();
  });

  it("returns 400 MISSING_DESTINATION when delivery has courier but no postal/geo", async () => {
    mockHappyDb();
    const res = await POST(checkoutReq({
      ...baseBody,
      shippingAddress: { recipientName: "Budi", phone: "081234567890", addressLine: "Jl. Contoh No. 1", postalCode: "" },
    }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.code).toBe("MISSING_DESTINATION");
    expect(mockFetchBiteshipRates).not.toHaveBeenCalled();
  });

  it("skips re-quote for pickup orders", async () => {
    mockHappyDb();
    const res = await POST(checkoutReq({
      ...baseBody,
      fulfillmentMethod: "pickup",
      shippingCourier: "pickup",
      shippingCost: 0,
    }));
    expect(res.status).toBe(200);
    expect(mockFetchBiteshipRates).not.toHaveBeenCalled();
  });

  it("creates guest checkout with pending_payment status", async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === "product_variants") {
        return {
          select: () => ({
            in: () => Promise.resolve({
              data: [{
                id: "11111111-1111-1111-1111-111111111111",
                product_id: "p1",
                sku: "SKU1",
                price: 100000,
                ship_weight_grams: 500,
                stock_quantity: 10,
                is_active: true,
              }],
              error: null,
            }),
          }),
        };
      }
      if (table === "products") {
        return {
          select: () => ({
            in: () => Promise.resolve({
              data: [{ id: "p1", name: "Kopi Arabika", is_active: true, is_global: true, is_global_discountable: true }],
              error: null,
            }),
          }),
        };
      }
      if (table === "product_variant_option_values") {
        return {
          select: () => ({
            in: () => Promise.resolve({
              data: [],
              error: null,
            }),
          }),
        };
      }
      if (table === "ecom_orders") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () => Promise.resolve({ data: null, error: null }),
            }),
          }),
          insert: () => ({
            select: () => ({
              single: () => Promise.resolve({
                data: {
                  id: "order-1",
                  order_number: "AGR-20260831-ABC123",
                  total: 115000,
                  status: "pending_payment",
                },
                error: null,
              }),
            }),
          }),
          update: () => ({
            eq: () => Promise.resolve({ error: null }),
          }),
        };
      }
      if (table === "ecom_order_items") {
        return {
          insert: () => Promise.resolve({ error: null }),
        };
      }
      if (table === "profiles") {
        return {
          upsert: () => Promise.resolve({ error: null }),
        };
      }
      return { select: () => Promise.resolve({ data: null, error: null }) };
    });

    mockCreateQrisPaymentSession.mockResolvedValue({
      paymentSessionId: "ps_1",
      qrUrl: "https://qr.test",
      qrString: "qr-string",
      qrExpiresAt: "2026-08-31T12:00:00Z",
    });

    const req = checkoutReq(baseBody);
    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.orderId).toBe("order-1");
    expect(json.orderNumber).toMatch(/^AGR-\d{8}-[A-Z0-9]{6}$/);
    expect(json.total).toBe(115000);
    expect(mockSendPaymentLinkEmail).toHaveBeenCalledWith("order-1");
  });

  it("returns success when payment-link email rejects", async () => {
    mockHappyDb();
    mockSendPaymentLinkEmail.mockRejectedValue(new Error("email down"));
    const response = await POST(checkoutReq(deliveryBody));
    expect(response.status).toBe(200);
  });

  it("returns 400 when stock validation rejects insufficient stock", async () => {
    mockValidateStockAvailability.mockReturnValue({
      valid: false,
      error: "Stok tidak cukup",
      code: "INSUFFICIENT_STOCK",
    });

    const req = checkoutReq(baseBody);
    const res = await POST(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("Stok tidak cukup");
    expect(json.code).toBe("INSUFFICIENT_STOCK");
  });

  it("retries order number on 23505 collision", async () => {
    let insertCount = 0;
    mockFrom.mockImplementation((table: string) => {
      if (table === "product_variants") {
        return {
          select: () => ({
            in: () => Promise.resolve({
              data: [{
                id: "11111111-1111-1111-1111-111111111111",
                product_id: "p1",
                sku: "SKU1",
                price: 100000,
                ship_weight_grams: 500,
                stock_quantity: 10,
                is_active: true,
              }],
              error: null,
            }),
          }),
        };
      }
      if (table === "products") {
        return {
          select: () => ({
            in: () => Promise.resolve({
              data: [{ id: "p1", name: "Kopi Arabika", is_active: true, is_global: true, is_global_discountable: true }],
              error: null,
            }),
          }),
        };
      }
      if (table === "product_variant_option_values") {
        return {
          select: () => ({
            in: () => Promise.resolve({
              data: [],
              error: null,
            }),
          }),
        };
      }
      if (table === "ecom_orders") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () => Promise.resolve({ data: null, error: null }),
            }),
          }),
          insert: () => {
            insertCount++;
            if (insertCount === 1) {
              return {
                select: () => ({
                  single: () => Promise.resolve({
                    data: null,
                    error: { code: "23505", message: 'duplicate key value violates unique constraint "ecom_orders_order_number_key"' },
                  }),
                }),
              };
            }
            return {
              select: () => ({
                single: () => Promise.resolve({
                  data: {
                    id: "order-1",
                    order_number: "AGR-20260831-XYZ789",
                    total: 115000,
                    status: "pending_payment",
                  },
                  error: null,
                }),
              }),
            };
          },
          update: () => ({
            eq: () => Promise.resolve({ error: null }),
          }),
        };
      }
      if (table === "ecom_order_items") {
        return {
          insert: () => Promise.resolve({ error: null }),
        };
      }
      if (table === "profiles") {
        return {
          upsert: () => Promise.resolve({ error: null }),
        };
      }
      return { select: () => Promise.resolve({ data: null, error: null }) };
    });

    mockCreateQrisPaymentSession.mockResolvedValue({
      paymentSessionId: "ps_1",
      qrUrl: "https://qr.test",
      qrString: "qr-string",
      qrExpiresAt: "2026-08-31T12:00:00Z",
    });

    const req = checkoutReq(baseBody);
    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.orderNumber).toMatch(/^AGR-\d{8}-[A-Z0-9]{6}$/);
    expect(json.total).toBe(115000);
  });

  // ---- #248 req 4: delivery-window gates ----

  function dbWithWindow(window: string | null, productExtras: Record<string, unknown> = {}) {
    mockHappyDb();
    // override the products row with delivery_window (+ #251 shipping_subsidy)
    const base = mockFrom.getMockImplementation()!;
    mockFrom.mockImplementation((table: string) => {
      if (table === "products") {
        return {
          select: () => ({
            in: () =>
              Promise.resolve({
                data: [
                  {
                    id: "p1",
                    name: "Kopi Gayo",
                    is_active: true,
                    is_global: true,
                    is_global_discountable: true,
                    delivery_window: window,
                    shipping_subsidy: null,
                    ...productExtras,
                  },
                ],
                error: null,
              }),
          }),
        };
      }
      return base(table as never);
    });
  }

  const geoAddr = {
    ...baseBody.shippingAddress,
    latitude: -6.2018,
    longitude: 106.8088,
  };

  it("#248: instant cart + regular (jne) pair -> 400 COURIER_NOT_ALLOWED", async () => {
    dbWithWindow("instant");
    mockFetchBiteshipRates.mockResolvedValue([
      { ...rateEntry(15000), service_type: "regular" },
    ]);
    const res = await POST(
      checkoutReq({ ...baseBody, shippingAddress: geoAddr, shippingCourier: "jne", shippingService: "reg" })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("COURIER_NOT_ALLOWED");
  });

  it("#248: restricted cart + postal-only destination -> 400 GEO_REQUIRED", async () => {
    dbWithWindow("same_day");
    const res = await POST(
      checkoutReq({ ...baseBody, shippingCourier: "jne", shippingService: "reg" })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("GEO_REQUIRED");
    // destination gate runs before any re-quote
    expect(mockFetchBiteshipRates).not.toHaveBeenCalled();
  });

  it("#251: same-day selection past cutoff -> 200 + deferred:true (CUTOFF_PASSED refusal deleted)", async () => {
    // Mon 2026-08-31 17:00 WIB: staffed hours (instant still allowed) but
    // past the 16:00 same-day cutoff — the temporal state must never 400.
    atWib(new Date(Date.UTC(2026, 7, 31, 10, 0, 0)));
    dbWithWindow("same_day");
    mockIsPastCutoff.mockReturnValue(true);
    mockFetchBiteshipRates.mockResolvedValue([
      { ...rateEntry(15000, "grab", "same_day"), service_type: "same_day" },
    ]);
    const res = await POST(
      checkoutReq({
        ...baseBody,
        shippingAddress: geoAddr,
        shippingCourier: "grab",
        shippingService: "same_day",
      })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.orderId).toBe("order-1");
    expect(json.deferred).toBe(true);
    // pickup Tue 09:00 from the live shop_settings row (open 09:00)
    expect(json.promiseText).toBe("Dikirim besok pagi, tiba ±9–12");
    expect(json.subsidyApplied).toBe(0);
    expect(lastOrderInsert).not.toBeNull();
    expect(lastOrderInsert!.delivery_deferred).toBe(true);
    // deferred promise text OVERWRITES the courier ETD in the insert...
    expect(lastOrderInsert!.shipping_etd).toBe(json.promiseText);
    // ...and no subsidy: net ongkir == gross
    expect(lastOrderInsert!.shipping_cost).toBe(15000);
    expect(lastOrderInsert!.shipping_subsidy_applied).toBe(0);
  });
  it("#251: non-grab same_day-TYPED rate past cutoff -> 200 + deferred (gate stays type-based, not label-based)", async () => {
    // Fail-safe variant: shop_settings read errors -> DEFAULT settings
    // (open 09:00, Mon–Sat) — checkout keeps functioning.
    atWib(new Date(Date.UTC(2026, 7, 31, 10, 0, 0)));
    dbWithWindow("same_day");
    shopSettingsResult = { data: null, error: { message: "shop_settings down" } };
    mockIsPastCutoff.mockReturnValue(true);
    mockFetchBiteshipRates.mockResolvedValue([
      { ...rateEntry(15000, "lalamove", "sameday"), service_type: "same_day" },
    ]);
    const res = await POST(
      checkoutReq({
        ...baseBody,
        shippingAddress: geoAddr,
        shippingCourier: "lalamove",
        shippingService: "sameday",
      })
    );
    expect(res.status).toBe(200);
    // req 4 same-day CLASS = classifyServiceClass(service_type), courier-
    // agnostic: the same_day class is NEVER dropped past cutoff — the order
    // is accepted with delivery_deferred=true instead of 400ing.
    const json = await res.json();
    expect(json.deferred).toBe(true);
    expect(lastOrderInsert!.delivery_deferred).toBe(true);
  });

  it("#248: absent service_type on the matched row -> fail-closed COURIER_NOT_ALLOWED", async () => {
    dbWithWindow("instant");
    mockFetchBiteshipRates.mockResolvedValue([
      { ...rateEntry(15000, "grab", "instant") }, // NO service_type -> fail-closed
    ]);
    const res = await POST(
      checkoutReq({
        ...baseBody,
        shippingAddress: geoAddr,
        shippingCourier: "grab",
        shippingService: "instant",
      })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("COURIER_NOT_ALLOWED");
  });

  it("#248: standard cart + same-day pair past cutoff -> 200 (#212 path unchanged)", async () => {
    dbWithWindow("standard");
    mockIsPastCutoff.mockReturnValue(true);
    mockFetchBiteshipRates.mockResolvedValue([
      { ...rateEntry(15000, "grab", "same_day"), service_type: "same_day" },
    ]);
    const res = await POST(
      checkoutReq({
        ...baseBody,
        shippingAddress: geoAddr,
        shippingCourier: "grab",
        shippingService: "same_day",
      })
    );
    expect(res.status).toBe(200);
  });

  it("#251: regular courier on a same_day cart still 400s COURIER_NOT_ALLOWED", async () => {
    // NEW LAW: the same_day class is never filtered, but `regular` was never
    // in the same_day window's allowed set — membership gate stays.
    dbWithWindow("same_day");
    mockIsPastCutoff.mockReturnValue(false);
    mockFetchBiteshipRates.mockResolvedValue([
      { ...rateEntry(15000, "jne", "reg"), service_type: "regular" },
    ]);
    const res = await POST(
      checkoutReq({
        ...baseBody,
        shippingAddress: geoAddr,
        shippingCourier: "jne",
        shippingService: "reg",
      })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("COURIER_NOT_ALLOWED");
  });

  it("#251: instant-only-window cart at 23:00 WIB (staff gone) -> 400 COURIER_NOT_ALLOWED", async () => {
    // Mon 2026-08-31 23:00 WIB = 16:00 UTC: a working day but outside the
    // staffed 09:00–18:00 window -> instantAllowed=false -> the instant-window
    // cart's allowed set is EMPTY (the disclosed 400 edge).
    atWib(new Date(Date.UTC(2026, 7, 31, 16, 0, 0)));
    dbWithWindow("instant");
    mockIsPastCutoff.mockReturnValue(true);
    mockFetchBiteshipRates.mockResolvedValue([
      { ...rateEntry(15000, "grab", "instant"), service_type: "instant" },
    ]);
    const res = await POST(
      checkoutReq({
        ...baseBody,
        shippingAddress: geoAddr,
        shippingCourier: "grab",
        shippingService: "instant",
      })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("COURIER_NOT_ALLOWED");
  });

  it("#251: subsidy is flat per order (MAX, not SUM): 3 units still apply 10000", async () => {
    dbWithWindow("standard", { shipping_subsidy: 10000 });
    mockFetchBiteshipRates.mockResolvedValue([rateEntry(25000, "jne", "reg")]);
    const res = await POST(
      checkoutReq({
        ...baseBody,
        items: [{ variantId: "11111111-1111-1111-1111-111111111111", quantity: 3 }],
        shippingCost: 25000,
      })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    // gross ongkir 25000, subsidy max 10000 (3 units do NOT triple it)
    expect(json.subsidyApplied).toBe(10000);
    expect(json.total).toBe(315000); // subtotal 3x100000 + net 15000
    expect(lastOrderInsert!.subtotal).toBe(300000);
    expect(lastOrderInsert!.shipping_cost).toBe(15000); // net, not gross
    expect(lastOrderInsert!.shipping_subsidy_applied).toBe(10000);
    expect(lastOrderInsert!.total).toBe(315000);
  });

  it("#251: subsidy is capped at gross ongkir: 5000 gross with 10000 subsidy -> applied 5000, net 0", async () => {
    dbWithWindow("standard", { shipping_subsidy: 10000 });
    mockFetchBiteshipRates.mockResolvedValue([rateEntry(5000, "jne", "reg")]);
    const res = await POST(checkoutReq({ ...baseBody, shippingCost: 5000 }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.subsidyApplied).toBe(5000);
    expect(json.total).toBe(100000); // subtotal 100000 + net ongkir 0
    expect(lastOrderInsert!.shipping_cost).toBe(0);
    expect(lastOrderInsert!.shipping_subsidy_applied).toBe(5000);
    expect(lastOrderInsert!.total).toBe(100000);
  });

  it("#248: products-select error + delivery cart -> 500 DB_ERROR", async () => {
    // self-contained router (no mockHappyDb): the error branch returns before
    // variant/cart queries; leftover mocks from a prior test are stale state
    mockFrom.mockImplementation((table: string) => {
      if (table === "products") {
        return {
          select: () => ({ in: () => Promise.resolve({ data: null, error: { message: "42703" } }) }),
        };
      }
      return { select: () => ({ in: () => Promise.resolve({ data: [], error: null }) }) };
    });
    const res = await POST(checkoutReq(deliveryBody));
    expect(res.status).toBe(500);
    expect((await res.json()).code).toBe("DB_ERROR");
  });

  it("#248: same products error + pickup cart -> 200 (guard scoped to Biteship)", async () => {
    mockHappyDb();
    const base = mockFrom.getMockImplementation()!;
    mockFrom.mockImplementation((table: string) => {
      if (table === "products") {
        return {
          select: () => ({ in: () => Promise.resolve({ data: null, error: { message: "42703" } }) }),
        };
      }
      return base(table as never);
    });
    const res = await POST(
      checkoutReq({ ...baseBody, fulfillmentMethod: "pickup", shippingCourier: "pickup", shippingCost: 0 })
    );
    expect(res.status).toBe(200);
  });

  it("returns 400 with Zod errors for invalid input", async () => {
    const req = checkoutReq({
      items: [{ variantId: "not-a-uuid", quantity: 0 }],
      customerName: "",
      customerPhone: "",
      shippingAddress: {},
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.code).toBe("VALIDATION_ERROR");
    expect(json.issues).toBeDefined();
  });
});
