/**
 * Issue #235 — intent FAQ builder unit tests (pure, no rendering).
 * Fixtures mirror the LIVE 5050 product shape (verified via Supabase REST
 * 2026-10-24): options "Size" (100gram/200gram/500gram/1Kg) x "Varian"
 * (Whole Beans/Grind Fine/Grind Medium/Grind Coarse), kg pack 218.000.
 */
import { describe, it, expect, vi } from "vitest";
import {
  purchasablePackPrices,
  priceAnchor,
  productFaqs,
  milkMenuMatch,
  idr,
} from "./productFaq";

const SIZE_OPT = {
  id: "o-size",
  name: "Size",
  product_option_values: [
    { id: "s100", value: "100gram" },
    { id: "s200", value: "200gram" },
    { id: "s500", value: "500gram" },
    { id: "s1kg", value: "1Kg" },
  ],
};
const VAR_OPT = {
  id: "o-var",
  name: "Varian",
  product_option_values: [
    { id: "v-beans", value: "Whole Beans" },
    { id: "v-fine", value: "Grind Fine" },
    { id: "v-med", value: "Grind Medium" },
    { id: "v-coarse", value: "Grind Coarse" },
  ],
};

function variant(sizeId: string, varId: string, price: number, stock = 10) {
  return {
    id: `${sizeId}-${varId}`,
    price,
    stock_quantity: stock,
    is_active: true,
    product_variant_option_values: [{ option_value_id: sizeId }, { option_value_id: varId }],
  };
}

const live5050 = {
  name: "Biji Kopi Blend 50/50 Kopi Susu Ekonomis",
  description:
    "<p>Di rekomendasikan untuk menu es kopi susu aren dengan 50% Arabica dan 50% Robusta.</p>",
  product_options: [SIZE_OPT, VAR_OPT],
  product_variants: [
    variant("s100", "v-beans", 33000),
    variant("s100", "v-fine", 33500),
    variant("s200", "v-beans", 55000),
    variant("s500", "v-beans", 120000),
    variant("s1kg", "v-beans", 218000),
    variant("s1kg", "v-med", 219000),
  ],
};

describe("purchasablePackPrices — live 5050 shape", () => {
  it("maps grams -> cheapest Whole Beans price per size", () => {
    const packs = purchasablePackPrices(live5050);
    expect(packs.get(100)).toBe(33000); // not 33500 — ground surcharge ignored
    expect(packs.get(500)).toBe(120000);
    expect(packs.get(1000)).toBe(218000);
  });

  it("drops sizes with zero stock (FAQ must not advertise unbuyable prices)", () => {
    const noKg = {
      ...live5050,
      product_variants: live5050.product_variants.map((v) =>
        v.product_variant_option_values?.some((l) => l.option_value_id === "s1kg")
          ? { ...v, stock_quantity: 0 }
          : v
      ),
    };
    expect(purchasablePackPrices(noKg).has(1000)).toBe(false);
  });

  it("uses discounted_price when present", () => {
    const discounted = {
      ...live5050,
      product_variants: live5050.product_variants.map((v) =>
        v.product_variant_option_values?.some((l) => l.option_value_id === "s1kg") &&
        v.product_variant_option_values?.some((l) => l.option_value_id === "v-beans")
          ? { ...v, discounted_price: 191350 }
          : v
      ),
    };
    expect(purchasablePackPrices(discounted).get(1000)).toBe(191350);
  });
});

describe("priceAnchor", () => {
  it("prefers the real 1 kg pack over anything extrapolated", () => {
    const anchor = priceAnchor(purchasablePackPrices(live5050));
    expect(anchor).toEqual({ kind: "kg", price: 218000 });
  });

  it("falls back to the largest purchasable pack (never a per-kg invention)", () => {
    const packs = purchasablePackPrices({
      ...live5050,
      product_variants: live5050.product_variants.filter(
        (v) => !v.product_variant_option_values?.some((l) => l.option_value_id === "s1kg")
      ),
    });
    expect(priceAnchor(packs)).toEqual({ kind: "pack", grams: 500, price: 120000 });
  });

  it("returns null with no sized packs at all", () => {
    expect(priceAnchor(new Map())).toBeNull();
  });
});

