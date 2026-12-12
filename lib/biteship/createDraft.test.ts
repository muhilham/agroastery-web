/**
 * #248 req 5: createBiteshipDraft must thread the order's delivery window
 * into the Biteship scheduling fields. Pass-4 mutation audit found this seam
 * entirely untested (both consumers vi.mock the module): hardcoding
 * `standard` at the resolver call kept 107/107 green — a regression would
 * silently turn past-cutoff restricted-window drafts into next-morning
 * shipments, the exact spoilage bug #248 exists to prevent.
 *
 * Issue #251 additions: the order row carries `shipping_etd` +
 * `delivery_deferred`, getShopSettings() reads `shop_settings` on the same
 * admin client (defaults 09:00–18:00 Mon–Sat on read error), a deferred
 * order ALWAYS books the next working morning at open_hour regardless of
 * courier label or cutoff, and a stale deferred shipping_etd promise is
 * rewritten to the recomputed text BEFORE the draft POST.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockFrom = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: () => ({ from: mockFrom }),
}));

import { createBiteshipDraft } from "./createDraft";

const ORDER_ID = "order-248";
// Sunday 17:00 WIB (10:00 UTC) — past the 16:00 cutoff, weekend-adjacent
// so the #212 standard-window baseline schedules Monday morning.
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
  // Issue #251: both columns ride the createDraft order select now.
  shipping_etd: null as string | null,
  delivery_deferred: false as boolean | null,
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
let updates: Array<Record<string, unknown>> = [];
/** Ordering ledger: 'draft' vs 'update:<sorted keys>' as the source runs. */
const callOrder: string[] = [];

/** Shop settings row shape as PostgREST returns it (time → "HH:MM:SS"). */
const DEFAULT_SETTINGS_ROW = {
  open_hour: "09:00:00",
  close_hour: "18:00:00",
  working_days: [1, 2, 3, 4, 5, 6],
};

/** Route table queries; product delivery_window + productsError drive the
 * resolver outcome without touching the resolver's own suite. `shop_settings`
 * (#251) is read through the SAME mocked admin client — the row/error here
 * drives getShopSettings without mocking the settings module. */
function installTables(opts: {
  window?: "standard" | "same_day" | "instant";
  productsError?: boolean;
  shopSettingsRow?: Record<string, unknown>;
  shopSettingsError?: boolean;
}) {
  mockFrom.mockImplementation((table: string) => {
    if (table === "ecom_orders") {
      return {
        select: () => ({
          eq: () => ({ single: () => Promise.resolve({ data: ORDER_ROW, error: null }) }),
        }),
        update: (payload: Record<string, unknown>) => {
          updates.push(payload);
          callOrder.push(`update:${Object.keys(payload).sort().join(",")}`);
          return { eq: () => Promise.resolve({ error: null }) };
        },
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
    if (table === "shop_settings") {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () =>
              Promise.resolve(
                opts.shopSettingsError
                  ? { data: null, error: { message: "shop_settings boom" } }
                  : { data: opts.shopSettingsRow ?? DEFAULT_SETTINGS_ROW, error: null }
              ),
          }),
        }),
      };
    }
    throw new Error(`unexpected table ${table}`);
  });
}

