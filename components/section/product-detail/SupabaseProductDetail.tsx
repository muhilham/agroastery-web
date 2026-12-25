"use client";
import EmblaCarousel from "@/components/carousel";
import { Footer } from "@/components/ui/footer";
import { EmblaOptionsType } from "embla-carousel";
import { Fragment, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Minus, Plus, ShoppingCart, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import Image from "next/image";
import { numberToIdr } from "@/lib/numberToIdr";
import { trackViewItem } from "@/lib/analytics/gtag";
import Navigation from "@/components/navigation";
import { useRouter } from "next/navigation";

import type { SupabaseProduct, SupabaseProductVariant } from "@/types/product";
import { findMatchingVariant, getMinPrice, getMinOriginalPrice, getProductImageUrl, getVariantImageUrl } from "@/lib/supabase/queries/productUtils";
import { roastFreshnessView } from "@/lib/shopping/roastFreshness";
import type { ProductRoastInfo } from "@/lib/supabase/queries/products";
import { useCart } from "@/lib/hooks/useCart";
import { formatSoldCount, formatAllChannelSold } from "@/lib/utils/formatSoldCount";

/**
 * Recipes/brew guides keyed by product slug. The 5050 PDP's conversion asset
 * (/start/blend-50-50) was only reachable via the packaging QR — issue #235
 * links it from the page body so organic visitors and crawlers find it.
 */
const BREW_GUIDE_BY_SLUG: Record<string, { href: string; label: string }> = {
  "biji-kopi-blend-5050-kopi-susu-ekonomis": {
    href: "/start/blend-50-50",
    label: "Resep resmi: Es Kopi Susu, Espresso, Americano & Mokapot",
  },
};

type Props = {
  product: SupabaseProduct;
  /** Pre-selected variant from ?variant= deep link (Instagram product tags). */
  initialSelection?: Record<string, string> | null;
  /**
   * All-channel lifetime sold count from product_sold_counts (agr-ops sync).
   * `null` (table not migrated yet) → fall back to products.total_sold_count.
   */
  aggregateSoldCount?: number | null;
  /**
   * #248 req 8 / issue #258: the RESOLVED same-day banner promise, computed
   * in the RSC from the same predicates checkout enforces (working day,
   * staffed hours, cutoff env). `null` when the product isn't same_day.
   */
  sameDayPromise?: string | null;
  /**
   * Intent-first FAQ list (issue #235). Rendered visibly AND mirrored into the
   * FAQPage JSON-LD by page.tsx from the SAME array — Google parity rule.
   */
  faqs?: { question: string; answer: string }[];
  /**
   * Issue #220: the roast-freshness row from the anon RPC product_roast_info
   * (agr-ops migration 108), fetched server-side by page.tsx. `null` (fetch
   * failed / non-coffee / incomplete) renders nothing - the PDP never fails
   * or promises freshness the data cannot back.
   */
  roastInfo?: ProductRoastInfo | null;
};

const SupabaseProductDetail = ({ product, initialSelection, aggregateSoldCount = null, faqs = [], sameDayPromise = null, roastInfo = null }: Props) => {
  const router = useRouter();
  const OPTIONS: EmblaOptionsType = {};
  const { addToCart } = useCart();
  const phone = (process.env.NEXT_PUBLIC_AGROASTERY_WA_NUMBER ?? "+628979092726").replace(/^\+/, "");

  // Sort options by display_order
  const sortedOptions = [...product.product_options].sort(
    (a, b) => a.display_order - b.display_order
  );

  // State: selected option value per option axis { [optionId]: optionValueId }
  const [selectedValues, setSelectedValues] = useState<Record<string, string>>(() => {
    if (initialSelection) return initialSelection;
    const initial: Record<string, string> = {};
    for (const opt of sortedOptions) {
      const sortedValues = [...opt.product_option_values].sort(
        (a, b) => a.display_order - b.display_order
      );
      if (sortedValues.length > 0) {
        initial[opt.id] = sortedValues[0].id;
      }
    }
    return initial;
  });

  const [qty, setQty] = useState<number>(1);
  const [addedToCart, setAddedToCart] = useState(false);
  const [isAddingToCart, setIsAddingToCart] = useState(false);
  const addedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Clear addedToCart timer on unmount
  useEffect(() => {
    return () => {
      if (addedTimerRef.current) clearTimeout(addedTimerRef.current);
    };
  }, []);

  // Reset on product change
  useEffect(() => {
    window.scrollTo(0, 0);
    if (initialSelection) {
      setSelectedValues(initialSelection);
      setQty(1);
      return;
    }
    const initial: Record<string, string> = {};
    for (const opt of sortedOptions) {
      const sortedValues = [...opt.product_option_values].sort(
        (a, b) => a.display_order - b.display_order
      );
      if (sortedValues.length > 0) {
        initial[opt.id] = sortedValues[0].id;
      }
    }
    setSelectedValues(initial);
    setQty(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product.slug]);

  // Find the currently selected variant
  const selectedOptionValueIds = Object.values(selectedValues);
  const activeVariants = product.product_variants.filter((v) => v.is_active);
  const matchedVariant: SupabaseProductVariant | null =
    sortedOptions.length > 0
      ? findMatchingVariant(activeVariants, selectedOptionValueIds)
      : activeVariants[0] ?? null;

  const unitPrice = matchedVariant
    ? (matchedVariant.discounted_price ?? matchedVariant.price)
    : getMinPrice(activeVariants);
  const originalPrice = matchedVariant?.price ?? getMinOriginalPrice(activeVariants);
  const hasDiscount = unitPrice < originalPrice;
  // Issue #258: an unlabeled perpetual strike erodes the anchor — name the
  // reason ("−11%") derived from the actual prices, never hardcoded.
  const discountPercent =
    hasDiscount && originalPrice > 0
      ? Math.round(((originalPrice - unitPrice) / originalPrice) * 100)
      : 0;
  // Issue #258: the fleet's only shipping subsidy must be visible BEFORE the
  // decision, not discovered at checkout — same vocabulary ShippingSelector
  // (#255) uses at checkout ("Diskon ongkir").
  const subsidyMax = product.shipping_subsidy ?? 0;
  const inStock = matchedVariant ? matchedVariant.stock_quantity > 0 : false;
  const subtotal = unitPrice * qty;

  // Build variant description string
  const variantDescription = sortedOptions
    .map((opt) => {
      const valId = selectedValues[opt.id];
      const val = opt.product_option_values.find((v) => v.id === valId);
      return val?.value ?? "";
    })
    .filter(Boolean)
    .join(", ");

  // Build carousel images — prefer variant-level, fall back to product-level
  const variantImages = matchedVariant?.images ?? [];
  const carouselImages =
    variantImages.length > 0
      ? variantImages.map((img) => ({ image: img.url }))
      : (product.images as { url: string; alt?: string }[] | null)?.length
      ? (product.images as { url: string; alt?: string }[]).map((img) => ({ image: img.url }))
      : product.image_url
      ? [{ image: product.image_url }]
      : [];

  function handleAddToCart() {
    if (!matchedVariant || !inStock || isAddingToCart) return;
    setIsAddingToCart(true);
    const imageUrl = getVariantImageUrl(matchedVariant, product);
    addToCart({
      variantId: matchedVariant.id,
      productSlug: product.slug,
      productName: product.name,
      variantDescription,
      unitPrice: matchedVariant.discounted_price ?? matchedVariant.price,
      originalPrice: matchedVariant.price,
      quantity: qty,
      shipWeightGrams: matchedVariant.ship_weight_grams,
      image: imageUrl,
    });
    setAddedToCart(true);
    if (addedTimerRef.current) clearTimeout(addedTimerRef.current);
    addedTimerRef.current = setTimeout(() => {
      setAddedToCart(false);
      setIsAddingToCart(false);
    }, 2000);
  }

  function handleCheckout() {
    handleAddToCart();
    router.push("/cart");
  }

  // All-channel sold badge: prefer aggregate when available; fall back to legacy.
  const showAllChannelBadge = aggregateSoldCount != null && aggregateSoldCount > 0;

  // Issue #220: roast-freshness card view, derived from the server-fetched
  // RPC row (null -> hidden; the PDP never promises freshness unbacked).
  const roastView = roastFreshnessView(roastInfo, product.name);

  const trackedViewItemSlugRef = useRef<string | null>(null);
  useEffect(() => {
    if (!matchedVariant) return;
    if (trackedViewItemSlugRef.current === product.slug) return;
    trackedViewItemSlugRef.current = product.slug;
    trackViewItem({
      itemId: matchedVariant.id,
      itemName: product.name,
      price: matchedVariant.discounted_price ?? matchedVariant.price,
    });
  }, [product.slug, product.name, matchedVariant]);

  return (
    <Fragment>
      <Navigation />
      <main className="pt-20 mx-auto desktop:pt-32 w-full desktop:px-20 relative desktop:flex desktop:flex-row min-h-screen pb-24 desktop:pb-0">
        <EmblaCarousel
          key={matchedVariant?.id ?? product.slug}
          images={carouselImages}
          options={OPTIONS}
          fallbackAlt={product.name}
        />

        <section className="flex-1 min-w-0">
          <div className="px-4 tablet:px-6 mb-8 flex flex-col gap-1 mt-2">
            <div className="flex items-baseline gap-2">
              <span className="text-lg tablet:text-xl desktop:text-2xl font-extrabold text-secondary">
                {numberToIdr({ nominal: unitPrice })}
              </span>
              {hasDiscount && (
                <span className="text-sm text-gray-400 line-through">
                  {numberToIdr({ nominal: originalPrice })}
                </span>
              )}
              {hasDiscount && discountPercent > 0 && (
                <span
                  data-testid="discount-badge"
                  className="px-2 py-0.5 bg-primary/10 rounded-full text-[11px] tablet:text-xs text-primary font-medium tracking-wide"
                >
                  −{discountPercent}%
                </span>
              )}
            </div>
            {/* Issue #258: surface the shipping subsidy on the PDP (the value
                used to surface only at checkout, after the decision). */}
            {subsidyMax > 0 && (
              <div className="inline-block self-start px-2 py-0.5 bg-green-500/10 border border-green-500/30 rounded-full">
                <span
                  data-testid="subsidy-badge"
                  className="text-[11px] tablet:text-xs text-green-400 font-medium tracking-wide"
                >
                  Diskon ongkir s.d. {numberToIdr({ nominal: subsidyMax })}
                </span>
              </div>
            )}
            {/* Sold-count badge: aggregate (all channels) when available; legacy web-only fallback */}
            {(showAllChannelBadge || product.total_sold_count > 0) && (
              <span className="inline-block px-2 py-0.5 bg-primary/10 rounded-full mb-4">
                <span className="text-[11px] tablet:text-xs text-primary font-medium tracking-wide">
                  {showAllChannelBadge ? formatAllChannelSold(aggregateSoldCount) : formatSoldCount(product.total_sold_count)}
                </span>
              </span>
            )}
            {/* #248 req 8: perishable delivery-window notice before add-to-cart */}
            {product.delivery_window === "instant" && (
              <div className="inline-block px-2 py-0.5 bg-red-500/10 border border-red-500/30 rounded-full mb-4">
                <span className="text-[11px] tablet:text-xs text-red-300 font-medium tracking-wide">
                  Hanya kirim Instan
                </span>
              </div>
            )}
            {product.delivery_window === "same_day" && sameDayPromise && (
              <div className="inline-block self-start px-2 py-0.5 bg-amber-500/10 border border-amber-500/30 rounded-full mb-4">
                <span className="text-[11px] tablet:text-xs text-amber-300 font-medium tracking-wide">
                  {sameDayPromise}
                </span>
              </div>
            )}
            {/* Issue #220: roast freshness - rendered only when the RPC backs
                every claim (complete); incomplete shows the neutral "being
                prepared" line, none/failed fetch renders nothing. */}
            {roastView.kind === "complete" && (
              <div
                data-testid="roast-freshness"
                className="inline-block self-start px-3 py-2 bg-primary/10 border border-primary/30 rounded-xl mb-4"
              >
                <div className="text-xs tablet:text-sm text-primary font-semibold tracking-wide">
                  {roastView.dateLine} · {roastView.ageLine}
                </div>
                <Link
                  href={roastView.trackHref}
                  className="inline-block mt-0.5 py-1 pr-2 text-[11px] tablet:text-xs text-primary/90 hover:text-primary transition-colors underline underline-offset-2 decoration-primary/40"
                >
                  Cek roast age
                </Link>
              </div>
            )}
            {roastView.kind === "pending" && (
              <div
                data-testid="roast-freshness-pending"
                className="inline-block self-start px-2 py-0.5 bg-stone-400/10 border border-stone-400/30 rounded-full mb-4"
              >
                <span className="text-[11px] tablet:text-xs text-[#ccc4a9] font-medium tracking-wide">
                  {roastView.line}
                </span>
              </div>
            )}
            {/* Issue #258: the product name leads the buy-box hierarchy on
                mobile (marketplace norm) — it used to render 14px/400 below
                an 18px/800 price. */}
            <h1 className="text-primary text-lg tablet:text-xl desktop:text-2xl tracking-widest font-medium uppercase leading-snug">
              {product.name}
              {variantDescription ? ` | ${variantDescription}` : ""}
            </h1>
          </div>

          {/* Option selectors */}
          {sortedOptions.map((opt) => {
            const sortedValues = [...opt.product_option_values].sort(
              (a, b) => a.display_order - b.display_order
            );
            return (
              <div key={opt.id} className="px-4 tablet:px-6 mb-4">
                <div className="text-sm tablet:text-base font-bold text-secondary">
                  Pilih {opt.name} :
                </div>
                <div className="flex flex-wrap gap-2 items-center mt-2">
                  {sortedValues.map((val) => {
                    const active = selectedValues[opt.id] === val.id;
                    return (
                      <Badge
                        key={val.id}
                        variant={active ? "active" : "outline"}
                        onClick={() =>
                          setSelectedValues((prev) => ({
                            ...prev,
                            [opt.id]: val.id,
                          }))
                        }
                        className="cursor-pointer select-none"
                        aria-pressed={active}
                        role="button"
                      >
                        {val.value}
                      </Badge>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {/* Stock status */}
          {matchedVariant && (
            <div className="px-4 tablet:px-6 mb-3">
              <span
                className={`text-sm ${
                  inStock ? "text-green-400" : "text-red-400"
                }`}
              >
                {inStock ? "Stok tersedia" : "Stok habis"}
              </span>
            </div>
          )}
          {!matchedVariant && sortedOptions.length > 0 && (
            <div className="px-4 tablet:px-6 mb-3">
              <span className="text-sm text-red-400">
                Kombinasi varian tidak tersedia
              </span>
            </div>
          )}

          {/* Deskripsi */}
          <div className="px-4 tablet:px-6 pb-10">
            <div className="text-base font-bold text-primary mb-2">
              Deskripsi :
            </div>
            <div
              className="rich-text text-secondary text-base tracking-wide"
              dangerouslySetInnerHTML={{
                __html: (product.description ?? "").replace(/[\u2028\u2029]/g, " "),
              }}
            />
            {BREW_GUIDE_BY_SLUG[product.slug] && (
              <Link
                href={BREW_GUIDE_BY_SLUG[product.slug].href}
                className="mt-4 inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#242424] px-4 py-3 text-sm text-secondary hover:border-primary/50 transition-colors"
              >
                {BREW_GUIDE_BY_SLUG[product.slug].label} →
              </Link>
            )}
          </div>

          {/* Intent FAQ (issue #235) — same list the FAQPage JSON-LD mirrors */}
          {faqs.length > 0 && (
            <div className="px-4 tablet:px-6 pb-10">
              <div className="text-base font-bold text-primary mb-3">
                Pertanyaan yang sering muncul
              </div>
              <dl className="flex flex-col gap-4">
                {faqs.map((faq) => (
                  <div key={faq.question} className="flex flex-col gap-1">
                    <dt className="text-sm tablet:text-base font-bold text-secondary">
                      {faq.question}
                    </dt>
                    <dd className="text-sm leading-relaxed text-[#ccc4a9]">
                      {faq.answer}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </section>

        {/* Desktop Sidebar */}
        <div className="bg-[#242424] p-4 h-fit rounded-xl space-y-5 w-72 desktop:block hidden">
          <div className="text-secondary text-base font-bold">Atur jumlah</div>
          {variantDescription && (
            <div className="text-secondary text-sm">{variantDescription}</div>
          )}
          <div className="inline-flex items-center gap-4">
            <button
              className="rounded-full p-1 flex flex-col items-center border border-primary w-8 h-8 text-secondary font-extrabold disabled:opacity-40"
              onClick={() => setQty((q) => Math.max(1, q - 1))}
              disabled={qty <= 1}
              aria-label="Kurangi jumlah"
            >
              <Minus />
            </button>
            <div className="font-semibold text-secondary text-base min-w-8 text-center">
              {qty}
            </div>
            <button
              className="rounded-full p-1 flex flex-col items-center border border-primary w-8 h-8 text-secondary font-extrabold disabled:opacity-40"
              onClick={() => setQty((q) => q + 1)}
              disabled={matchedVariant ? qty >= matchedVariant.stock_quantity : false}
              aria-label="Tambah jumlah"
            >
              <Plus />
            </button>
          </div>

          <div className="inline-flex items-center justify-between w-full">
            <div className="text-sm text-primary font-normal">Subtotal</div>
            <div className="text-sm text-primary font-normal">
              {numberToIdr({ nominal: subtotal })}
            </div>
          </div>

          {/* Add to Cart button */}
          <Button
            className="w-full flex items-center gap-2"
            disabled={!matchedVariant || !inStock || isAddingToCart}
            onClick={handleAddToCart}
            variant="outline"
          >
            {isAddingToCart ? (
              <LoaderCircle className="w-4 h-4 animate-spin" />
            ) : (
              <ShoppingCart className="w-4 h-4" />
            )}
            {isAddingToCart ? "Menambahkan..." : addedToCart ? "Ditambahkan!" : "Tambah ke Keranjang"}
          </Button>

          {/* Buy Now button */}
          <Button
            className="w-full"
            disabled={!matchedVariant || !inStock || isAddingToCart}
            onClick={handleCheckout}
          >
            {isAddingToCart ? "Menambahkan..." : "Beli Sekarang"}
          </Button>

          {/* WhatsApp inquiry link */}
          <a
            href={`https://wa.me/${phone}?text=${encodeURIComponent(`Halo Agroastery, saya mau tanya tentang ${product.name}`)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center gap-1.5 text-xs text-[#25D366] hover:text-green-400 transition-colors mt-2"
          >
            <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor">
              <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
            </svg>
            Tanya via WhatsApp
          </a>
          {/* Cafe-owner consultation CTA */}
          <a
            href="/konsultasi"
            className="mt-4 flex items-center gap-3 rounded-xl border border-white/10 bg-[#242424] p-3.5 group hover:border-primary/50 transition-colors"
          >
            <div className="flex-1">
              <p className="text-sm text-white/80 group-hover:text-primary transition-colors">
                Punya cafe? Cicip dulu sebelum ambil stok wholesale.
              </p>
              <p className="text-xs text-secondary mt-0.5">
                Sesi privat 2 jam di roastery — diskusi menu dan blend bersama barista kami.
              </p>
            </div>
            <span className="shrink-0 text-xs font-medium text-primary tracking-wide">
              Konsultasi →
            </span>
          </a>
        </div>

        {/* Mobile floating bar */}
        <div className="fixed bottom-0 w-full left-0 desktop:hidden bg-black/95 backdrop-blur-sm flex gap-2 z-40 px-4 pb-safe-bottom items-center py-3 border-t border-white/10"
          style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
          {/* Issue #258: the ONLY qty stepper used to live in the desktop
              sidebar — mobile buyers had to re-tap "add" for every bottle.
              Same qty state + stock cap as the desktop stepper. */}
          <div className="inline-flex shrink-0 items-center gap-2">
            <button
              className="rounded-full border border-primary w-9 h-9 flex items-center justify-center text-secondary disabled:opacity-40"
              onClick={() => setQty((q) => Math.max(1, q - 1))}
              disabled={qty <= 1}
              aria-label="Kurangi jumlah"
            >
              <Minus className="w-4 h-4" />
            </button>
            <span className="font-semibold text-secondary text-base min-w-6 text-center" aria-label="Jumlah">
              {qty}
            </span>
            <button
              className="rounded-full border border-primary w-9 h-9 flex items-center justify-center text-secondary disabled:opacity-40"
              onClick={() => setQty((q) => q + 1)}
              disabled={matchedVariant ? qty >= matchedVariant.stock_quantity : false}
              aria-label="Tambah jumlah"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
          <Button
            className="flex-1 h-11 flex items-center gap-1.5 text-sm"
            disabled={!matchedVariant || !inStock || isAddingToCart}
            onClick={handleAddToCart}
            variant="outline"
          >
            {isAddingToCart ? (
              <LoaderCircle className="w-4 h-4 shrink-0 animate-spin" />
            ) : (
              <ShoppingCart className="w-4 h-4 shrink-0" />
            )}
            <span className="truncate">
              {isAddingToCart ? "Menambahkan..." : addedToCart ? "Ditambahkan!" : "Keranjang"}
            </span>
          </Button>
          <Button
            className="flex-1 h-11 text-sm"
            disabled={!matchedVariant || !inStock || isAddingToCart}
            onClick={handleCheckout}
          >
            {isAddingToCart ? "Menambahkan..." : "Beli"}
          </Button>
        </div>
      </main>
      <Footer />
    </Fragment>
  );
};

export default SupabaseProductDetail;