describe("productFaqs", () => {
  it("starts with the intent questions for milk-menu blends", () => {
    const qs = productFaqs(live5050).map((f) => f.question);
    expect(qs[0]).toBe("Kopi apa yang cocok untuk es kopi susu ekonomis?");
    expect(qs).toContain("Arabica atau robusta untuk menu susu?");
    expect(qs).toContain(
      "Berapa harga biji kopi Blend 50/50 Kopi Susu Ekonomis per kilo?"
    );
  });

  it("kg price question quotes the live purchasable kg pack", () => {
    const faq = productFaqs(live5050).find((f) => /per kilo\?$/.test(f.question));
    expect(faq?.answer).toContain(idr(218000)); // Rp218.000
    expect(faq?.answer).not.toContain(idr(33000)); // never the 100g price
  });

  it("pack-price question replaces the per-kilo claim when no kg pack is buyable", () => {
    const noKg = {
      ...live5050,
      product_variants: live5050.product_variants.filter(
        (v) => !v.product_variant_option_values?.some((l) => l.option_value_id === "s1kg")
      ),
    };
    const qs = productFaqs(noKg).map((f) => f.question);
    expect(qs.some((q) => /per kilo\?$/.test(q))).toBe(false);
    expect(qs).toContain("Berapa harga Biji Kopi Blend 50/50 Kopi Susu Ekonomis?");
  });

  // "mulai" (starting at) must quote the CHEAPEST purchasable pack — the
  // original code paired "mulai" with the LARGEST pack's price, stating a
  // false price floor (Rp120.000 for a product buyable at Rp33.000) that
  // AI engines then quote verbatim.
  it("no-kg pack price answer quotes 'mulai' from the cheapest pack", () => {
    const noKg = {
      ...live5050,
      product_variants: live5050.product_variants.filter(
        (v) => !v.product_variant_option_values?.some((l) => l.option_value_id === "s1kg")
      ),
    };
    const faq = productFaqs(noKg).find((f) => f.question === "Berapa harga Biji Kopi Blend 50/50 Kopi Susu Ekonomis?");
    expect(faq?.answer).toContain(`mulai ${idr(33000)}`);
    expect(faq?.answer).toContain("pack 100 gram");
    // the 500g anchor price may still be named, but never as the "mulai" floor
    expect(faq?.answer).toContain(`Pack terbesar 500 gram ${idr(120000)}`);
    expect(faq?.answer).not.toMatch(/mulai Rp120\.000|mulai .*untuk pack terbesar/);
  });

  it("single-size product: no 'compare other pack size' advice (only one exists)", () => {
    const onePack = {
      name: "Biji Kopi Single Gayo",
      description: "<p>single origin arabica</p>",
      product_options: [SIZE_OPT],
      product_variants: [variant("s200", "v-beans", 55000)],
    };
    const faq = productFaqs(onePack).find((f) => /^Berapa harga /.test(f.question));
    expect(faq?.answer).toBe(
      `Biji Kopi Single Gayo dijual mulai ${idr(55000)} untuk pack 200 gram.`
    );
  });

  // Non-bean products (live catalog has merch, Waterworks additives, liquid
  // espresso, bundles) must not receive bean-only claims.
  it("merch product gets no gram-per-porsi or resting-period claim", () => {
    const merch = {
      name: "AGR Oversize Official Merch",
      description:
        "<p>Material FORMLOCK — teknologi material terbaru dari NO VOID MINDS yang dirancang untuk elevate penampilan.</p>",
      product_options: null,
      product_variants: [{ price: 172883, stock_quantity: 5, is_active: true, product_variant_option_values: null }],
    };
    const qs = productFaqs(merch).map((f) => f.question);
    expect(qs.some((q) => /gram per porsi/.test(q))).toBe(false);
    expect(qs.some((q) => /resting period/.test(q))).toBe(false);
    // shop-level operational fact still fine
    expect(qs).toContain("Apakah AGR Oversize Official Merch dikirim ke luar kota?");
  });

  it("Waterworks additive with coffee words in copy still gets no bean claims", () => {
    const waterworks = {
      name: "AGR WATERWORKS - Acidity",
      description:
        "<p>Meningkatkan keasaman yang segar pada kopi. Diformulasikan untuk kopi susu arabica roast lembut.</p>",
      product_options: null,
      product_variants: [{ price: 44500, stock_quantity: 5, is_active: true, product_variant_option_values: null }],
    };
    const qs = productFaqs(waterworks).map((f) => f.question);
    expect(qs.some((q) => /gram per porsi/.test(q))).toBe(false);
    expect(qs.some((q) => /resting period/.test(q))).toBe(false);
  });

  it("bean products DO keep gram-per-porsi + resting claims", () => {
    const qs = productFaqs(live5050).map((f) => f.question);
    expect(qs).toContain("Berapa gram per porsi Biji Kopi Blend 50/50 Kopi Susu Ekonomis?");
    expect(qs).toContain("Berapa lama resting period Biji Kopi Blend 50/50 Kopi Susu Ekonomis?");
  });

  it("quotes the blend ratio from the product, not from hardcode (sibling blends stay true)", () => {
    const blend2080 = {
      ...live5050,
      name: "Biji Kopi Blend 20/80 Kopi Susu",
      description: "<p>20% Arabica dan 80% Robusta untuk menu kopi susu.</p>",
    };
    const first = productFaqs(blend2080)[0];
    expect(first.answer).toContain("blend 20% Arabica dan 80% Robusta");
    expect(first.answer).not.toContain("50%");
  });

  it("lists grind choices from the Varian axis values", () => {
    const faq = productFaqs(live5050).find((f) => /bisa digiling/.test(f.question));
    expect(faq?.answer).toContain("Grind Fine, Grind Medium, Grind Coarse");
    expect(faq?.answer).not.toContain("Whole Beans, Grind");
  });

  it("non-milk single origin gets no milk-menu intent questions", () => {
    const filter = {
      name: "Arabica Gayo Wine",
      description: "<p>Catatan rasa anggur untuk seduh manual V60.</p>",
      product_options: [SIZE_OPT],
      product_variants: [variant("s200", "v-beans", 89000)],
    };
    const qs = productFaqs(filter).map((f) => f.question);
    expect(qs).not.toContain("Kopi apa yang cocok untuk es kopi susu ekonomis?");
    expect(qs).not.toContain("Arabica atau robusta untuk menu susu?");
    expect(qs).toContain("Apakah Arabica Gayo Wine dikirim ke luar kota?");
  });

  // Live-data regression (verified against Supabase products 2026-10-28):
  // single-species products tagged "Kopi Susu Ekonomis" must NOT be called a
  // blend or get the blend-vs-single substitution question, while ES46 (whose
  // ratio only lives in the description, "40% Arabica ... 60% Fine Robusta")
  // must quote its real 40/60 ratio.
  it("single-species kopi susu products get no false blend claim", () => {
    for (const single of [
      {
        name: "Biji Kopi Full Robusta Kopi Susu Ekonomis",
        description:
          "<p>Di rekomendasikan untuk menu es kopi susu aren dengan 100% Robusta.</p>",
      },
      {
        name: "Biji Kopi Full Arabica Kopi Susu Ekonomis",
        description:
          "<p>Di rekomendasikan untuk menu es kopi susu aren dengan 100% Arabica.</p>",
      },
    ]) {
      const qs = productFaqs({ ...single, product_options: [SIZE_OPT], product_variants: [variant("s1kg", "v-beans", 150000)] }).map((f) => f.question);
      expect(qs, single.name).not.toContain("Kopi apa yang cocok untuk es kopi susu ekonomis?");
      expect(qs, single.name).not.toContain("Arabica atau robusta untuk menu susu?");
      const joined = JSON.stringify(productFaqs({ ...single, product_options: [SIZE_OPT], product_variants: [variant("s1kg", "v-beans", 150000)] }));
      expect(joined, single.name).not.toMatch(/adalah blend/i);
    }
  });

  it("ES46 description-only ratio quotes 40/60, not a generic blend", () => {
    const es46 = {
      name: "House Blend Espresso - Arabica & Fine Robusta - ES46",
      description:
        "<p>40% Arabica Wethull - (Fullcityplus Roast)<br>60% Fine Robusta Fullwash<br>Di rekomendasikan untuk menu kopi susu aren.</p>",
      product_options: [SIZE_OPT],
      product_variants: [variant("s1kg", "v-beans", 165000)],
    };
    const first = productFaqs(es46)[0];
    expect(first.question).toBe("Kopi apa yang cocok untuk es kopi susu ekonomis?");
    expect(first.answer).toContain("blend 40% Arabica dan 60% Robusta");
  });

  it("milkMenuMatch fires only when both species are offered", () => {
    expect(milkMenuMatch({ name: "Biji Kopi Blend 50/50 Kopi Susu Ekonomis", description: "50% Arabica dan 50% Robusta" }).fires).toBe(true);
    expect(milkMenuMatch({ name: "Biji Kopi Full Arabica Kopi Susu Ekonomis", description: "100% Arabica untuk kopi susu" }).fires).toBe(false);
    expect(milkMenuMatch({ name: "Biji Kopi Full Robusta Kopi Susu Ekonomis", description: "100% Robusta kopi susu" }).fires).toBe(false);
    expect(milkMenuMatch({ name: "Arabica Gayo Wine", description: "v60 manual brew" }).fires).toBe(false);
  });

  it("answers are 1-3 sentences — quotable for AI engines", () => {
    for (const faq of productFaqs(live5050)) {
      const sentences = faq.answer.split(/[.!?]\s/).filter(Boolean).length;
      expect(sentences, faq.question).toBeLessThanOrEqual(4);
    }
  });
});

