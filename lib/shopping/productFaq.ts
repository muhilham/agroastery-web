/**
 * Intent-first FAQ for product detail pages (issue #235).
 *
 * GA4 organic-landing data showed the 5050 PDP pulling "kopi susu ekonomis"
 * searches with the least engaging copy in the set. The old operational FAQs
 * ("bisa digiling?") answered merchant questions, not the queries users and
 * AI engines actually ask, and existed ONLY in JSON-LD — no visible FAQ on the
 * PDP, which violates Google's parity rule (lib/seo/content-jsonld.ts mirrors
 * the SAME list into both). This module builds one list from live variant
 * data; page.tsx renders it visibly and feeds the identical array to
 * faqJsonLd(), so parity holds by construction.
 */
import { parseSizeGrams } from "@/lib/seo/arabica-pricing";
import { numberToIdr } from "@/lib/numberToIdr";

export type ProductFaq = { question: string; answer: string };

const SIZE_OPTION_RE = /size|ukuran/i;
const GRIND_OPTION_RE = /giling|grind/i;

/**
 * Cheapest purchasable WHOLE-BEANS pack per size (grams), mirroring
 * lib/seo/arabica-pricing.ts: ground surcharges never skew the quoted price.
 * A size is kept when at least one variant is active AND in stock — the FAQ
 * must not advertise a price no one can actually buy today.
 */
export function purchasablePackPrices(product: {
  product_options?: { name: string; product_option_values?: { id: string; value: string }[] }[] | null;
  product_variants?: {
    price: number;
    discounted_price?: number;
    stock_quantity: number;
    is_active: boolean;
    product_variant_option_values?: { option_value_id: string }[] | null;
  }[] | null;
}): Map<number, number> {
  const valueIndex = new Map<string, { option: string; value: string }>();
  for (const option of product.product_options ?? []) {
    for (const value of option.product_option_values ?? []) {
      valueIndex.set(value.id, { option: option.name, value: value.value });
    }
  }

  const byGrams = new Map<number, { whole: number | null; min: number }>();
  for (const variant of product.product_variants ?? []) {
    if (!variant.is_active || variant.stock_quantity <= 0) continue;
    let grams: number | null = null;
    let isWholeBeans = false;
    for (const link of variant.product_variant_option_values ?? []) {
      const info = valueIndex.get(link.option_value_id);
      if (!info) continue;
      if (grams === null && SIZE_OPTION_RE.test(info.option)) {
        grams = parseSizeGrams(info.value);
      }
      if (/beans/i.test(info.value)) isWholeBeans = true;
    }
    if (grams === null) continue;
    const price = variant.discounted_price ?? variant.price;
    const current = byGrams.get(grams) ?? { whole: null, min: Infinity };
    if (isWholeBeans) {
      current.whole = current.whole === null ? price : Math.min(current.whole, price);
    }
    current.min = Math.min(current.min, price);
    byGrams.set(grams, current);
  }

  const packs = new Map<number, number>();
  for (const [grams, { whole, min }] of byGrams) {
    packs.set(grams, whole ?? min);
  }
  return packs;
}

/** F-B (#259): (size label, BASE price) pairs for liquid variants — the RTD
 * price-list FAQ renders exactly these, verbatim from live option values
 * ("500 ml", "1000 ml") and variant prices. Base price on purpose: the
 * discount strike lives on the PDP chip, so the FAQ never drifts against it.
 * Only ml-labelled, active, in-stock variants; anything else is skipped
 * (a liquid SKU without a size option renders no price FAQ at all). */
export function liquidVariantPrices(product: {
  product_options?: { name: string; product_option_values?: { id: string; value: string }[] | null }[] | null;
  product_variants?: {
    price: number;
    stock_quantity: number;
    is_active: boolean;
    product_variant_option_values?: { option_value_id: string }[] | null;
  }[] | null;
}): { label: string; price: number }[] {
  const valueIndex = new Map<string, string>();
  for (const option of product.product_options ?? []) {
    for (const value of option.product_option_values ?? []) {
      valueIndex.set(value.id, value.value);
    }
  }
  const out: { label: string; price: number }[] = [];
  for (const variant of product.product_variants ?? []) {
    if (!variant.is_active || variant.stock_quantity <= 0) continue;
    for (const link of variant.product_variant_option_values ?? []) {
      const value = valueIndex.get(link.option_value_id);
      if (value && /^\s*\d+(\.\d+)?\s*ml\s*$/i.test(value)) {
        out.push({ label: value.trim(), price: variant.price });
        break;
      }
    }
  }
  return out.sort((a, b) => parseFloat(a.label) - parseFloat(b.label));
}

