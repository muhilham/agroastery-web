/**
 * Meta catalog feed builder (issue #260) — mapping rules + RFC-4180 + the
 * CONSISTENCY INVARIANT: for every feed row, sale_price ?? price equals the
 * product:price:amount the PDP serves at that row's link URL (buildMetaPro
 * ductTags via resolveShownVariant — the same code path page.tsx runs), and
 * availability equals product:availability. Meta cross-checks catalog rows
 * against landing-page OG tags; a mismatch poisons catalog health.
 */
import { describe, it, expect } from "vitest";
import {
  buildCatalogCsv,
  buildCatalogRows,
  buildCatalogRow,
  escapeCsvField,
  idrPrice,
  CATALOG_COLUMNS,
} from "./metaCatalogFeed";
import { buildMetaProductTags, resolveShownVariant } from "./metaProduct";
import type { SupabaseProduct, SupabaseProductVariant } from "@/types/product";

const SITE = "https://agroastery.com";

function variant(overrides: Partial<SupabaseProductVariant>): SupabaseProductVariant {
  return {
    id: "v-default",
    sku: null,
    price: 85000,
    compare_at_price: null,
    stock_quantity: 10,
    ship_weight_grams: 250,
    is_active: true,
    product_variant_option_values: [],
    images: [],
    ...overrides,
  };
}

function product(overrides: Partial<SupabaseProduct>): SupabaseProduct {
  return {
    id: "p-1",
    name: "Arabica Gayo",
    slug: "arabica-gayo",
    description: "<p>Kopi dengan, &quot;comma&quot; dan\nnewline</p>",
    short_description: null,
    category_ids: [],
    images: [{ url: "https://cdn.agroastery.com/p.jpg" }],
    image_url: null,
    is_active: true,
    is_global: true,
    is_global_discountable: false,
    total_sold_count: 0,
    product_options: [],
    product_variants: [],
    ...overrides,
  };
}

// Two pack sizes on a size axis — the purchasablePackPrices shape.
const SIZE_OPTION = {
  id: "opt-size",
  name: "Size",
  display_order: 0,
  product_option_values: [
    { id: "ov-250", value: "250 gram", display_order: 0 },
    { id: "ov-1000", value: "1 kg", display_order: 1 },
  ],
};

const gayo = product({
  id: "p-gayo",
  name: "Arabica Gayo",
  slug: "arabica-gayo",
  category_ids: ["Coffee > Roasted Beans"],
  product_options: [SIZE_OPTION],
  product_variants: [
    variant({
      id: "v-250",
      sku: "AG-250",
      price: 85000,
      discounted_price: 80000,
      stock_quantity: 5,
      product_variant_option_values: [{ option_value_id: "ov-250" }],
    }),
    variant({
      id: "v-1000",
      sku: "AG-1000",
      price: 300000,
      stock_quantity: 0,
      product_variant_option_values: [{ option_value_id: "ov-1000" }],
    }),
  ],
});

