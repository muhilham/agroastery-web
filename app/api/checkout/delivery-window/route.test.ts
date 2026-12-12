/**
 * #248 req 1: POST /api/checkout/delivery-window.
 * Most-restrictive wins, absolute cutoffAt, server morning-pickup day-math
 * incl. the Sat 17:00 case (pickupIsTomorrow=false / "Senin" rule) vs the Sun
 * case (pickupIsTomorrow=true / "Besok" rule).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const mockFrom = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: () => ({ from: mockFrom }),
}));

vi.mock("@/lib/api/proxyGuard", () => ({
  consumeRate: () => true,
  retryAfterSeconds: () => 30,
}));

import { POST } from "./route";

// UTC instants for fake clock: Sun 2026-08-30 17:00 WIB, Sat 2026-08-29 17:00,
// Sun 2026-08-30 10:00 WIB (before cutoff).
const sun17 = new Date(Date.UTC(2026, 7, 30, 10, 0, 0));
const sat17 = new Date(Date.UTC(2026, 7, 29, 10, 0, 0));
const sun10 = new Date(Date.UTC(2026, 7, 30, 3, 0, 0));

function at(date: Date) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(date);
}

function db(
  windowByProduct: Record<string, string>,
  variants: Record<string, string>,
  opts: {
    subsidiesByProduct?: Record<string, number | null>;
    /** Override the shop_settings singleton read (default: live 09:00–18:00 Mon–Sat row). */
    shopSettings?: { data: unknown; error: unknown };
  } = {}
) {
  // Issue #251: the route reads the shop_settings singleton via the admin
  // client (.eq("id", true).maybeSingle()) — a real-row variant by default,
  // with the read-error fail-safe variant opt-in per test.
  const shopSettings =
    opts.shopSettings ??
    {
      data: { open_hour: "09:00:00", close_hour: "18:00:00", working_days: [1, 2, 3, 4, 5, 6] },
      error: null,
    };
  mockFrom.mockImplementation((table: string) => {
    if (table === "shop_settings") {
      return {
        select: () => ({
          eq: () => ({ maybeSingle: () => Promise.resolve(shopSettings) }),
        }),
      };
    }
    if (table === "product_variants") {
      return {
        select: () => ({
          in: (_col: string, ids: string[]) =>
            Promise.resolve({
              data: ids.map((id) => ({ id, product_id: variants[id] })).filter((v) => v.product_id),
              error: null,
            }),
        }),
      };
    }
    if (table === "products") {
      return {
        select: () => ({
          in: (_col: string, ids: string[]) =>
            Promise.resolve({
              data: ids.map((id) => ({
                id,
                delivery_window: windowByProduct[id] ?? "standard",
                // Issue #251: products select now carries shipping_subsidy
                shipping_subsidy: opts.subsidiesByProduct?.[id] ?? null,
              })),
              error: null,
            }),
        }),
      };
    }
    // route.test.ts pattern: default benign (vitest cleanup hooks invoke the
    // impl with no args; a throwing default poisons every test)
    return { select: () => ({ in: () => Promise.resolve({ data: null, error: null }) }) };
  });
}

function req(variantIds: string[]) {
  return new NextRequest("http://localhost/api/checkout/delivery-window", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ variantIds }),
  });
}

const V1 = "11111111-1111-1111-1111-111111111111";
const V2 = "22222222-2222-2222-2222-222222222222";

afterEach(() => {
  vi.useRealTimers();
});