// Issue #258: the live RTD bottle page fired the bean-blend milk-menu pitch
// and promised nationwide BEAN shipping checkout refuses (same_day window =
// Instan/Same-day only). Fixture mirrors the live products row (unit='ml',
// desc contains arabica+robusta+Creamer — the Creamer word is what gated the
// gram/resting FAQs; without the type gate the two intent FAQs still fired).
describe("productFaqs — RTD bottle type gate (issue #258)", () => {
  const rtdKopiSusu = {
    name: "KOPI SUSU BLEND 50/50 AGROASTERY",
    description:
      "<p>Kopi Susu dengan blend arabica dan robusta di padukan dengan susu</p><p>takaran saji (175 gr)</p><p>• Espresso 25 gr</p><p>• Creamer 20 gr</p><p>• Milk 90 gr</p><p>• Sugar 10 gr</p><p>• Water 30 gr</p>",
    unit: "ml",
    delivery_window: "same_day" as const,
    product_options: null,
    product_variants: [
      { id: "v500", price: 60000, stock_quantity: 10, is_active: true, product_variant_option_values: null },
      { id: "v1l", price: 110000, stock_quantity: 10, is_active: true, product_variant_option_values: null },
    ],
  };

  it("gets NO bean-framed milk-menu questions", () => {
    const qs = productFaqs(rtdKopiSusu).map((f) => f.question);
    expect(qs).not.toContain("Kopi apa yang cocok untuk es kopi susu ekonomis?");
    expect(qs).not.toContain("Arabica atau robusta untuk menu susu?");
  });

  it("shipping answer never promises nationwide bean delivery", () => {
    const faqs = productFaqs(rtdKopiSusu);
    const ship = faqs.find((f) => /dikirim ke luar kota/.test(f.question));
    expect(ship).toBeDefined();
    expect(ship!.answer).not.toContain("biji kopi");
    expect(ship!.answer).not.toContain("seluruh Indonesia");
    // truth = checkout's own restricted-window wording
    expect(ship!.answer).toMatch(/Instan\/Same-day/);
    expect(ship!.answer).toMatch(/Ambil Sendiri/);
  });

  // A5 (review pass 6, #259): this fixture keeps "Creamer" — the deny-list
  // token alone passes it even pre-R1. It pins the deny-list coupling, not
  // the beanTruth gate; the ESPRESSO PEKAT pin below is the biting one.
  it("RTD fixture renders NO bean-only claims (gram/resting) — Creamer deny-list", () => {
    const qs = productFaqs(rtdKopiSusu).map((f) => f.question);
    expect(qs.some((q) => /gram per porsi/.test(q))).toBe(false);
    expect(qs.some((q) => /resting period/.test(q))).toBe(false);
  });

  it("bean products WITHOUT unit keep the nationwide shipping answer byte-for-byte", () => {
    const ship = productFaqs(live5050).find((f) => /dikirim ke luar kota/.test(f.question));
    expect(ship?.answer).toBe(
      "Ya, Agroastery mengirim biji kopi ke seluruh Indonesia lewat kurir yang tersedia di checkout. Pesanan mulai diproses setelah pembayaran berhasil."
    );
  });

  // Review-pass MED: the bean wording was the shipping DEFAULT — every
  // non-RTD product (merch tumblers, drippers: unit 'pcs') claimed
  // "biji kopi" on its PDP, reproduced verbatim by AI engines. Non-RTD
  // non-bean products get an object-free nationwide answer instead.
  it("merch PDPs never claim 'biji kopi' — neutral nationwide answer", () => {
    const merchFixture = {
      name: "AGR OVERSIZE OFFICIAL MERCH",
      description: "<p>Kaos oversized cotton combed 24s, sablon plastisol.</p>",
      product_options: null,
      product_variants: [
        { id: "m1", price: 150000, stock_quantity: 10, is_active: true, product_variant_option_values: null },
      ],
    };
    const ship = productFaqs(merchFixture).find((f) => /dikirim ke luar kota/.test(f.question));
    expect(ship).toBeDefined();
    expect(ship!.answer).not.toContain("biji kopi");
    expect(ship!.answer).toContain("seluruh Indonesia");
    expect(ship!.answer).toContain("kurir pilihan di checkout");
  });

  // M-B (review pass 6, #259): the reverse leak — 4 ACTIVE kg SKUs carry
  // deny-list tokens in copy ("mesin espresso" in Gayo/Kintamani Full
  // Arabica descriptions, "Kertas Kerja" in two names). Copy-grep alone
  // would silently strip the true biji-kopi shipping answer from them.
  // Data axis (unit kg) asserts bean-ness over the copy grep.
  it("unit=kg bean with deny-list tokens in copy KEEPS the biji-kopi shipping answer", () => {
    const kgDenyList = {
      name: "Full Arabica Kertas Kerja Gayo",
      description: "<p>Digiling segar dengan mesin espresso di roastery — biji kopi arabica Gayo.</p>",
      unit: "kg",
      delivery_window: "standard" as const,
      product_options: null,
      product_variants: [
        { id: "kg1", price: 275000, stock_quantity: 10, is_active: true, product_variant_option_values: null },
      ],
    };
    const ship = productFaqs(kgDenyList).find((f) => /dikirim ke luar kota/.test(f.question));
    expect(ship!.answer).toContain("biji kopi");
    expect(ship!.answer).toContain("seluruh Indonesia");
  });

  // F-A (#259 must-fix): the two axes are independent — an ml+STANDARD
  // liquid (live inactive SKU espresso-arabica-kintamani-1000ml) ships
  // nationwide, so the old `unit==='ml' || window` collapse promised a
  // restriction the backend does not enforce. Same defect class as the
  // issue, mirrored: page refuses a delivery checkout honors.
  it("ml+standard liquid ships nationwide — NO Instan/Same-day restriction claim", () => {
    const liquidStandard = {
      name: "ESPRESSO ARABICA KINTAMANI 1000ml",
      description: "<p>Espresso liquid arabica Kintamani, botol 1000ml.</p>",
      unit: "ml",
      delivery_window: "standard" as const,
      product_options: null,
      product_variants: [
        { id: "e1", price: 185000, stock_quantity: 10, is_active: true, product_variant_option_values: null },
      ],
    };
    const ship = productFaqs(liquidStandard).find((f) => /dikirim ke luar kota/.test(f.question));
    expect(ship).toBeDefined();
    expect(ship!.answer).not.toContain("Instan/Same-day");
    expect(ship!.answer).not.toContain("Ambil Sendiri");
    expect(ship!.answer).toContain("seluruh Indonesia");
  });

  it("bean pack with a same_day window IS zone-restricted (window axis works on non-liquids too)", () => {
    const beanSameDay = {
      name: "Biji Kopi Gayo Wine Process",
      description: "<p>Biji kopi arabica Gayo wine process, sangrai medium.</p>",
      unit: "gr",
      delivery_window: "same_day" as const,
      product_options: null,
      product_variants: [
        { id: "g1", price: 145000, stock_quantity: 10, is_active: true, product_variant_option_values: null },
      ],
    };
    const ship = productFaqs(beanSameDay).find((f) => /dikirim ke luar kota/.test(f.question));
    expect(ship!.answer).toContain("Instan/Same-day");
    // M-A (review pass 6, #259): no unqualified "Ya" to an out-of-zone buyer,
    // no map-pin/checkout instruction, no 16:00/18:00 conflation — the
    // answer states the refusal ("belum bisa dikirim") AND the deferral.
    expect(ship!.answer).toContain("Di dalam area layanan Instan/Same-day, ya");
    expect(ship!.answer).toContain("Di luar area itu, produk ini belum bisa dikirim");
    expect(ship!.answer).toContain("pagi hari kerja berikutnya");
    expect(ship!.answer).not.toContain("ditandai di peta");
  });

});

