/**
 * GET /api/meta/catalog.csv route (issue #260): full CSV text asserted against
 * a mocked getProductsResult; Supabase failure → 500 plain text, NEVER a
 * truncated 200 (a partial feed silently deletes catalog items on Meta's
 * side); headers pin the noindex belt-and-braces + no-store freshness.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const getProductsResult = vi.hoisted(() => vi.fn());

vi.mock("@/lib/supabase/queries/products", () => ({
  getProductsResult: (...args: unknown[]) => getProductsResult(...args),
}));

import { GET } from "./route";
import type { SupabaseProduct } from "@/types/product";

const variant = (overrides: Partial<SupabaseProduct["product_variants"][number]>) => ({
  id: "v-1",
  sku: "SKU-1",
  price: 85000,
  compare_at_price: null,
  stock_quantity: 3,
  ship_weight_grams: 250,
  is_active: true,
  product_variant_option_values: [],
  images: [],
  ...overrides,
});

const productFixture: SupabaseProduct = {
  id: "p-1",
  name: "Arabica Gayo",
  slug: "arabica-gayo",
  description: "<p>Deskripsi</p>",
  short_description: "Kopi arabica Gayo",
  category_ids: ["Coffee > Roasted Beans"],
  images: [{ url: "https://cdn.agroastery.com/gayo.jpg" }],
  image_url: null,
  is_active: true,
  is_global: true,
  is_global_discountable: false,
  total_sold_count: 0,
  product_options: [],
  product_variants: [
    variant({ id: "v-1", sku: "AG-250", discounted_price: 80000 }),
    variant({ id: "v-0", sku: "AG-000", stock_quantity: 0 }),
    variant({ id: "v-dead", sku: "AG-DEAD", is_active: false }),
  ],
};

beforeEach(() => {
  getProductsResult.mockReset();
});

describe("GET /api/meta/catalog.csv", () => {
  it("200 text/csv with the FULL csv text — one row per active variant", async () => {
    getProductsResult.mockResolvedValue({ ok: true, products: [productFixture] });

    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex");
    expect(res.headers.get("Cache-Control")).toBe("no-store");

    const csv = await res.text();
    expect(csv.startsWith("id,item_group_id,title,description,link,image_link,")).toBe(true);
    const lines = csv.split("\r\n");
    expect(lines).toHaveLength(3); // header + 2 active variants
    expect(lines[1]).toBe(
      [
        "AG-250",
        "p-1",
        "Arabica Gayo",
        "Kopi arabica Gayo",
        "https://agroastery.com/product/arabica-gayo?variant=v-1",
        "https://cdn.agroastery.com/gayo.jpg",
        "in_stock",
        "85000 IDR",
        "80000 IDR",
        "new",
        "false",
        "Agroastery",
        "Coffee > Roasted Beans",
      ].join(",")
    );
    expect(lines[2]).toContain("AG-000");
    expect(lines[2]).toContain("out_of_stock");
    expect(lines[2]).not.toContain("AG-DEAD");
  });

  it("siteUrl fallback parity with sitemap.ts (no NEXT_PUBLIC_SITE_URL → agroastery.com)", async () => {
    getProductsResult.mockResolvedValue({ ok: true, products: [productFixture] });
    const res = await GET();
    const csv = await res.text();
    expect(csv).toContain("https://agroastery.com/product/arabica-gayo?variant=v-1");
  });

  it("Supabase failure → 500 plain text, NO partial CSV body", async () => {
    getProductsResult.mockResolvedValue({ ok: false, error: { message: "db down" } });

    const res = await GET();
    expect(res.status).toBe(500);
    const body = await res.text();
    expect(body).not.toContain("id,item_group_id"); // no header row — not a valid feed
    expect(res.headers.get("Content-Type")).not.toBe("text/csv; charset=utf-8");
  });

  it("empty catalog (ok:true, zero products) → 200 header-only CSV", async () => {
    getProductsResult.mockResolvedValue({ ok: true, products: [] });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(
      "id,item_group_id,title,description,link,image_link,availability,price,sale_price,condition,identifier_exists,brand,product_type"
    );
  });

  it("never carries private (is_global=false) rows even if the mocked source leaks them (#264 defense-in-depth)", async () => {
    const privateLeak = {
      ...productFixture,
      id: "p-palum",
      name: "Biji Kopi Essential 46 - PALUM",
      slug: "biji-kopi-essential-es46-palum",
      is_global: false,
    };
    getProductsResult.mockResolvedValue({ ok: true, products: [privateLeak, productFixture] });

    const res = await GET();
    const csv = await res.text();
    expect(res.status).toBe(200);
    expect(csv).not.toContain("p-palum");
    expect(csv).not.toContain("PALUM");
    expect(csv.split("\r\n")).toHaveLength(3); // header + 2 rows of the GLOBAL product only
  });
});