describe("POST /api/checkout/delivery-window", () => {
  beforeEach(() => mockFrom.mockReset());

  it("most restrictive wins across the cart", async () => {
    db({ p1: "same_day", p2: "instant" }, { [V1]: "p1", [V2]: "p2" });
    const res = await POST(req([V1, V2]));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.window).toBe("instant");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("rejects malformed bodies with 400 VALIDATION_ERROR", async () => {
    const res = await POST(req([]));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("VALIDATION_ERROR");
  });

  it("unknown variants -> 404 NOT_FOUND", async () => {
    db({ p1: "standard" }, {});
    const res = await POST(req([V1]));
    expect(res.status).toBe(404);
  });

  it("products query error -> 500 DB_ERROR (fail-loud, never standard)", async () => {
    mockFrom.mockImplementation((table: string) => ({
      select: () => ({
        in: () =>
            Promise.resolve(
            table === "products"
              ? { data: null, error: { message: "42703" } }
              : { data: [{ id: V1, product_id: "p1" }], error: null }
          ),
      }),
    }));
    const res = await POST(req([V1]));
    expect(res.status).toBe(500);
    expect((await res.json()).code).toBe("DB_ERROR");
  });

  it("Sun 10:00 WIB: not past cutoff; cutoffAt = today 16:00 WIB; pickup tomorrow -> Besok", async () => {
    at(sun10);
    db({ p1: "same_day" }, { [V1]: "p1" });
    const json = await (await POST(req([V1]))).json();
    expect(json.window).toBe("same_day");
    expect(json.pastCutoff).toBe(false);
    // absolute instant: 2026-08-30 16:00 WIB = 09:00 UTC
    expect(json.cutoffAt).toBe("2026-08-30T09:00:00.000Z");
    expect(json.morningPickupDate).toBe("2026-08-31");
    expect(json.pickupIsTomorrow).toBe(true); // "Besok pagi"
    expect(json.cutoffHour).toBe(16);
    // Issue #251: morning pickup hour = shop_settings open_hour (9), NOT the
    // retired MORNING_PICKUP_HOUR=8 env; the fail-safe default is also 9.
    expect(json.morningPickupHour).toBe(9);
    expect(json.morningPickupMinute).toBe(0);
    // #251 new response fields: Sunday is not a working day -> instant is not
    // allowed; the same_day cart defers even before cutoff (shop closed).
    expect(json.instantAllowed).toBe(false);
    expect(json.deferred).toBe(true);
    expect(json.promiseText).toBe("Dikirim besok pagi, tiba ±9–12");
    expect(json.orderSubsidy).toBe(0);
  });

  it("Sun 17:00 WIB: past cutoff; cutoffAt = NEXT day; pickup Mon (+1)", async () => {
    at(sun17);
    db({ p1: "same_day" }, { [V1]: "p1" });
    const json = await (await POST(req([V1]))).json();
    expect(json.pastCutoff).toBe(true);
    expect(json.cutoffAt).toBe("2026-08-31T09:00:00.000Z"); // Mon 16:00 WIB
    expect(json.morningPickupDate).toBe("2026-08-31");
    expect(json.pickupIsTomorrow).toBe(true);
  });

  it("Sat 17:00 WIB: past cutoff; pickup Mon (+2) -> NOT tomorrow (label 'Senin')", async () => {
    at(sat17);
    db({ p1: "same_day" }, { [V1]: "p1" });
    const json = await (await POST(req([V1]))).json();
    expect(json.pastCutoff).toBe(true);
    expect(json.morningPickupDate).toBe("2026-08-31"); // Monday, not Sunday
    expect(json.pickupIsTomorrow).toBe(false); // "Senin pagi", never "Besok"
    expect(json.cutoffAt).toBe("2026-08-30T09:00:00.000Z"); // Sun 16:00 (today)
  });

  it("standard cart still resolves (banner logic is client-side on window)", async () => {
    at(sun10);
    db({ p1: "standard" }, { [V1]: "p1" });
    const json = await (await POST(req([V1]))).json();
    expect(json.window).toBe("standard");
  });

  // ---- Issue #251: shop_settings-driven fields ----

  it("#251: shop_settings row drives morningPickup hour/minute + promise text", async () => {
    at(sun10);
    db({ p1: "same_day" }, { [V1]: "p1" }, {
      shopSettings: {
        data: { open_hour: "08:30:00", close_hour: "18:00:00", working_days: [1, 2, 3, 4, 5, 6] },
        error: null,
      },
    });
    const json = await (await POST(req([V1]))).json();
    // open_hour 08:30 flows into the pickup math AND the arrival window
    expect(json.morningPickupHour).toBe(8);
    expect(json.morningPickupMinute).toBe(30);
    expect(json.pickupIsTomorrow).toBe(true); // Sun -> Mon pickup
    expect(json.promiseText).toBe("Dikirim besok pagi, tiba ±8:30–11:30");
  });

  it("#251: shop_settings read error -> fail-safe defaults (open 09:00 Mon-Sat)", async () => {
    at(sun10);
    db({ p1: "same_day" }, { [V1]: "p1" }, {
      shopSettings: { data: null, error: { message: "shop_settings down" } },
    });
    const json = await (await POST(req([V1]))).json();
    expect(json.morningPickupHour).toBe(9);
    expect(json.morningPickupMinute).toBe(0);
    expect(json.promiseText).toBe("Dikirim besok pagi, tiba ±9–12");
    // Sunday: not a working day -> instant not allowed, same_day cart defers
    expect(json.instantAllowed).toBe(false);
    expect(json.deferred).toBe(true);
    expect(json.orderSubsidy).toBe(0);
  });

  it("#251: instant cart on a closed day -> instantAllowed=false, deferred=false", async () => {
    at(sun17); // Sun 17:00 WIB — past cutoff AND a non-working day
    db({ p1: "instant" }, { [V1]: "p1" }, { subsidiesByProduct: { p1: 10000 } });
    const json = await (await POST(req([V1]))).json();
    expect(json.window).toBe("instant");
    expect(json.instantAllowed).toBe(false);
    // only a same_day-WINDOW cart defers; instant carts keep today's disclosure
    expect(json.deferred).toBe(false);
    // pre-cap order subsidy: MAX across products' shipping_subsidy
    expect(json.orderSubsidy).toBe(10000);
  });

  it("#251: staffed weekday -> instantAllowed=true, no deferral; orderSubsidy = MAX across products", async () => {
    at(new Date(Date.UTC(2026, 8, 1, 3, 0, 0))); // Tue 2026-09-01 10:00 WIB
    db(
      { p1: "same_day", p2: "standard" },
      { [V1]: "p1", [V2]: "p2" },
      { subsidiesByProduct: { p1: 10000, p2: 25000 } }
    );
    const json = await (await POST(req([V1, V2]))).json();
    expect(json.window).toBe("same_day"); // most restrictive still wins
    expect(json.pastCutoff).toBe(false);
    expect(json.instantAllowed).toBe(true); // Tuesday, 10:00 within 09:00–18:00
    expect(json.deferred).toBe(false); // dispatch now is eligible
    expect(json.morningPickupDate).toBe("2026-09-02"); // Wed
    expect(json.promiseText).toBe("Dikirim besok pagi, tiba ±9–12");
    // MAX across products (25000), never the SUM (35000)
    expect(json.orderSubsidy).toBe(25000);
  });
});