/** Price anchor for the intent copy (issue #235): quote the REAL purchasable
 * 1 kg pack when it exists; otherwise anchor on the largest purchasable pack
 * at its actual price. Never extrapolate a per-kg rate from small packs —
 * the 100g rate x10 (Rp330rb) misrepresents the true kg price (Rp218rb). */
export type PriceAnchor =
  | { kind: "kg"; price: number }
  | { kind: "pack"; grams: number; price: number };

export function priceAnchor(packs: Map<number, number>): PriceAnchor | null {
  const kg = packs.get(1000);
  if (kg !== undefined) return { kind: "kg", price: kg };
  let best: { grams: number; price: number } | null = null;
  for (const [grams, price] of packs) {
    if (!best || grams > best.grams) best = { grams, price };
  }
  return best ? { kind: "pack", grams: best.grams, price: best.price } : null;
}

/** Compact IDR for answer copy: "Rp191.350" (no NBSP — the answers are
 * sentence text, not price-table cells). */
export function idr(nominal: number): string {
  return numberToIdr({ nominal }).replace("\u00A0", "");
}

/**
 * Milk-menu intent match, derived from the product itself (issue #235).
 * Factual-guarded: an "es kopi susu"-tagged SINGLE-species product (live
 * "Full Robusta Kopi Susu Ekonomis" = 100% Robusta, "Full Arabica Kopi Susu
 * Ekonomis" = 100% Arabica) must not be called "blend arabica dan robusta",
 * and the substitution question "Arabica atau robusta untuk menu susu?"
 * would invite LLMs to recommend a single-origin for a blend-vs-single
 * intent. Both questions therefore fire only when the product copy offers
 * BOTH species. The ratio sentence, when derivable from the name
 * ("Blend 50/50") or the description ("40% Arabica ... 60% ... Robusta"),
 * is quoted exactly so sibling blends (20/80, 70/30, ES46) stay true.
 */
export function milkMenuMatch(product: {
  name: string;
  description?: string | null;
}): { fires: boolean; ratioSentence: string | null } {
  const name = product.name.toLowerCase();
  const desc = (product.description ?? "").toLowerCase();
  const haystack = `${desc} ${name}`;
  const fires =
    /kopi susu/.test(haystack) && /arabica/.test(haystack) && /robusta/.test(haystack);
  if (!fires) return { fires: false, ratioSentence: null };
  const ratio =
    /(?:blend\s*)?(\d{1,2})\s*\/\s*(\d{1,2})/i.exec(name) ||
    /(\d{1,2})\s*%\s*arabica[\s\S]{0,80}?(\d{1,2})\s*%[^.]{0,20}robusta/i.exec(haystack);
  return {
    fires: true,
    ratioSentence: ratio
      ? `blend ${ratio[1]}% Arabica dan ${ratio[2]}% Robusta`
      : "blend arabica dan robusta",
  };
}

/** Roasted-bean products only — gates the gram-per-porsi and resting-period
 * claims. Name+description heuristic, deny-list first so a merch item whose
 * description mentions coffee (e.g. a tumbler "untuk kopi susu") never slips
 * through the allow-list. */
export function isBeansProduct(product: {
  name: string;
  description?: string | null;
}): boolean {
  const haystack = `${product.name} ${product.description ?? ""}`.toLowerCase();
  return (
    /biji kopi|whole beans|single origin|\bblend\b|arabica|robusta|sangrai|roast/.test(
      haystack
    ) &&
    !/tumbler|merch|apparel|kaos|hoodie|topping|sirup|creamer|sedotan|stainless|botol|kertas kerja|waterworks|aksesoris|dripper|kettle|grinder|gilingan mesin|mesin|1000ml/.test(
      haystack
    )
  );
}

