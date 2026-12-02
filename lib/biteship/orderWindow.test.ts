/**
 * #248 req 5/7: fail-loud window resolver.
 * Returns the most restrictive window over the order's items->variants->products,
 * throws (never defaults to `standard`) on any query error, and needs the
 * variant_id-bearing items select.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { getOrderDeliveryWindow } from "./orderWindow";

const mockFrom = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: () => ({ from: mockFrom }),
}));

// records every select projection per table (req 7 teeth: variant_id must
// actually be selected — a dropped projection collapses orders to standard)
const selectCalls: Array<[string, string]> = [];
function tableHandlers(map: Record<string, Promise<{ data?: unknown[]; error: { message: string } | null }>>) {
  mockFrom.mockImplementation((table: string) => {
    const handler = map[table];
    if (!handler) {
      return {
        select: (proj: string) => {
          selectCalls.push([table, proj]);
          return {
            eq: () => Promise.resolve({ data: null, error: null }),
            in: () => Promise.resolve({ data: null, error: null }),
          };
        },
      };
    }
    return {
      select: (proj: string) => {
        selectCalls.push([table, proj]);
        return {
          eq: () => ({ then: handler.then.bind(handler) }),
          in: () => ({ then: handler.then.bind(handler) }),
        };
      },
    };
  });
}

// Awaitable-row mock: supabase builders are thenables.
function rows(data: unknown[], error: { message: string } | null = null) {
  return Promise.resolve({ data, error });
}

beforeEach(() => {
  selectCalls.length = 0;
  mockFrom.mockReset();
});

describe("getOrderDeliveryWindow", () => {
  it("most restrictive across products (instant beats same_day beats standard)", async () => {
    tableHandlers({
      ecom_order_items: rows([{ variant_id: "v1" }, { variant_id: "v2" }, { variant_id: "v2" }]),
      product_variants: rows([
        { id: "v1", product_id: "p1" },
        { id: "v2", product_id: "p2" },
      ]),
      products: rows([
        { id: "p1", delivery_window: "same_day" },
        { id: "p2", delivery_window: "instant" },
      ]),
    });
    await expect(getOrderDeliveryWindow("o1")).resolves.toBe("instant");
  });

  it("legacy rows without variant_id resolve standard (no product edge)", async () => {
    tableHandlers({
      ecom_order_items: rows([{ variant_id: null }]),
    });
    await expect(getOrderDeliveryWindow("o1")).resolves.toBe("standard");
  });

  it("THROWS on items query error (never fail-open standard)", async () => {
    tableHandlers({
      ecom_order_items: rows(null as never, { message: "42703 no such column" }),
    });
    await expect(getOrderDeliveryWindow("o1")).rejects.toThrow(/items query failed/);
  });

  it("THROWS on products query error", async () => {
    tableHandlers({
      ecom_order_items: rows([{ variant_id: "v1" }]),
      product_variants: rows([{ id: "v1", product_id: "p1" }]),
      products: rows(null as never, { message: "boom" }),
    });
    await expect(getOrderDeliveryWindow("o1")).rejects.toThrow(/products query failed/);
  });

  it("queries items via the variant_id projection on ecom_order_items", async () => {
    tableHandlers({
      ecom_order_items: rows([{ variant_id: "v1" }]),
      product_variants: rows([{ id: "v1", product_id: "p1" }]),
      products: rows([{ id: "p1", delivery_window: "standard" }]),
    });
    await getOrderDeliveryWindow("o1");
    const itemsCall = mockFrom.mock.calls.find(([t]) => t === "ecom_order_items");
    expect(itemsCall).toBeDefined();
    // real teeth: the projection MUST be variant_id (a dropped select or a
    // wrong column silently collapses every order to "standard")
    const itemsProj = selectCalls.filter(([t]) => t === "ecom_order_items").map(([, pr]) => pr);
    expect(itemsProj).toContain("variant_id");
  });
});