beforeEach(() => {
  posts = [];
  updates = [];
  callOrder.length = 0;
  process.env.BITESHIP_API_KEY = "test-key";
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: { body?: string }) => {
      if (String(url).startsWith("https://api.biteship.com/v1/draft_orders") && init?.body) {
        posts.push(JSON.parse(init.body));
        callOrder.push("draft");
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

/** The only update payloads the source may write to ecom_orders. */
function updateKeys(): string[] {
  return updates.map((u) => Object.keys(u).sort().join(","));
}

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

  it("standard window past cutoff keeps the #212 baseline, scheduled at the settings open_hour (09:00 — MORNING_PICKUP env retired)", async () => {
    installTables({ window: "standard" });
    await createBiteshipDraft(ORDER_ID);
    expect(posts).toHaveLength(1);
    const p = posts[0];
    expect(p.delivery_type).toBe("scheduled");
    expect(p.delivery_date).toBe("2026-08-31"); // Sun -> Mon
    expect(p.delivery_time).toBe("09:00"); // open_hour, not 08:00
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

describe("createBiteshipDraft — #251 deferred scheduling", () => {
  it("deferred order schedules next working morning at open_hour regardless of cutoff or courier label", async () => {
    // Monday 10:00 WIB (03:00 UTC): BEFORE the 16:00 cutoff — a non-deferred
    // order would book delivery_type=now here — and the courier label is
    // lalamove/sameday, outside the grab/gojek same-day pair. The deferred
    // short-circuit ignores both: Tue 09:00 pickup.
    installTables({ window: "same_day" });
    ORDER_ROW.shipping_courier = "lalamove";
    ORDER_ROW.shipping_service = "sameday";
    ORDER_ROW.delivery_deferred = true;
    ORDER_ROW.shipping_etd = "Dikirim Senin pagi, tiba ±9–12"; // stale
    vi.setSystemTime(new Date(Date.UTC(2026, 7, 31, 3, 0, 0)));

    await createBiteshipDraft(ORDER_ID);
    expect(posts).toHaveLength(1);
    const p = posts[0];
    expect(p.delivery_type).toBe("scheduled");
    expect(p.delivery_date).toBe("2026-09-01"); // Mon -> Tue (k=1, working day)
    expect(p.delivery_time).toBe("09:00"); // settings open_hour
  });

  it("deferred order on Saturday night skips the closed Sunday to Monday morning", async () => {
    // Saturday 20:00 WIB (13:00 UTC); workingDaysIso [1..6] has no Sunday.
    installTables({ window: "same_day" });
    ORDER_ROW.delivery_deferred = true;
    ORDER_ROW.shipping_etd = "Dikirim besok pagi, tiba ±9–12"; // stale lie
    vi.setSystemTime(new Date(Date.UTC(2026, 8, 5, 13, 0, 0)));

    await createBiteshipDraft(ORDER_ID);
    const p = posts[0];
    expect(p.delivery_type).toBe("scheduled");
    expect(p.delivery_date).toBe("2026-09-07"); // Sat -> (Sun closed) -> Mon
    expect(p.delivery_time).toBe("09:00");
  });

  it("deferred scheduling threads shop_settings day-math: custom working_days + 08:30 open", async () => {
    installTables({
      window: "same_day",
      shopSettingsRow: {
        open_hour: "08:30:00",
        close_hour: "17:00:00",
        working_days: [3], // Wednesdays only
      },
    });
    ORDER_ROW.delivery_deferred = true;
    ORDER_ROW.shipping_etd = null;
    // Sunday 17:00 WIB: k=1 Mon, k=2 Tue, k=3 Wed 2026-09-02.

    await createBiteshipDraft(ORDER_ID);
    const p = posts[0];
    expect(p.delivery_type).toBe("scheduled");
    expect(p.delivery_date).toBe("2026-09-02");
    expect(p.delivery_time).toBe("08:30");
  });

  it("shop_settings read error degrades to the shipped defaults (09:00, Mon–Sat)", async () => {
    installTables({ window: "same_day", shopSettingsError: true });
    ORDER_ROW.delivery_deferred = true;
    ORDER_ROW.shipping_etd = null;

    await createBiteshipDraft(ORDER_ID);
    const p = posts[0];
    expect(p.delivery_type).toBe("scheduled");
    expect(p.delivery_date).toBe("2026-08-31");
    expect(p.delivery_time).toBe("09:00");
  });
});

describe("createBiteshipDraft — #251 late-payer shipping_etd rewrite", () => {
  const FRESH_SUN = "Dikirim besok pagi, tiba ±9–12"; // pickup Mon = tomorrow

  it("fresh match: stored shipping_etd equals the recomputed promise → NO rewrite update", async () => {
    installTables({ window: "same_day" });
    ORDER_ROW.delivery_deferred = true;
    ORDER_ROW.shipping_etd = FRESH_SUN;

    await createBiteshipDraft(ORDER_ID);
    expect(posts).toHaveLength(1);
    expect(updateKeys()).not.toContain("shipping_etd");
    // Only the post-draft draft-id write may have happened.
    expect(updateKeys().every((k) => k === "biteship_draft_id")).toBe(true);
  });

  it("crossed deadline: stale stored text → update called with the recomputed promise BEFORE the draft POST", async () => {
    installTables({ window: "same_day" });
    ORDER_ROW.delivery_deferred = true;
    ORDER_ROW.shipping_etd = "Dikirim Selasa pagi, tiba ±9–12"; // stale
    // null shipping_etd is also a mismatch — same leg either way.

    await createBiteshipDraft(ORDER_ID);
    expect(posts).toHaveLength(1);
    expect(updateKeys()).toContain("shipping_etd");
    const rewrite = updates.find((u) => "shipping_etd" in u);
    expect(rewrite!.shipping_etd).toBe(FRESH_SUN);
    // The promise rewrite lands before the draft is booked.
    expect(callOrder.indexOf("update:shipping_etd")).toBeLessThan(callOrder.indexOf("draft"));
  });

  it("non-deferred order is never rewritten, even with a stale shipping_etd", async () => {
    installTables({ window: "standard" });
    ORDER_ROW.delivery_deferred = false;
    ORDER_ROW.shipping_etd = "Dikirim Senin pagi, tiba ±9–12";

    await createBiteshipDraft(ORDER_ID);
    expect(posts).toHaveLength(1);
    expect(updateKeys()).not.toContain("shipping_etd");
  });
});