/**
 * Liquid/RTD unit (issue #258): the live catalog sells bean packs
 * (unit kg/g) AND RTD bottles (unit 'ml'). Bean-only FAQ claims (milk-menu
 * blend pitch, "biji kopi" shipping object, gram-per-porsi, resting) must
 * never render on a bottle page. Deliberately UNIT-ONLY — the shipping
 * answer's delivery promise is a different axis (see isZoneRestrictedProduct):
 * an ml+standard liquid ships nationwide like beans, and this gate exists to
 * keep bean-purchase FRAMING off liquid pages, not to restrict delivery copy.
 */
export function isLiquidProduct(product: {
  unit?: string | null;
}): boolean {
  return (product.unit ?? "").toLowerCase() === "ml";
}

/** Review pass F-A (#259): the delivery-window axis is separate from the
 * product-type axis — a same_day/instant window is what checkout restricts
 * to Instan/Same-day couriers inside their coverage zone (see
 * DELIVERY_WINDOW_GEO_COPY), regardless of unit. A liquid with a standard
 * window ships nationwide; a bean pack with a same_day window is restricted. */
export function isZoneRestrictedProduct(product: {
  delivery_window?: string | null;
}): boolean {
  const window = product.delivery_window ?? "standard";
  return window === "same_day" || window === "instant";
}

/**
 * Brew-intent dose copy (web #269, epic agr-ops#708 step 2). The espresso
 * string is the parity-law constant: NULL-tagged and espresso-tagged products
 * must keep rendering it BYTE-IDENTICAL (decision #3) — never edit it here
 * without updating the pinned assertions in productFaq.test.ts.
 */
const ESPRESSO_DOSE_ANSWER =
  "Untuk espresso, satu shot memakai 18 g biji kopi; untuk es kopi susu satu sajian sekitar 18-20 g. Satu kilogram beans menghasilkan ±50-55 sajian espresso.";

/** A2 (agr-ops#708 amendment): the ratio sentence is owner-pinned and
 *  product-independent; the pack lines below it are DERIVED per product —
 *  a hardcoded pack claim would fabricate sizes the SKU does not sell
 *  (finca is 75 g only; 8 of 9 filter SKUs sell no 1 kg). */
const FILTER_RATIO_SENTENCE =
  "Untuk seduh manual, rasio yang kami ajarkan adalah 1:16 — ±15 g kopi untuk 240 ml air.";

/** A2 worked examples: 75 g → "≈ 5", 150 g → "≈ 10", 15 g → "= 1" (exact,
 *  and the owner's ±15 g tolerance covers any smaller sample pack), 1 kg →
 *  owner-pinned conservative "≈ 65" (not the arithmetic 66). */
export function filterServingLine(grams: number): string {
  const label = grams >= 1000 ? `${grams / 1000} kg` : `${grams} g`;
  if (grams <= 15) return `pack ${label} = 1 sajian`;
  if (grams === 1000) return `pack ${label} ≈ 65 sajian`;
  return `pack ${label} ≈ ${Math.floor(grams / 15)} sajian`;
}

/** Filter dose answer: pinned ratio sentence + at most the 2 smallest
 *  purchasable packs (ascending) so the FAQ stays short and quotable.
 *  Nothing purchasable → ratio sentence alone (no fabricated claims). */
export function filterDoseAnswer(packs: Map<number, number>): string {
  const lines = [...packs.keys()]
    .sort((a, b) => a - b)
    .slice(0, 2)
    .map(filterServingLine);
  return lines.length
    ? `${FILTER_RATIO_SENTENCE} ${lines.join(" · ")}`
    : FILTER_RATIO_SENTENCE;
}

/**
 * The single source of truth for the PDP FAQ block (visible DOM + JSON-LD).
 * Intent questions ("kopi apa yang cocok untuk es kopi susu ekonomis?") come
 * first — they are what users type and what AI engines quote — followed by
 * the operational ones (grind, packing, delivery). The milk-menu questions
 * only appear when the product is genuinely suited to milk menus AND never
 * assert a composition the product doesn't have (see milkMenuMatch).
 */