describe("mapping rules", () => {
  it("row count == ACTIVE variants of the products given (inactive dropped)", () => {
    const withInactive = product({
      ...gayo,
      product_variants: [
        ...gayo.product_variants,
        variant({ id: "v-dead", sku: "AG-DEAD", is_active: false }),
      ],
    });
    const rows = buildCatalogRows([withInactive], SITE);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.id)).toEqual(["AG-250", "AG-1000"]);
  });

  it("issue #264 defense-in-depth: private (is_global=false) products never reach a row, even if a caller bypasses the shared getter", () => {
    const privateProduct = product({
      id: "p-palum",
      name: "Biji Kopi Essential 46 - PALUM",
      slug: "biji-kopi-essential-es46-palum",
      is_global: false,
      product_variants: [variant({ id: "v-palum", sku: "PALUM-1", is_active: true })],
    });
    const inactive = product({ id: "p-off", slug: "off", is_active: false });
    const rows = buildCatalogRows([privateProduct, inactive, gayo], SITE);
    // gayo contributes its 2 active variants; private/inactive contribute ZERO
    expect(rows.map((r) => r.item_group_id)).toEqual(["p-gayo", "p-gayo"]);
    expect(JSON.stringify(rows)).not.toContain("PALUM");
  });

  it("id = sku ?? variant.id (NOT the OG productId fallback — multi-variant collision guard)", () => {
    const row = buildCatalogRow(gayo, gayo.product_variants[0], SITE);
    expect(row.id).toBe("AG-250");
    const skuLess = buildCatalogRow(gayo, variant({ id: "v-uuid", sku: null }), SITE);
    expect(skuLess.id).toBe("v-uuid");
  });

  it("item_group_id = product id; title gets the size axis label (250 g / 1 kg)", () => {
    const rows = buildCatalogRows([gayo], SITE);
    expect(rows[0].item_group_id).toBe("p-gayo");
    expect(rows[0].title).toBe("Arabica Gayo — 250 g");
    expect(rows[1].title).toBe("Arabica Gayo — 1 kg");
  });

  it("no size axis → option-value labels joined, then bare name; ≤150 chars", () => {
    const merch = product({
      name: "Tumbler",
      product_options: [
        {
          id: "opt-color",
          name: "Warna",
          display_order: 0,
          product_option_values: [{ id: "ov-black", value: "Hitam", display_order: 0 }],
        },
      ],
      product_variants: [
        variant({
          id: "v-black",
          product_variant_option_values: [{ option_value_id: "ov-black" }],
        }),
      ],
    });
    const rows = buildCatalogRows([merch], SITE);
    expect(rows[0].title).toBe("Tumbler — Hitam");
    const huge = product({ name: "N".repeat(200), product_variants: [variant({ id: "v-huge", sku: "HUGE" })] });
    expect(buildCatalogRow(huge, huge.product_variants[0], SITE).title.length).toBe(150);
  });

  it("description: short_description wins, else stripHtml(description) (entities decoded), cap 5000", () => {
    const row = buildCatalogRow(gayo, gayo.product_variants[0], SITE);
    expect(row.description).toBe('Kopi dengan, "comma" dan\nnewline');
    const withShort = product({ ...gayo, short_description: "Ringkas." });
    expect(buildCatalogRow(withShort, withShort.product_variants[0], SITE).description).toBe("Ringkas.");
  });

  it("link = {siteUrl}/product/{slug}?variant={variant.id}", () => {
    const row = buildCatalogRow(gayo, gayo.product_variants[1], SITE);
    expect(row.link).toBe(`${SITE}/product/arabica-gayo?variant=v-1000`);
  });

  it("image_link: variant image first, then product image; relative → absolute https", () => {
    const withVariantImage = product({
      ...gayo,
      product_variants: [
        variant({
          id: "v-img",
          sku: "AG-IMG",
          images: [{ url: "https://cdn.agroastery.com/variant.jpg" }],
        }),
      ],
    });
    expect(buildCatalogRow(withVariantImage, withVariantImage.product_variants[0], SITE).image_link)
      .toBe("https://cdn.agroastery.com/variant.jpg");
    expect(buildCatalogRow(gayo, gayo.product_variants[0], SITE).image_link)
      .toBe("https://cdn.agroastery.com/p.jpg");
    const imageless = product({ ...gayo, images: [], image_url: null });
    // getProductImageUrl fallback is the RELATIVE /assets/placeholder.png —
    // must be absolutized, never ship a relative image_link.
    expect(buildCatalogRow(imageless, imageless.product_variants[0], SITE).image_link)
      .toBe(`${SITE}/assets/placeholder.png`);
  });

  it("price format '185000 IDR'; sale_price only when discounted_price set", () => {
    const [discounted, full] = buildCatalogRows([gayo], SITE);
    expect(discounted.price).toBe("85000 IDR");
    expect(discounted.sale_price).toBe("80000 IDR");
    expect(full.price).toBe("300000 IDR");
    expect(full.sale_price).toBe("");
  });

  it("no compare_at_price leakage anywhere (populated on live variants, rendered nowhere)", () => {
    const withCompare = product({
      ...gayo,
      product_variants: [
        variant({ ...gayo.product_variants[0], compare_at_price: 999999 }),
      ],
    });
    const row = buildCatalogRow(withCompare, withCompare.product_variants[0], SITE);
    expect(JSON.stringify(row)).not.toContain("999999");
    expect(Object.keys(row)).toEqual([...CATALOG_COLUMNS]);
  });

  it("availability: stock_quantity > 0 rule — 0 ⇒ out_of_stock (PDP/OG parity)", () => {
    const rows = buildCatalogRows([gayo], SITE);
    expect(rows[0].availability).toBe("in_stock");
    expect(rows[1].availability).toBe("out_of_stock");
    const nullStock = buildCatalogRow(
      gayo,
      variant({ id: "v-null", sku: "AG-N", stock_quantity: null as unknown as number }),
      SITE
    );
    expect(nullStock.availability).toBe("out_of_stock");
  });

  it("condition/identifier_exists/brand constants", () => {
    const row = buildCatalogRow(gayo, gayo.product_variants[0], SITE);
    expect(row.condition).toBe("new");
    expect(row.identifier_exists).toBe("false");
    expect(row.brand).toBe("Agroastery");
  });

  it("product_type: category_ids[0] (name string) else 'Coffee > Roasted Beans'", () => {
    const row = buildCatalogRow(gayo, gayo.product_variants[0], SITE);
    expect(row.product_type).toBe("Coffee > Roasted Beans");
    const uncategorized = product({ ...gayo, category_ids: [] });
    expect(buildCatalogRow(uncategorized, uncategorized.product_variants[0], SITE).product_type)
      .toBe("Coffee > Roasted Beans");
  });
});

