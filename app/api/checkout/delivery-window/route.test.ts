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

function db(windowByProduct: Record<string, string>, variants: Record<string, string>) {
  mockFrom.mockImplementation((table: string) => {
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
              data: ids.map((id) => ({ id, delivery_window: windowByProduct[id] ?? "standard" })),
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
    expect(json.morningPickupHour).toBe(8);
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
});
