/**
 * #248 req 5: createBiteshipDraft must thread the order's delivery window
 * into the Biteship scheduling fields. Pass-4 mutation audit found this seam
 * entirely untested (both consumers vi.mock the module): hardcoding
 * `standard` at the resolver call kept 107/107 green — a regression would
 * silently turn past-cutoff restricted-window drafts into next-morning
 * shipments, the exact spoilage bug #248 exists to prevent.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockFrom = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: () => ({ from: mockFrom }),
}));

import { createBiteshipDraft } from "./createDraft";

const ORDER_ID = "order-248";
// Sunday 17:00 WIB (10:00 UTC) — past the 16:00 cutoff, weekend-adjacent
// so the #212 standard-window baseline schedules Monday 08:00.
const SUN_17_WIB = new Date(Date.UTC(2026, 7, 30, 10, 0, 0));

const ORDER_ROW = {
  id: ORDER_ID,
  customer_name: "Budi",
  customer_phone: "081234567890",
  customer_email: "budi@example.com",
  shipping_address: {
    recipient_name: "Budi",
    phone: "081234567890",
    address_line: "Jl. Contoh No 1",
    postal_code: "12190",
  },
  shipping_courier: "grab",
  shipping_service: "same_day",
  notes: null,
};

const ITEM_ROWS = [
  {
    variant_id: "var-1",
    product_name: "Ethiopia Guji 200g",
    unit_price: 120000,
    quantity: 1,
    ship_weight_grams: 200,
  },
];

let posts: Array<Record<string, unknown>> = [];

/** Route table queries; product delivery_window + productsError drive the
 * resolver outcome without touching the resolver's own suite. */
function installTables(opts: {
  window?: "standard" | "same_day" | "instant";
  productsError?: boolean;
}) {
  mockFrom.mockImplementation((table: string) => {
    if (table === "ecom_orders") {
      return {
        select: () => ({
          eq: () => ({ single: () => Promise.resolve({ data: ORDER_ROW, error: null }) }),
        }),
        update: () => ({ eq: () => Promise.resolve({ error: null }) }),
      };
    }
    if (table === "ecom_order_items") {
      return {
        select: () => ({ eq: () => Promise.resolve({ data: ITEM_ROWS, error: null }) }),
      };
    }
    if (table === "product_variants") {
      return {
        select: () => ({
          in: () => Promise.resolve({ data: [{ id: "var-1", product_id: "prod-1" }], error: null }),
        }),
      };
    }
    if (table === "products") {
      return {
        select: () => ({
          in: () =>
            opts.productsError
              ? Promise.resolve({ data: null, error: { message: "products boom" } })
              : Promise.resolve({
                  data: [{ id: "prod-1", delivery_window: opts.window ?? "standard" }],
                  error: null,
                }),
        }),
      };
    }
    throw new Error(`unexpected table ${table}`);
  });
}

beforeEach(() => {
  posts = [];
  process.env.BITESHIP_API_KEY = "test-key";
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: { body?: string }) => {
      if (String(url).startsWith("https://api.biteship.com/v1/draft_orders") && init?.body) {
        posts.push(JSON.parse(init.body));
        return { ok: true, status: 200, json: async () => ({ success: true, id: "draft-1" }) };
      }
      throw new Error(`unexpected fetch ${url}`);
    })
  );
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(SUN_17_WIB);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("createBiteshipDraft — #248 window threading (req 5)", () => {
  it("same_day window past cutoff: delivery_type=now, NEVER next-morning fields", async () => {
    installTables({ window: "same_day" });
    await createBiteshipDraft(ORDER_ID);
    expect(posts).toHaveLength(1);
    const p = posts[0];
    expect(p.delivery_type).toBe("now");
    expect(p).not.toHaveProperty("delivery_date");
    expect(p).not.toHaveProperty("delivery_time");
    expect(p.reference_id).toBe(ORDER_ID);
  });

  it("standard window past cutoff keeps the #212 baseline: scheduled Mon 08:00", async () => {
    installTables({ window: "standard" });
    await createBiteshipDraft(ORDER_ID);
    expect(posts).toHaveLength(1);
    const p = posts[0];
    expect(p.delivery_type).toBe("scheduled");
    expect(p.delivery_date).toBe("2026-08-31"); // Sun -> Mon
    expect(p.delivery_time).toBe("08:00");
  });

  it("instant window past cutoff also ships now", async () => {
    installTables({ window: "instant" });
    await createBiteshipDraft(ORDER_ID);
    expect(posts[0].delivery_type).toBe("now");
    expect(posts[0]).not.toHaveProperty("delivery_date");
  });

  it("resolver failure is fail-loud: no draft POST escapes", async () => {
    installTables({ productsError: true });
    await expect(createBiteshipDraft(ORDER_ID)).rejects.toThrow(/window/i);
    expect(posts).toHaveLength(0);
  });
});
