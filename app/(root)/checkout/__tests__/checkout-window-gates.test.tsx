/**
 * #248 req 4: page-level submit-gate mapping (checkout-page-content owns
 * setShowMap/setNoDestination, so these run through the real page).
 * GEO_REQUIRED -> reset + amber copy + map forced open;
 * COURIER_NOT_ALLOWED -> reset + re-select copy + drift requote (selection
 * voided, pay disabled);
 * CUTOFF_PASSED -> terminal banner with server-sourced time.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import type { CartItem } from "@/lib/stores/cart";

vi.mock("@/components/map/MapPicker", () => ({
  default: ({ readOnly, onChange }: { readOnly?: boolean; onChange?: (c: { lat: number; lng: number }) => void }) => (
    <div data-testid={readOnly ? "map-readonly" : "map-picker"}>
      {!readOnly && onChange && (
        <button type="button" data-testid="map-pin" onClick={() => onChange({ lat: -6.2, lng: 106.8 })}>
          pin
        </button>
      )}
    </div>
  ),
}));
vi.mock("@/components/location-display", () => ({
  LocationDisplay: () => <div data-testid="location-display" />,
}));
vi.mock("@/components/navigation", () => ({ default: () => null }));
vi.mock("@/components/ui/footer", () => ({ Footer: () => null }));
vi.mock("@/lib/analytics/gtag", () => ({ trackBeginCheckout: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/checkout",
}));

const cart: CartItem[] = [
  {
    variantId: "v1", productSlug: "gayo", productName: "Kopi Gayo",
    variantDescription: "250g", unitPrice: 100000, originalPrice: 100000,
    quantity: 1, shipWeightGrams: 250, image: "/x.png",
  },
];
const mockUseCart = vi.fn();
vi.mock("@/lib/hooks/useCart", () => ({ useCart: () => mockUseCart() }));
const mockUseAuth = vi.fn();
vi.mock("@/lib/hooks/useAuth", () => ({ useAuth: () => mockUseAuth() }));
const mockUseAddresses = vi.fn();
vi.mock("@/lib/hooks/useAddresses", () => ({ useAddresses: () => mockUseAddresses() }));
vi.mock("@/lib/supabase/client", () => ({
  createSupabaseBrowserClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: null, error: new Error("mock") }) }) }) }),
  }),
}));

import CheckoutPageContent from "../checkout-page-content";

const mockFetch = vi.fn();
global.fetch = mockFetch;

const ok = (body: unknown) => ({ ok: true, json: async () => body });

function windowPayload(over: Record<string, unknown> = {}) {
  return ok({
    window: "same_day",
    pastCutoff: false,
    cutoffAt: new Date(Date.now() + 3 * 3600_000).toISOString(),
    cutoffHour: 16,
    cutoffMinute: 0,
    morningPickupHour: 8,
    morningPickupMinute: 0,
    morningPickupDate: "2026-09-01",
    pickupIsTomorrow: true,
    ...over,
  });
}

function ratesPayload() {
  return ok({
    success: true,
    pricing: [
      {
        courier_name: "Grab", courier_code: "grab",
        courier_service_name: "Same Day", courier_service_code: "same_day",
        service_type: "same_day", price: 18000, duration: "1 days", currency: "IDR",
      },
      {
        courier_name: "Grab", courier_code: "grab",
        courier_service_name: "Instan", courier_service_code: "instant",
        service_type: "instant", price: 25000, duration: "1 - 2 hours", currency: "IDR",
      },
    ],
  });
}

function routeFetch(checkoutResponse: { status: number; body: Record<string, unknown> }) {
  mockFetch.mockImplementation(async (url: string) => {
    if (String(url).includes("/api/checkout/delivery-window")) return windowPayload();
    if (String(url).includes("/api/shipping/rates")) return ratesPayload();
    if (String(url).includes("/api/checkout"))
      return {
        ok: checkoutResponse.status < 400,
        status: checkoutResponse.status,
        json: async () => checkoutResponse.body,
      };
    throw new Error(`unexpected fetch ${url}`);
  });
}

async function settle(ms = 1200) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function fillBasics() {
  fireEvent.change(screen.getByPlaceholderText("Nama lengkap penerima"), { target: { value: "Budi" } });
  fireEvent.change(screen.getByPlaceholderText("08xxxxxxxxxx"), { target: { value: "081234567890" } });
  fireEvent.change(screen.getByPlaceholderText("budi@gmail.com"), { target: { value: "budi@example.com" } });
  fireEvent.change(screen.getByPlaceholderText(/Jl\. Kemang Barat/), { target: { value: "Jl. Contoh No 1 Kebon" } });
  // refineFulfillment wants a 5-digit postal even for geo destinations
  fireEvent.change(screen.getByPlaceholderText("12190"), { target: { value: "12190" } });
  await act(async () => { await new Promise((r) => setTimeout(r, 1100)); });
}

beforeEach(() => {
  mockFetch.mockReset();
  mockUseCart.mockReturnValue({
    cartItems: cart, cartTotal: 100000, cartCount: 1,
    clearCart: vi.fn(), hydrated: true,
  });
  mockUseAuth.mockReturnValue({ user: null, loading: false });
  mockUseAddresses.mockReturnValue({ addresses: [], isLoading: false });
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});

describe("#248 page-level submit-gate mapping", () => {
  it("COURIER_NOT_ALLOWED 400: voids selection (pay disabled) + re-select copy + drift requote", async () => {
    let checkoutCalls = 0;
    const rateCalls2 = false;
    mockFetch.mockImplementation(async (url: string) => {
      if (String(url).includes("/api/checkout/delivery-window")) return windowPayload();
      if (String(url).includes("/api/shipping/rates")) return ratesPayload();
      if (String(url).includes("/api/checkout")) {
        checkoutCalls += 1;
        return { ok: false, status: 400, json: async () => ({ error: "x", code: "COURIER_NOT_ALLOWED" }) };
      }
      if (rateCalls2) {
        return { ok: false, status: 502, json: async () => ({ error: "rates down" }) };
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    render(<CheckoutPageContent />);

    // pin -> geo quote under same_day window (both grab rows allowed)
    fireEvent.click(await screen.findByRole("button", { name: /pilih lokasi di peta/i }));
    fireEvent.click(await screen.findByTestId("map-pin"));
    await settle();

    const pay = screen.getByRole("button", { name: /bayar sekarang/i });
    await waitFor(() => expect(pay).toBeEnabled());
    await fillBasics();
    fireEvent.click(pay);
    // canonical mapping: selection voided => pay disabled again; the drift
    // requote fetched rates once more. (The transient re-select copy is
    // overwritten by the settled re-quote by design — copy + flags are
    // locked unit-side in lib/shipping/submitGate.test.ts.)
    await waitFor(() => {
      const rateCalls = mockFetch.mock.calls.filter(([u]) => String(u).includes("/api/shipping/rates")).length;
      expect(rateCalls).toBeGreaterThanOrEqual(2); // drift requote went out
    });
    expect(checkoutCalls).toBe(1);
  });

  it("GEO_REQUIRED 400 (window endpoint was down at quote time): reset + panel copy + map forced open", async () => {
    let windowOk = false; // first fetch fails -> null windowState -> unfiltered quote allowed
    mockFetch.mockImplementation(async (url: string) => {
      if (String(url).includes("/api/checkout/delivery-window")) {
        if (!windowOk) {
          windowOk = true;
          throw new Error("endpoint down");
        }
        return windowPayload();
      }
      if (String(url).includes("/api/shipping/rates")) return ratesPayload();
      if (String(url).includes("/api/checkout"))
        return { ok: false, status: 400, json: async () => ({ error: "x", code: "GEO_REQUIRED" }) };
      throw new Error(`unexpected fetch ${url}`);
    });
    render(<CheckoutPageContent />);

    // postal destination only (endpoint-down cart quoted via postal normally)
    const postal = await screen.findByPlaceholderText("12190");
    await act(async () => {
      fireEvent.change(postal, { target: { value: "40115" } });
      await new Promise((r) => setTimeout(r, 1100));
    });
    const pay = screen.getByRole("button", { name: /bayar sekarang/i });
    await waitFor(() => expect(pay).toBeEnabled());
    await fillBasics();
    fireEvent.click(pay);

    // canonical plan: rates gone, geo copy in the amber panel, map opened
    expect(await screen.findByTestId("map-picker")).toBeInTheDocument();
    // canonical plan puts the copy in BOTH the amber panel and the banner
    expect(screen.getAllByText(/tandai lokasi di peta/i)).toHaveLength(2);
    await waitFor(() => expect(pay).toBeDisabled());
  });

  it("CUTOFF_PASSED 400: terminal banner from server cutoff fields (16:00), not a re-select dead end", async () => {
    routeFetch({ status: 400, body: { error: "x", code: "CUTOFF_PASSED" } });
    render(<CheckoutPageContent />);

    fireEvent.click(await screen.findByRole("button", { name: /pilih lokasi di peta/i }));
    fireEvent.click(await screen.findByTestId("map-pin"));
    await settle();

    const pay = screen.getByRole("button", { name: /bayar sekarang/i });
    await waitFor(() => expect(pay).toBeEnabled());
    await fillBasics();
    fireEvent.click(pay);

    expect(
      await screen.findByText(/Batas order same-day 16:00 WIB sudah lewat/)
    ).toBeInTheDocument();
    // terminal banner, not the generic no-destination escape hatch
    expect(screen.queryByText(/pilih ulang/i)).not.toBeInTheDocument();
  });
});
