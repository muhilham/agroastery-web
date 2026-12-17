/**
 * Issue #258 — PDP buy-box behaviors on the client component:
 *  - the mobile floating bar carries a qty stepper (the ONLY stepper used to
 *    live in the desktop sidebar, display:none on phones);
 *  - the qty state is shared with add-to-cart and capped at variant stock;
 *  - the same-day banner renders the RSC-resolved promise text (never the
 *    old unconditional "pesan sebelum 16:00 untuk same-day");
 *  - discount (−11%) and shipping-subsidy chips render from live data.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { SupabaseProduct } from "@/types/product";

vi.mock("@/components/navigation", () => ({ default: () => null }));
vi.mock("@/components/ui/footer", () => ({ Footer: () => null }));
vi.mock("@/components/carousel", () => ({ default: () => <div data-testid="carousel" /> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/analytics/gtag", () => ({ trackViewItem: vi.fn() }));
const mockAddToCart = vi.fn();
vi.mock("@/lib/hooks/useCart", () => ({ useCart: () => ({ addToCart: mockAddToCart }) }));

import SupabaseProductDetail from "../SupabaseProductDetail";

const rtdProduct = {
  id: "p1",
  name: "KOPI SUSU BLEND 50/50 AGROASTERY",
  slug: "kopi-susu",
  description: "<p>Kopi Susu dengan blend arabica dan robusta</p>",
  short_description: null,
  category_ids: [],
  images: [],
  image_url: null,
  is_active: true,
  is_global: true,
  is_global_discountable: true,
  delivery_window: "same_day" as const,
  unit: "ml",
  shipping_subsidy: 10000,
  total_sold_count: 0,
  product_options: [],
  product_variants: [
    {
      id: "v1",
      sku: "SKU-1L",
      price: 110000,
      compare_at_price: null,
      discounted_price: 97900,
      stock_quantity: 3,
      ship_weight_grams: 1000,
      is_active: true,
      product_variant_option_values: [],
      images: [],
    },
  ],
} as unknown as SupabaseProduct;

function renderPage(overrides: Partial<Parameters<typeof SupabaseProductDetail>[0]> = {}) {
  return render(
    <SupabaseProductDetail
      product={rtdProduct}
      sameDayPromise="Pesan kapan saja — Dikirim besok pagi, tiba ±9–12"
      {...overrides}
    />
  );
}

beforeEach(() => {
  mockAddToCart.mockReset();
});

describe("SupabaseProductDetail — issue #258", () => {
  it("qty stepper lives OUTSIDE the desktop sidebar and drives add-to-cart", () => {
    renderPage();
    const pluses = screen.getAllByLabelText("Tambah jumlah");
    // two steppers render (desktop sidebar + floating bar), both in the DOM
    expect(pluses.length).toBe(2);
    const qtyLabel = screen.getByLabelText("Jumlah");
    expect(qtyLabel.textContent).toBe("1");
    fireEvent.click(pluses[1]);
    fireEvent.click(pluses[1]);
    expect(screen.getByLabelText("Jumlah").textContent).toBe("3");
    fireEvent.click(screen.getByText("Keranjang"));
    expect(mockAddToCart).toHaveBeenCalledTimes(1);
    expect(mockAddToCart.mock.calls[0][0]).toMatchObject({ quantity: 3, variantId: "v1" });
  });

  it("qty is capped at the selected variant's stock (plus disables at cap)", () => {
    renderPage();
    const plus = screen.getAllByLabelText("Tambah jumlah")[1];
    fireEvent.click(plus);
    fireEvent.click(plus); // qty 3 = stock 3
    expect((plus as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(plus);
    expect(screen.getByLabelText("Jumlah").textContent).toBe("3");
  });

  it("banner renders the RSC-resolved promise, not an unconditional cutoff claim", () => {
    renderPage();
    expect(screen.getByText("Pesan kapan saja — Dikirim besok pagi, tiba ±9–12")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("untuk same-day");
  });

  it("banner is absent without a resolved promise", () => {
    renderPage({ sameDayPromise: null });
    expect(screen.queryByText(/Harus tiba hari ini/)).toBeNull();
    expect(screen.queryByText(/Pesan kapan saja/)).toBeNull();
  });

  it("discount chip names the reason (−11% from 97.900 vs 110.000)", () => {
    renderPage();
    expect(screen.getByTestId("discount-badge").textContent).toBe("−11%");
  });

  it("subsidy chip renders the capped shipping discount", () => {
    renderPage();
    expect(screen.getByTestId("subsidy-badge").textContent).toContain("Diskon ongkir s.d.");
    expect(screen.getByTestId("subsidy-badge").textContent).toContain("10.000");
  });

  it("no discount chip when the variant has no discount", () => {
    const plain = {
      ...rtdProduct,
      product_variants: [{ ...rtdProduct.product_variants[0], discounted_price: undefined }],
      shipping_subsidy: 0,
    } as unknown as SupabaseProduct;
    render(<SupabaseProductDetail product={plain} />);
    expect(screen.queryByTestId("discount-badge")).toBeNull();
    expect(screen.queryByTestId("subsidy-badge")).toBeNull();
  });
});
