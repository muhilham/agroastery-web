/**
 * Issue #235 — 5050 PDP intent-copy SEO regression tests.
 *
 * Fixture mirrors the LIVE product shape verified via Supabase REST + curl on
 * agroastery.com (Oct 2026): options Size(100gram..1Kg) x Varian(Whole
 * Beans/Grind ...), kg pack Rp218.000, 100g pack Rp33.000. The pre-fix page
 * bled the min-variant price ("... — Rp 29.370") into every meta description
 * and kept FAQs in JSON-LD only (no visible parity). These assert:
 *   1. meta description <=160 chars, kg anchor, no stray min-variant fragment
 *   2. FAQPage mainEntity contains >=2 intent questions
 *   3. visible DOM FAQ === JSON-LD questions exactly (Google parity rule)
 *   4. PDP body links /start/blend-50-50 (previously QR-only reachability)
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";

const mockProduct = {
  id: "prod-5050-live",
  slug: "biji-kopi-blend-5050-kopi-susu-ekonomis",
  name: "Biji Kopi Blend 50/50 Kopi Susu Ekonomis",
  description:
    "<p>Di rekomendasikan untuk menu es kopi susu aren (atau pemanis lainnya) dengan 50% Arabica dan 50% Robusta dengan rasa yang pas dan budget ekonomis.</p>",
  short_description: null,
  is_active: true,
  created_at: "2026-01-01",
  product_images: [{ id: "i1", url: "https://cdn.agroastery.com/produk/kopi-susu-50-50/1.png" }],
  product_categories: [{ id: "c1", name: "Biji Kopi", slug: "biji-kopi" }],
  product_options: [
    {
      id: "o-size",
      name: "Size",
      display_order: 0,
      product_option_values: [
        { id: "s100", value: "100gram", display_order: 0 },
        { id: "s1kg", value: "1Kg", display_order: 3 },
      ],
    },
    {
      id: "o-var",
      name: "Varian",
      display_order: 1,
      product_option_values: [
        { id: "v-beans", value: "Whole Beans", display_order: 0 },
        { id: "v-fine", value: "Grind Fine", display_order: 1 },
        { id: "v-med", value: "Grind Medium", display_order: 2 },
      ],
    },
  ],
  product_variants: [
    { id: "v100-beans", sku: "PJ-100-B", name: "100gram/Whole Beans", price: 33000, discounted_price: undefined, compare_at_price: null, stock_quantity: 997, is_active: true, images: [], weight_grams: 100, ship_weight_grams: 120, display_order: 0, product_variant_option_values: [{ option_value_id: "s100" }, { option_value_id: "v-beans" }] },
    { id: "v1kg-beans", sku: "PJ-1KG-B", name: "1Kg/Whole Beans", price: 218000, discounted_price: undefined, compare_at_price: null, stock_quantity: 918, is_active: true, images: [], weight_grams: 1000, ship_weight_grams: 1050, display_order: 1, product_variant_option_values: [{ option_value_id: "s1kg" }, { option_value_id: "v-beans" }] },
    { id: "v1kg-med", sku: "PJ-1KG-M", name: "1Kg/Grind Medium", price: 219000, discounted_price: undefined, compare_at_price: null, stock_quantity: 999, is_active: true, images: [], weight_grams: 1000, ship_weight_grams: 1050, display_order: 2, product_variant_option_values: [{ option_value_id: "s1kg" }, { option_value_id: "v-med" }] },
  ],
  product_faqs: [],
};

vi.mock("@/lib/supabase/queries/products", () => ({
  getProductBySlug: vi.fn(async () => mockProduct),
  getAggregateSoldCount: vi.fn(async () => null),
  getProductRoastInfo: vi.fn(async () => null),
}));
vi.mock("@/lib/hooks/useCart", () => ({ useCart: () => ({ addToCart: vi.fn() }) }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...((await importOriginal()) as object),
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/product/x",
}));

import { getProductBySlug, getProductRoastInfo } from "@/lib/supabase/queries/products";
import ProductPage, { generateMetadata } from "@/app/(root)/product/[slug]/page";

async function renderPage(slug: string = mockProduct.slug): Promise<string> {
  const el = await ProductPage({
    params: Promise.resolve({ slug }),
    searchParams: Promise.resolve({}),
  } as never);
  return renderToStaticMarkup(el as React.ReactElement);
}

function ldBlocks(html: string): any[] {
  const m = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g) ?? [];
  return m.map((s) => JSON.parse(s.replace(/<\/?script[^>]*>/g, "")));
}

describe("5050 PDP — meta description price anchor (issue #235)", () => {
  beforeEach(() => {
    vi.mocked(getProductBySlug).mockResolvedValue(mockProduct as never);
  });

  it("leads with the use-case copy, anchors on the kg pack rate, <=160 chars", async () => {
    const meta = await generateMetadata({ params: Promise.resolve({ slug: "d-desc" }) } as never);
    const desc = String(meta?.description ?? "");
    expect(desc.length).toBeLessThanOrEqual(160);
    expect(desc).toContain("es kopi susu");
    expect(desc).toContain("218.000"); // Rp218.000/kg — the real purchasable kg pack
    expect(desc).toContain("/kg");
    // the pre-fix bleed: min-variant 100g price appended as " — Rp 29.370"-style fragment
    expect(desc).not.toMatch(/— Rp\s?33\.000$/);
    expect(desc).not.toMatch(/— Rp\s?33\.000\b/);
  });

  it("falls back to largest-pack copy without inventing a /kg rate", async () => {
    const noKg = structuredClone(mockProduct);
    noKg.product_variants = noKg.product_variants.filter((v: any) => v.price < 200000);
    vi.mocked(getProductBySlug).mockResolvedValue(noKg as never);
    const meta = await generateMetadata({ params: Promise.resolve({ slug: "d-pack" }) } as never);
    const desc = String(meta?.description ?? "");
    expect(desc).toContain("33.000");
    expect(desc).not.toContain("/kg");
  });
});

describe("5050 PDP — FAQ intent copy + visible/JSON-LD parity", () => {
  beforeEach(() => {
    vi.mocked(getProductBySlug).mockResolvedValue(mockProduct as never);
  });

  it("FAQPage mainEntity carries the intent questions", async () => {
    const html = await renderPage("faq-jsonld");
    const faq = ldBlocks(html).find((j) => j["@type"] === "FAQPage");
    const questions: string[] = faq.mainEntity.map((q: any) => q.name);
    expect(questions).toContain("Kopi apa yang cocok untuk es kopi susu ekonomis?");
    expect(questions).toContain("Arabica atau robusta untuk menu susu?");
    expect(questions).toContain(
      "Berapa harga biji kopi Blend 50/50 Kopi Susu Ekonomis per kilo?"
    );
    expect(questions.length).toBeGreaterThanOrEqual(4);
  });

  it("visible DOM FAQ questions match the JSON-LD exactly (parity rule)", async () => {
    const html = await renderPage("faq-parity");
    const faq = ldBlocks(html).find((j) => j["@type"] === "FAQPage");
    const ldQuestions: string[] = faq.mainEntity.map((q: any) => q.name);
    const dom = new JSDOMWrapper(html);
    const visibleQuestions = dom.getDtTexts();
    expect(visibleQuestions.length).toBeGreaterThan(0);
    expect(visibleQuestions).toEqual(ldQuestions);
  });

  it("answers the price question with the kg pack rate, not the 100g price", async () => {
    const html = await renderPage("faq-price");
    const faq = ldBlocks(html).find((j) => j["@type"] === "FAQPage");
    const priceFaq = faq.mainEntity.find((q: any) => /per kilo/.test(q.name));
    expect(priceFaq.acceptedAnswer.text).toContain("218.000");
    expect(priceFaq.acceptedAnswer.text).not.toContain("33.000");
  });
});

describe("5050 PDP — brew guide link", () => {
  beforeEach(() => {
    vi.mocked(getProductBySlug).mockResolvedValue(mockProduct as never);
  });

  it("body links /start/blend-50-50 (the conversion asset was QR-only)", async () => {
    const html = await renderPage("guide-link");
    expect(html).toContain('href="/start/blend-50-50"');
    expect(html).toContain("Resep resmi");
  });

  it("other products do NOT get the 5050 guide link", async () => {
    const other = structuredClone(mockProduct);
    other.slug = "arabica-gayo-wine";
    other.name = "Arabica Gayo Wine";
    vi.mocked(getProductBySlug).mockResolvedValue(other as never);
    const html = await renderPage("arabica-gayo-wine");
    expect(html).not.toContain('href="/start/blend-50-50"');
  });
});

// P-B (review pass 6, #259): the RSC wiring — same_day product → await
// getShopSettings() → pdpSameDayPromise(await …, wibNow()) → banner chip —
// had zero biting tests: removing the predicate, the await, or wibNow() all
// stayed green. This pins the resolved promise TEXT in the rendered HTML
// under a frozen clock: Monday 10:00 WIB inside staffed hours + before the
// env cutoff → the dispatch-now promise; the standard-window same fixture →
// no promise at all. getShopSettings is NOT mocked — the real read's error
// ladder falls back to DEFAULT_SHOP_SETTINGS (Mon–Sat 09:00–18:00), the same
// behavior route tests already run on.
describe("product PDP — same_day banner promise RSC wiring (issue #258 P-B)", () => {
  const rtdFixture = {
    ...structuredClone(mockProduct),
    slug: "kopi-susu-wired",
    name: "KOPI SUSU BLEND 50/50 AGROASTERY",
    unit: "ml",
    delivery_window: "same_day",
    description: "<p>Kopi Susu siap minum — blend arabica dan robusta dengan susu.</p>",
    product_options: [
      {
        id: "o-size",
        name: "Size",
        display_order: 0,
        product_option_values: [
          { id: "s500", value: "500 ml", display_order: 0 },
          { id: "s1000", value: "1000 ml", display_order: 1 },
        ],
      },
    ],
    product_variants: [
      { id: "vw1", sku: "KS-500", name: "500 ml", price: 60000, discounted_price: undefined, compare_at_price: null, stock_quantity: 10, is_active: true, images: [], weight_grams: 500, ship_weight_grams: 550, display_order: 0, product_variant_option_values: [{ option_value_id: "s500" }] },
      { id: "vw2", sku: "KS-1L", name: "1000 ml", price: 110000, discounted_price: undefined, compare_at_price: null, stock_quantity: 10, is_active: true, images: [], weight_grams: 1000, ship_weight_grams: 1050, display_order: 1, product_variant_option_values: [{ option_value_id: "s1000" }] },
    ],
  };

  // G1 (review pass 7, #259): freeze UTC-expressed instants — a host-local
  // Date reads as 17:00 WIB on a UTC runner (GitHub CI) and the suite goes
  // red for a non-code reason. Date.UTC(2026,11,21,3) === Monday 10:00 WIB
  // on every host.
  const MON_10_WIB = new Date(Date.UTC(2026, 11, 21, 3, 0, 0)); // Mon 10:00 WIB
  // G3 (review pass 7, #259): the eligible-instant assertion alone is
  // byte-identical to the pre-fix hardcoded banner — re-hardcoding
  // sameDayPromise would pass. Thu 20:48 WIB (the issue's own live repro)
  // must render the DEFERRED text instead.
  const THU_2048_WIB = new Date(Date.UTC(2026, 11, 24, 13, 48, 0)); // Thu 20:48 WIB

  it("same_day product renders the resolved dispatch-now promise in the HTML", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(MON_10_WIB);
      vi.mocked(getProductBySlug).mockResolvedValue(rtdFixture as never);
      const html = await renderPage("kopi-susu-wired");
      expect(html).toContain("Harus tiba hari ini");
      expect(html).toContain("pesan sebelum 16:00 WIB");
    } finally {
      vi.useRealTimers();
    }
  });

  it("same_day product past close renders the DEFERRED promise, not the hardcoded banner (G3)", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(THU_2048_WIB); // Thu 20:48 WIB — the issue's live repro instant
      vi.mocked(getProductBySlug).mockResolvedValue(rtdFixture as never);
      const html = await renderPage("kopi-susu-wired");
      expect(html).not.toContain("Harus tiba hari ini");
      expect(html).toContain("Pesan kapan saja");
      expect(html).toContain("Dikirim besok pagi");
    } finally {
      vi.useRealTimers();
    }
  });

  it("a standard-window product renders NO promise (the wiring is gated)", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(MON_10_WIB);
      const standard = { ...rtdFixture, delivery_window: "standard" };
      vi.mocked(getProductBySlug).mockResolvedValue(standard as never);
      const html = await renderPage("kopi-susu-wired");
      expect(html).not.toContain("Harus tiba hari ini");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("PDP roast-freshness wiring (issue #220)", () => {
  it("renders the freshness card when the RPC returns a complete row", async () => {
    vi.mocked(getProductRoastInfo).mockResolvedValue({
      kind: "complete",
      roast_day: "2026-12-10",
      age_days: 15,
      bean_count: 1,
      missing: null,
    } as never);
    const html = await renderPage("roast-wired");
    expect(html).toContain("Di-roast 10 Desember 2026");
    expect(html).toContain("Hari ke-15 sejak roast");
    expect(html).toContain("Cek roast age");
    expect(html).toContain(encodeURIComponent("KOPI SUSU BLEND 50/50 AGROASTERY"));
  });

  it("renders NO freshness card when the RPC returns null (failed fetch / non-coffee)", async () => {
    vi.mocked(getProductRoastInfo).mockResolvedValue(null as never);
    const html = await renderPage("roast-null");
    expect(html).not.toContain("roast-freshness");
    expect(html).not.toContain("Cek roast age");
  });

  it("renders the pending line for an incomplete row, never a date", async () => {
    vi.mocked(getProductRoastInfo).mockResolvedValue({
      kind: "incomplete",
      roast_day: null,
      age_days: null,
      bean_count: 2,
      missing: ["Espresso - Gayo"],
    } as never);
    const html = await renderPage("roast-incomplete");
    expect(html).toContain("Batch sedang disiapkan - tanggal roast menyusul");
    expect(html).not.toContain("Hari ke-");
  });
});

/** Minimal dt collector: the PDP FAQ renders <dl><dt>question</dt>...</dl>. */
class JSDOMWrapper {
  private dts: string[];
  constructor(html: string) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    this.dts = [...doc.querySelectorAll("dl dt")].map((el) => el.textContent ?? "");
  }
  getDtTexts(): string[] {
    return this.dts;
  }
}