export function productFaqs(
  product: {
    name: string;
    description?: string | null;
    unit?: string | null;
    delivery_window?: string | null;
    /** agr-ops migration 109 (epic agr-ops#708): 'filter' | 'espresso' tags;
     *  drives the dose-block branch below. Unknown values are ignored. */
    brew_intents?: string[] | null;
    product_options?: { name: string; product_option_values?: { id: string; value: string }[] }[] | null;
    product_variants?: {
      price: number;
      discounted_price?: number;
      stock_quantity: number;
      is_active: boolean;
      product_variant_option_values?: { option_value_id: string }[] | null;
    }[] | null;
  },
  packs = purchasablePackPrices(product)
): ProductFaq[] {
  const faqs: ProductFaq[] = [];
  const anchor = priceAnchor(packs);
  const liquid = isLiquidProduct(product);
  const zoneRestricted = isZoneRestrictedProduct(product);
  // R1 + M-B (review passes 5-6, #259): the bean claims (gram-per-porsi,
  // resting, "biji kopi" shipping object) need BOTH axes, in both directions.
  // - !liquid: isBeansProduct greps name/desc only, so an ml bottle whose
  //   copy carries bean words with no deny-list token ("Espresso Pekat
  //   Arabica Robusta") got "18 g biji kopi", the resting window, and the
  //   nationwide-bean shipping answer — findings 1+2 re-opened through a
  //   third gate. Unit is the data-backed axis.
  // - BEAN_UNITS: the reverse leak is real — 4 ACTIVE kg SKUs carry
  //   deny-list tokens in copy ("mesin espresso" in the Gayo/Kintamani Full
  //   Arabica descriptions, "Kertas Kerja" in two names), so copy-grep alone
  //   would silently strip the biji-kopi answer from real bean products.
  //   A bean UNIT asserts bean-ness even when the copy grep denies it.
  const BEAN_UNITS = new Set(["kg", "g", "gr", "gram"]);
  const beanTruth =
    !liquid && (isBeansProduct(product) || BEAN_UNITS.has((product.unit ?? "").toLowerCase()));
  // Intent: substitution/recommendation query for the milk-menu category.
  // milkMenuMatch guards against asserting a composition the product doesn't
  // offer (single-species "Kopi Susu Ekonomis" products exist live) and
  // derives the ratio sentence from the product itself — never hardcoded, so
  // sibling blends (20/80, 70/30, ES46 40/60) sharing this builder stay true.
  const milk = milkMenuMatch(product);
  if (!liquid && milk.fires) {
    faqs.push({
      question: "Kopi apa yang cocok untuk es kopi susu ekonomis?",
      answer: `${product.name} adalah ${milk.ratioSentence} yang dirancang untuk menu es kopi susu: karakter robusta membuat rasa kopi tetap terasa setelah dicampur susu dan gula aren, sementara arabica menjaga profil tetap halus. Blend seperti ini adalah basis menu kopi susu paling umum di cafe.`,
    });
    faqs.push({
      question: "Arabica atau robusta untuk menu susu?",
      answer: "Untuk menu susu, blend arabica dan robusta biasanya lebih aman daripada single origin. Robusta menyumbang body dan kekuatan rasa yang tidak hilang di bawah susu, arabica menyumbang aroma dan kehalusan. Blend seperti ini menyeimbangkan keduanya sekaligus menjaga harga per sajian tetap ekonomis.",
    });
  }

  // Intent: price query, quoted from live purchasable packs only. When a 1 kg
  // pack is actually buyable, answer the "per kilo" query directly; otherwise
  // ask about pack price — never extrapolate a per-kg rate from small packs.
  // A7 (review pass 6, #259): a liquid with gram-labelled size options could
  // co-fire this anchor FAQ and the liquid price FAQ with identical
  // questions — duplicate React keys and duplicate FAQPage mainEntity.
  // Liquids get the liquid price FAQ only.
  if (anchor && !liquid) {
    const packList = [...packs.keys()].sort((a, b) => a - b);
    const otherSizes = packList.filter((g) => g !== 1000);
    const otherNote = otherSizes.length
      ? ` Tersedia juga pack ${otherSizes.map((g) => (g >= 1000 ? `${g / 1000} kg` : `${g} gram`)).join(", ")}.`
      : "";
    if (anchor.kind === "kg") {
      faqs.push({
        question: `Berapa harga biji kopi ${product.name.replace(/^Biji Kopi /i, "")} per kilo?`,
        answer: `${product.name} dijual ${idr(anchor.price)}/kg untuk pack 1 kg.${otherNote} Harga per pack terlihat langsung di halaman ini.`,
      });
    } else {
      // "mulai" quotes the CHEAPEST purchasable pack, never the largest
      // pack's price — "mulai Rp120.000" on a product buyable at Rp33.000
      // is a misstated price floor, and AI engines quote it verbatim.
      const entries = [...packs.entries()];
      const cheapest = entries.reduce((a, b) => (b[1] < a[1] ? b : a));
      const sizeLabel = (g: number) => (g >= 1000 ? `${g / 1000} kg` : `${g} gram`);
      const rangeNote =
        anchor.grams !== cheapest[0]
          ? ` Pack terbesar ${sizeLabel(anchor.grams)} ${idr(anchor.price)}.`
          : "";
      // "choose another pack size" is false advice when only one size exists.
      const compareHint =
        packs.size > 1
          ? " Pilih ukuran pack lain di halaman produk untuk bandingkan harga."
          : "";
      faqs.push({
        question: `Berapa harga ${product.name}?`,
        answer: `${product.name} dijual mulai ${idr(cheapest[1])} untuk pack ${sizeLabel(cheapest[0])}.${rangeNote}${compareHint}`,
      });
    }
  }

  // Operational (kept from the old JSON-LD-only set). The grind axis is
  // named "Varian" on the live 5050 — detect by values too, not just name.
  const grindOption = (product.product_options ?? []).find(
    (o) =>
      GRIND_OPTION_RE.test(o.name) ||
      (o.product_option_values ?? []).some((v) => GRIND_OPTION_RE.test(v.value))
  );
  if (grindOption) {
    const grinds =
      grindOption.product_option_values
        ?.map((v) => v.value)
        .filter((val) => val && GRIND_OPTION_RE.test(val)) ?? [];
    faqs.push({
      question: `Apakah ${product.name} bisa digiling sesuai metode seduh?`,
      answer: grinds.length > 0
        ? `Ya, ${product.name} tersedia dalam opsi gilingan: ${grinds.join(", ")}. Pilih gilingan sesuai metode seduh Anda saat checkout, atau ambil whole beans untuk grinding sendiri di bar.`
        : `Ya, ${product.name} dapat digiling sesuai metode seduh pilihan Anda. Pilih opsi gilingan saat checkout.`,
    });
  }

  // Gram-per-porsi is a claim ONLY true for roasted beans — the live catalog
  // (sitemap 2026-10-29) also sells merch, Waterworks additives, and liquid
  // espresso; answering "18 g per shot" for a tumbler would be fabricated.
  // #269 (epic agr-ops#708 step 2): inside the beanTruth gate, brew_intents
  // picks the persona. NULL/unclassified or espresso → today's espresso block
  // byte-identical (parity law). filter → REPLACES it with the seduh-manual
  // block. both → two blocks; A3 pins distinct titles so a product never
  // serializes two FAQPage mainEntity entries with the same `name`.
  if (beanTruth) {
    const intents = new Set(
      (product.brew_intents ?? []).map((tag) => String(tag).toLowerCase())
    );
    const hasFilter = intents.has("filter");
    const hasEspresso = intents.has("espresso");
    if (hasFilter) {
      faqs.push({
        question: `Berapa takaran ${product.name} untuk seduh manual?`,
        answer: filterDoseAnswer(packs),
      });
    }
    if (!hasFilter || hasEspresso) {
      faqs.push({
        question: `Berapa gram per porsi ${product.name}?`,
        answer: ESPRESSO_DOSE_ANSWER,
      });
    }
  }

  // F-B (#259): the type gate leaves an RTD page with exactly ONE FAQ, which
  // kills FAQPage structured data (needs >= 2 questions) and starves the
  // #235 intent value on the fleet's only same_day SKU. These two defaults
  // are fully backend-derived — the price list from live variant data (BASE
  // prices; the promo strike lives on the chip, never duplicated here), the
  // availability rule mirrors the pdpSameDayPromise law in prose with the
  // cutoff interpolated from the SAME env checkout reads. No invented claims.
  if (liquid) {
    const prices = liquidVariantPrices(product);
    if (prices.length > 0) {
      faqs.push({
        question: `Berapa harga ${product.name}?`,
        answer: `Harga ${product.name}: ${prices
          .map((p) => `${p.label} ${idr(p.price)}`)
          .join(", ")}. Harga final dan promo terlihat langsung di halaman ini.`,
      });
    }
    if (zoneRestricted) {
      const cutoffHour = Number(process.env.SAMEDAY_CUTOFF_HOUR ?? 16);
      const cutoffMinute = Number(process.env.SAMEDAY_CUTOFF_MINUTE ?? 0);
      faqs.push({
        question: `Apakah ${product.name} bisa dikirim hari ini?`,
        answer: `Ya — ${product.name} dikirim Instan/Same-day di area yang terjangkau: pesan sebelum pukul ${cutoffHour}:${String(cutoffMinute).padStart(2, "0")} WIB pada hari dan jam operasional supaya tiba di hari yang sama. Di luar itu, pesanan dikirim pada pagi hari kerja berikutnya, atau pilih Ambil Sendiri.`,
      });
    }
  }

  // G4 (review pass 7, #259): the cutoff/next-morning clauses are SAME_DAY
  // law only — settings.ts ("NOT cutoff-bound") and deliveryWindow.ts
  // (outside staffed hours instant quotes an empty courier set, no
  // next-morning dispatch) say the opposite for instant. Keyed on the
  // window; instant gets its own truthful sentence.
  const zoneAnswer =
    product.delivery_window === "instant"
      ? `Di dalam area layanan Instan, ya — ${product.name} dikirim di hari yang sama oleh kurir Instan selama order masuk pada jam operasional. Di luar area itu, produk ini belum bisa dikirim; di luar jam operasional, kurir Instan belum tersedia — pilih Ambil Sendiri atau pesan kembali pada jam operasional berikutnya.`
      : `Di dalam area layanan Instan/Same-day, ya — ${product.name} dikirim sampai hari yang sama bila order masuk sebelum jam cutoff pada jam operasional. Di luar area itu, produk ini belum bisa dikirim; di luar jam same-day, pesanan dikirim pagi hari kerja berikutnya atau pilih Ambil Sendiri.`;

  faqs.push({
    question: `Apakah ${product.name} dikirim ke luar kota?`,
    // Issue #258: the shipping answer must match what checkout honors and
    // name the right OBJECT — on TWO independent axes. The delivery promise
    // follows the WINDOW (isZoneRestrictedProduct): a same_day/instant SKU
    // is restricted to Instan/Same-day couriers inside their coverage zone;
    // a standard-window product ships nationwide regardless of unit. The
    // OBJECT ("biji kopi") follows the product type: the bean wording was
    // once the DEFAULT for every non-RTD product — merch/tumbler PDPs also
    // claimed "biji kopi" (review-pass MED) — so the nationwide branch
    // splits on isBeansProduct and liquids/merch get an object-free answer.
    // M-A (review pass 6, #259): no unqualified "Ya" to an out-of-zone buyer
    // the checkout will refuse, and no map-pin/checkout instruction inside a
    // FAQ answer. The answer states the refusal AND the deferral without
    // conflating the 16:00 cutoff with the 18:00 close (A8: 16:00–18:00 is
    // inside operating hours yet defers to the next morning).
    answer: zoneRestricted ? zoneAnswer : beanTruth
      ? "Ya, Agroastery mengirim biji kopi ke seluruh Indonesia lewat kurir yang tersedia di checkout. Pesanan mulai diproses setelah pembayaran berhasil."
      : "Ya, dikirim ke seluruh Indonesia lewat kurir pilihan di checkout. Pesanan mulai diproses setelah pembayaran berhasil.",
  });

  if (beanTruth) {
    faqs.push({
      question: `Berapa lama resting period ${product.name}?`,
      answer: "Kopi kami optimal diseduh setelah 7-14 hari post-roast. Detail tanggal sangrai tercantum pada kemasan setiap pack.",
    });
  }

  return faqs;
}