// F-B (#259 must-pin): with the type gate alone the RTD page renders exactly
// ONE FAQ — FAQPage structured data requires >= 2 questions, so the fix as
// first cut silently zeroed the #235 intent value and left a broken-looking
// accordion. Two backend-derived defaults restore the list (price list from
// live variant data + the same-day RULE in prose, no clock/env hardcode
// beyond the cutoff label checkout itself reads).
describe("productFaqs — RTD default FAQs keep FAQPage eligible (issue #258 F-B)", () => {
  const rtdWithSizes = {
    name: "KOPI SUSU BLEND 50/50 AGROASTERY",
    description:
      "<p>Kopi Susu dengan blend arabica dan robusta dipadukan dengan susu</p><p>takaran saji (175 gr)</p><p>• Creamer 20 gr</p>",
    unit: "ml",
    delivery_window: "same_day" as const,
    product_options: [
      {
        id: "o-size",
        name: "Size",
        product_option_values: [
          { id: "s1000", value: "1000 ml" },
          { id: "s500", value: "500 ml" },
        ],
      },
    ],
    product_variants: [
      { id: "v1", price: 60000, discounted_price: 55000, stock_quantity: 10, is_active: true, product_variant_option_values: [{ option_value_id: "s500" }] },
      { id: "v2", price: 110000, discounted_price: 97900, stock_quantity: 10, is_active: true, product_variant_option_values: [{ option_value_id: "s1000" }] },
    ],
  };

  it("RTD bottle renders >= 2 FAQs — FAQPage structured data stays eligible", () => {
    expect(productFaqs(rtdWithSizes).length).toBeGreaterThanOrEqual(2);
  });

  it("price FAQ lists BASE prices from live variant data, ascending, no promo arithmetic", () => {
    const price = productFaqs(rtdWithSizes).find((f) => /Berapa harga/.test(f.question));
    expect(price).toBeDefined();
    expect(price!.answer).toContain("500 ml Rp60.000");
    expect(price!.answer).toContain("1000 ml Rp110.000");
    expect(price!.answer).not.toContain("97.900");
  });

  it("availability FAQ states the RULE (cutoff + staffed hours + next-morning), never a clock read", () => {
    const avail = productFaqs(rtdWithSizes).find((f) => /bisa dikirim hari ini/.test(f.question));
    expect(avail).toBeDefined();
    expect(avail!.answer).toContain("sebelum pukul 16:00 WIB");
    expect(avail!.answer).toContain("hari dan jam operasional");
    expect(avail!.answer).toContain("pagi hari kerja berikutnya");
  });

  // P-A (review pass 6, #259): the availability FAQ's cutoff label reads the
  // SAME env checkout reads — stubbing it must re-label the answer, so a
  // hardcoded 16:00 in productFaq cannot hide behind green tests.
  it("availability FAQ cutoff label follows the SAMEDAY_CUTOFF_* env", () => {
    vi.stubEnv("SAMEDAY_CUTOFF_HOUR", "15");
    vi.stubEnv("SAMEDAY_CUTOFF_MINUTE", "30");
    try {
      const avail = productFaqs(rtdWithSizes).find((f) => /bisa dikirim hari ini/.test(f.question));
      expect(avail!.answer).toContain("sebelum pukul 15:30 WIB");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("no availability FAQ on an ml+standard liquid (the rule would be false)", () => {
    const liquidStandard = {
      ...rtdWithSizes,
      name: "ESPRESSO ARABICA KINTAMANI 1000ml",
      delivery_window: "standard" as const,
    };
    expect(productFaqs(liquidStandard).some((f) => /bisa dikirim hari ini/.test(f.question))).toBe(false);
  });

  // G2 (review pass 7, #259): the `anchor && !liquid` gate had zero biting
  // tests (dropping it stayed green). A liquid with a gram-labelled size
  // option would co-fire the gram-anchor "per kilo" FAQ and the liquid price
  // FAQ with identical questions — duplicate React keys / FAQPage mainEntity.
  it("liquid with a gram-labelled size option gets ONE price question, no 'per kilo' (G2)", () => {
    const liquidMixedSizes = {
      name: "KOPI SUSU PAKET HEMAT",
      description: "<p>Kopi susu siap minum, botol 500 ml dan refill 1000 gram.</p>",
      unit: "ml",
      delivery_window: "same_day" as const,
      product_options: [
        {
          id: "o-size",
          name: "Size",
          product_option_values: [
            { id: "s500ml", value: "500 ml" },
            { id: "s1000g", value: "1000 gram" },
          ],
        },
      ],
      product_variants: [
        { id: "vm1", price: 60000, stock_quantity: 10, is_active: true, product_variant_option_values: [{ option_value_id: "s500ml" }] },
        { id: "vm2", price: 90000, stock_quantity: 10, is_active: true, product_variant_option_values: [{ option_value_id: "s1000g" }] },
      ],
    };
    const qs = productFaqs(liquidMixedSizes).map((f) => f.question);
    expect(qs.filter((q) => q === "Berapa harga KOPI SUSU PAKET HEMAT?").length).toBe(1);
    expect(qs.some((q) => /per kilo/.test(q))).toBe(false);
  });

  // G4 (review pass 7, #259): the zone answer's cutoff/next-morning clauses
  // are same_day law — instant is NOT cutoff-bound and quotes an empty
  // courier set outside staffed hours (no next-morning dispatch).
  it("instant-window product gets the instant law, not the same_day cutoff/deferral clauses (G4)", () => {
    const instantFixture = {
      name: "KOPI SUSU INSTANT AREA",
      description: "<p>Kopi susu siap minum, kirim instan di area layanan.</p>",
      unit: "ml",
      delivery_window: "instant" as const,
      product_options: null,
      product_variants: [
        { id: "in1", price: 60000, stock_quantity: 10, is_active: true, product_variant_option_values: null },
      ],
    };
    const ship = productFaqs(instantFixture).find((f) => /dikirim ke luar kota/.test(f.question));
    expect(ship!.answer).toContain("Di dalam area layanan Instan, ya");
    expect(ship!.answer).not.toContain("jam cutoff");
    expect(ship!.answer).not.toContain("pagi hari kerja berikutnya");
    expect(ship!.answer).toContain("Di luar area itu, produk ini belum bisa dikirim");
  });

  // R1 (review pass 5, #259): the copy heuristics (gram-per-porsi, resting,
  // "biji kopi" object) gate on isBeansProduct's NAME/DESC grep — a liquid
  // whose copy carries bean words with no deny-list token slipped through
  // all three ("18 g biji kopi", "7-14 hari", "mengirim biji kopi...").
  // beanTruth = !liquid && isBeansProduct closes the third gate.
  it("liquid with bean-ish copy NEVER gets bean claims (gram/resting/biji-kopi)", () => {
    const liquidBeanWords = {
      name: "ESPRESSO PEKAT ARABICA ROBUSTA",
      description: "<p>Espresso pekat dari biji arabica dan robusta pilihan, siap minum.</p>",
      unit: "ml",
      delivery_window: "standard" as const,
      product_options: null,
      product_variants: [
        { id: "lq1", price: 95000, stock_quantity: 10, is_active: true, product_variant_option_values: null },
      ],
    };
    const faqs = productFaqs(liquidBeanWords);
    expect(faqs.some((f) => /gram per porsi/.test(f.question))).toBe(false);
    expect(faqs.some((f) => /resting period/.test(f.question))).toBe(false);
    const ship = faqs.find((f) => /dikirim ke luar kota/.test(f.question));
    expect(ship!.answer).not.toContain("biji kopi");
    expect(ship!.answer).toContain("seluruh Indonesia");
  });
});

// ===========================================================================
// Issue #269 (epic agr-ops#708 step 2): brew_intents dose branching.
// PARITY LAW (decision #3): NULL/unclassified and espresso-tagged products
// must render today's dose block BYTE-IDENTICAL. The expected literals below
// are duplicated from production copy ON PURPOSE — editing the builder
// strings without the spec amending the epic breaks these pins.
// ===========================================================================
describe("productFaqs — brew-intent dose branching (issue #269)", () => {
  const ESPRESSO_DOSE_ANSWER =
    "Untuk espresso, satu shot memakai 18 g biji kopi; untuk es kopi susu satu sajian sekitar 18-20 g. Satu kilogram beans menghasilkan ±50-55 sajian espresso.";
  const RATIO =
    "Untuk seduh manual, rasio yang kami ajarkan adalah 1:16 — ±15 g kopi untuk 240 ml air.";
  const NAME = "Biji Kopi Ethiopia Oromia Roasted For Filter";
  const espressoTitle = `Berapa gram per porsi ${NAME}?`;
  const filterTitle = `Berapa takaran ${NAME} untuk seduh manual?`;

  // Live fleet census (A2, prod Supabase 27 Des): bangli [150 g] ·
  // finca [75 g] · oromia/kamojang/kala-wih-ilang + 3 seduh-manual
  // [150 g, 15 g] · gayo-wine [100, 200, 500, 1000 g].
  const S75 = { id: "f75", value: "75gram" }; // live size values parse via parseSizeGrams
  const S150 = { id: "f150", value: "150gram" };
  const S15 = { id: "f15", value: "15gram" };
  const S100 = { id: "f100", value: "100gram" };
  const S200 = { id: "f200", value: "200gram" };
  const S500 = { id: "f500", value: "500gram" };
  const S1KG = { id: "fkg", value: "1Kg" };

  function filterFixture(
    sizes: { id: string; value: string }[],
    brew?: string[] | null,
    stock = 10
  ) {
    return {
      name: NAME,
      description: "<p>Single origin arabica roasted for filter brewing.</p>",
      brew_intents: brew,
      product_options: [
        { id: "o-fs", name: "Size", product_option_values: sizes },
        VAR_OPT,
      ],
      product_variants: sizes.map((s) => variant(s.id, "v-beans", 90000, stock)),
    };
  }

  const doseFaqs = (faqs: { question: string; answer: string }[]) =>
    faqs.filter((f) => /^Berapa (gram per porsi|takaran) /.test(f.question));

  // --- parity law: NULL/unclassified/either-tag renders today's strings -----
  it("untagged product renders today's dose Q+A byte-identical", () => {
    const faqs = productFaqs(filterFixture([S150]));
    const dose = doseFaqs(faqs);
    expect(dose).toEqual([{ question: espressoTitle, answer: ESPRESSO_DOSE_ANSWER }]);
  });

  it("null, [] and unknown tags are all parity-equal to untagged", () => {
    const base = productFaqs(filterFixture([S150]));
    for (const brew of [null, [], ["kopi_susu"], ["v60"]]) {
      expect(productFaqs(filterFixture([S150], brew)), JSON.stringify(brew)).toEqual(base);
    }
  });

  it("espresso-only equals today exactly (title + answer + position)", () => {
    const tagged = productFaqs(filterFixture([S150], ["espresso"]));
    expect(tagged).toEqual(productFaqs(filterFixture([S150])));
    const dose = doseFaqs(tagged);
    expect(dose).toEqual([{ question: espressoTitle, answer: ESPRESSO_DOSE_ANSWER }]);
  });

  // --- filter-only: REPLACES the espresso block ------------------------------
  it("filter-only renders the seduh-manual title and NO espresso block", () => {
    const faqs = productFaqs(filterFixture([S150], ["filter"]));
    const qs = faqs.map((f) => f.question);
    expect(qs).toContain(filterTitle);
    expect(qs).not.toContain(espressoTitle);
    expect(JSON.stringify(faqs)).not.toContain("Untuk espresso, satu shot");
    expect(doseFaqs(faqs)).toEqual([
      { question: filterTitle, answer: `${RATIO} pack 150 g ≈ 10 sajian` },
    ]);
  });

  it("filter answer is DERIVED from purchasable packs, ascending, capped at 2", () => {
    // 15 g sample pins "= 1 sajian" (exact, not ≈); 150 sorts first (ascending).
    expect(doseFaqs(productFaqs(filterFixture([S150, S15], ["filter"])))[0].answer).toBe(
      `${RATIO} pack 15 g = 1 sajian · pack 150 g ≈ 10 sajian`
    );
    // gayo-wine-like four-pack SKU: only the two SMALLEST may be named.
    const four = doseFaqs(productFaqs(filterFixture([S1KG, S500, S200, S100], ["filter"])))[0];
    expect(four.answer).toBe(`${RATIO} pack 100 g ≈ 6 sajian · pack 200 g ≈ 13 sajian`);
  });

  it("1 kg pack renders the owner-pinned conservative ≈ 65 (not 66)", () => {
    const answer = doseFaqs(productFaqs(filterFixture([S1KG], ["filter"])))[0].answer;
    expect(answer).toContain("pack 1 kg ≈ 65 sajian");
    expect(answer).not.toContain("66");
  });

  it("75 g-only SKU (live finca) fabricates no 150 g or 1 kg claim", () => {
    const answer = doseFaqs(productFaqs(filterFixture([S75], ["filter"])))[0].answer;
    expect(answer).toBe(`${RATIO} pack 75 g ≈ 5 sajian`);
    expect(answer).not.toContain("150");
    expect(answer).not.toContain("kg");
  });

  it("filter-only with zero purchasable sizes: ratio sentence alone", () => {
    const faqs = productFaqs(filterFixture([S150], ["filter"], 0));
    expect(doseFaqs(faqs)).toEqual([{ question: filterTitle, answer: RATIO }]);
  });

  // --- both tags: two blocks, distinct titles (A3) ---------------------------
  it("both tags renders TWO dose blocks with distinct titles, filter first", () => {
    const faqs = productFaqs(filterFixture([S150, S15], ["filter", "espresso"]));
    const dose = doseFaqs(faqs);
    expect(dose.length).toBe(2);
    expect(dose[0]).toEqual({
      question: filterTitle,
      answer: `${RATIO} pack 15 g = 1 sajian · pack 150 g ≈ 10 sajian`,
    });
    expect(dose[1]).toEqual({ question: espressoTitle, answer: ESPRESSO_DOSE_ANSWER });
  });

  it("tags are case-insensitive ('FILTER' behaves like 'filter')", () => {
    const qs = productFaqs(filterFixture([S150], ["FILTER"])).map((f) => f.question);
    expect(qs).toContain(filterTitle);
    expect(qs).not.toContain(espressoTitle);
  });

  it("no fixture ever serializes duplicate FAQ titles (FAQPage mainEntity guard)", () => {
    const fixtures = [
      filterFixture([S150]),
      filterFixture([S150], []),
      filterFixture([S150], ["espresso"]),
      filterFixture([S150], ["filter"]),
      filterFixture([S150, S15], ["filter", "espresso"]),
      filterFixture([S150], ["filter"], 0),
      live5050,
    ];
    for (const f of fixtures) {
      const qs = productFaqs(f).map((x) => x.question);
      expect(new Set(qs).size, f.name).toBe(qs.length);
    }
  });

  // --- the beanTruth gate stays the outer law --------------------------------
  it("filter tag never leaks dose claims onto merch or liquid PDPs", () => {
    const merch = {
      name: "AGR OVERSIZE OFFICIAL MERCH",
      description: "<p>Kaos oversized cotton combed 24s.</p>",
      brew_intents: ["filter"],
      product_options: null,
      product_variants: [
        { id: "m1", price: 150000, stock_quantity: 10, is_active: true, product_variant_option_values: null },
      ],
    };
    const merchQs = productFaqs(merch).map((f) => f.question);
    expect(merchQs.some((q) => /takaran|gram per porsi/.test(q))).toBe(false);

    const liquid = {
      name: "ESPRESSO PEKAT ARABICA ROBUSTA",
      description: "<p>Espresso pekat dari biji arabica dan robusta pilihan, siap minum.</p>",
      unit: "ml",
      brew_intents: ["filter"],
      product_options: null,
      product_variants: [
        { id: "lq1", price: 95000, stock_quantity: 10, is_active: true, product_variant_option_values: null },
      ],
    };
    const liquidQs = productFaqs(liquid).map((f) => f.question);
    expect(liquidQs.some((q) => /takaran|gram per porsi/.test(q))).toBe(false);
  });

  it("filter tag does not disturb the other bean FAQs (resting + shipping stay)", () => {
    const qs = productFaqs(filterFixture([S150], ["filter"])).map((f) => f.question);
    expect(qs).toContain(`Berapa lama resting period ${NAME}?`);
    expect(qs).toContain(`Apakah ${NAME} dikirim ke luar kota?`);
    expect(qs).toContain(`Apakah ${NAME} bisa digiling sesuai metode seduh?`);
  });
});