describe("RFC-4180", () => {
  it("fields with comma, quote, newline are quoted and quotes doubled; plain fields untouched", () => {
    expect(escapeCsvField("plain")).toBe("plain");
    expect(escapeCsvField("a,b")).toBe('"a,b"');
    expect(escapeCsvField('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvField("baris\nbaru")).toBe('"baris\nbaru"');
  });

  it("CSV: header always present, CRLF line endings, no BOM, escaping applied", () => {
    const csv = buildCatalogCsv([gayo], SITE);
    expect(csv.charCodeAt(0)).not.toBe(0xfeff);
    expect(csv.split("\r\n")[0]).toBe(CATALOG_COLUMNS.join(","));
    // description with comma/quote/newline stays one quoted field across the
    // embedded \n (RFC-4180: the row is NOT split at bare \n).
    expect(csv).toContain('"Kopi dengan, ""comma"" dan\nnewline"');
    expect(csv.split("\r\n")).toHaveLength(3); // header + 2 rows
  });
});

describe("CONSISTENCY INVARIANT — feed row == PDP OG tags at the row's link", () => {
  // The invariant is exercised on the SAME fixtures the mapping rules use:
  // resolveShownVariant(product, <row's variant id>) must land on the row's
  // variant, and buildMetaProductTags (the exact call page.tsx makes) must
  // agree with the row on price and availability.
  const products = [gayo];
  const rows = buildCatalogRows(products, SITE);

  it("every row's price/availability matches the PDP OG tags for its deep link", () => {
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      const product_ = products.find((p) => row.item_group_id === p.id)!;
      const variantId = new URL(row.link).searchParams.get("variant");
      const shown = resolveShownVariant(product_, variantId);
      expect(shown, `deep link must select the row's variant: ${row.link}`).not.toBeNull();
      expect(shown!.id).toBe(variantId);

      const tags = buildMetaProductTags({
        productId: product_.id,
        sku: shown!.sku,
        price: shown!.discounted_price ?? shown!.price,
        inStock: Boolean(shown && shown.stock_quantity > 0),
      });
      const ogPrice = Number(tags.find((t) => t.property === "product:price:amount")!.content);
      const rowPrice = Number((row.sale_price || row.price).split(" ")[0]);
      expect(rowPrice, `price parity for ${row.id}`).toBe(ogPrice);

      const ogAvailability = tags.find((t) => t.property === "product:availability")!.content;
      expect(row.availability, `availability parity for ${row.id}`).toBe(
        ogAvailability === "in stock" ? "in_stock" : "out_of_stock"
      );

      // Item group parity (OG item_group_id == feed item_group_id).
      expect(row.item_group_id).toBe(tags.find((t) => t.property === "product:item_group_id")!.content);
    }
  });

  it("documented parity gap, pinned: null-SKU row id = variant.id while OG retailer_item_id = productId", () => {
    const skuLess = product({
      ...gayo,
      product_variants: [variant({ id: "v-uuid-1", sku: null })],
    });
    const row = buildCatalogRow(skuLess, skuLess.product_variants[0], SITE);
    const shown = resolveShownVariant(skuLess, "v-uuid-1");
    const tags = buildMetaProductTags({
      productId: skuLess.id,
      sku: shown?.sku ?? null,
      price: shown?.discounted_price ?? shown?.price ?? 0,
      inStock: Boolean(shown && shown.stock_quantity > 0),
    });
    expect(row.id).toBe("v-uuid-1");
    expect(tags.find((t) => t.property === "product:retailer_item_id")!.content).toBe("p-gayo");
    // Feed stays MORE precise than OG (variant.id), never less.
  });
});
