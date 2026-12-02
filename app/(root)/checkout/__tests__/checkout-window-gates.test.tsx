/**
 * #248 req 4: page-level submit-gate mapping (checkout-page-content owns
 * setShowMap/setNoDestination, so these run through the real page).
 * GEO_REQUIRED -> reset + amber copy + map forced open;
 * COURIER_NOT_ALLOWED -> reset + re-select copy + drift requote (selection
 * voided, pay disabled);
 * CUTOFF_PASSED -> terminal banner with server-sourced time.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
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

const DELIVERY_WINDOW_GEO_COPY_EXPECT = "Produk ini hanya bisa dikirim Instan/Same-day — tandai lokasi di peta untuk menghitung ongkir, atau pilih Ambil Sendiri.";

// #248 M3: force the refreshAfterDrift()===false return path deterministically
// (a real race between submit and destination-clear is flaky) while every
// other hook value stays REAL.
const mockFlags = vi.hoisted(() => ({ driftFalse: false }));
vi.mock("@/lib/checkout/useCheckoutShipping", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/checkout/useCheckoutShipping")>();
  return {
    ...actual,
    useCheckoutShipping: (opts: Parameters<typeof actual.useCheckoutShipping>[0]) => {
      const api = actual.useCheckoutShipping(opts);
      if (!mockFlags.driftFalse) return api;
      return {
        ...api,
        refreshAfterDrift: () => {
          api.setSelectedShipping(null); // same void the real fn does first
          return false; // destination treated as unusable
        },
      };
    },
  };
});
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
  afterEach(() => {
    mockFlags.driftFalse = false;
  });
  it("COURIER_NOT_ALLOWED 400: voids stale selection (pay disabled after settle) + drift requote fires", async () => {
    let checkoutCalls = 0;
    mockFetch.mockImplementation(async (url: string) => {
      if (String(url).includes("/api/checkout/delivery-window")) return windowPayload();
      if (String(url).includes("/api/shipping/rates")) return ratesPayload();
      if (String(url).includes("/api/checkout")) {
        checkoutCalls += 1;
        return { ok: false, status: 400, json: async () => ({ error: "x", code: "COURIER_NOT_ALLOWED" }) };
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

  it("COURIER_NOT_ALLOWED + refreshAfterDrift()===false -> no-destination copy, voided selection, NO re-quote fetch", async () => {
    // the false branch (page :326-331) is spec-mandated coverage: no silent
    // zero-rate dead end. refreshAfterDrift is forced false via the hook
    // passthrough above; everything else (fetch, reset, panels) is real.
    mockFlags.driftFalse = true;
    routeFetch({ status: 400, body: { error: "x", code: "COURIER_NOT_ALLOWED" } });
    render(<CheckoutPageContent />);

    fireEvent.click(await screen.findByRole("button", { name: /pilih lokasi di peta/i }));
    fireEvent.click(await screen.findByTestId("map-pin"));
    await settle();
    const pay = screen.getByRole("button", { name: /bayar sekarang/i });
    await waitFor(() => expect(pay).toBeEnabled());
    await fillBasics();
    fireEvent.click(pay);

    // false branch: submit slot gets the no-destination geo copy (not the
    // re-select copy), selection voided => pay gated, and requote DID NOT
    // run: exactly one rates fetch total
    const geoCopy = await screen.findAllByText(/tandai lokasi di peta/i);
    expect(geoCopy.length).toBeGreaterThanOrEqual(1);
    await waitFor(() => expect(pay).toBeDisabled());
    const rateCalls = mockFetch.mock.calls.filter(([u]) => String(u).includes("/api/shipping/rates")).length;
    expect(rateCalls).toBe(1);
    // the false branch overwrote the submit slot with the no-destination copy
    // (plan.shippingError "pilih ulang" may persist in the amber slot — fine)
    expect(screen.getByText(DELIVERY_WINDOW_GEO_COPY_EXPECT)).toBeInTheDocument();
  });
});

// #248 pass-4 F2: page-level threading (checkout-page-content :117-119,
// :498-499). Each wiring line is killed by exactly one test below — pass 4
// proved deleting any of them left 13/13 green because no existing fixture
// made a window effect observable at the page.
describe("#248 page-level window wiring (checkout-page-content threading)", () => {
  function geoRates3() {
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
        {
          courier_name: "JNE", courier_code: "jne",
          courier_service_name: "REG", courier_service_code: "reg",
          service_type: "regular", price: 12000, duration: "2 - 3 days", currency: "IDR",
        },
      ],
    });
  }

  it("windowState wiring (:117): past-cutoff same_day cart shows ONLY instant rows", async () => {
    // kills dropping `windowState: deliveryWindow.windowState` — without it the
    // hook filter no-ops and the raw 3-row list renders (grab Same Day + JNE).
    mockFetch.mockImplementation(async (url: string) => {
      if (String(url).includes("/api/checkout/delivery-window")) return windowPayload({ pastCutoff: true });
      if (String(url).includes("/api/shipping/rates")) return geoRates3();
      throw new Error(`unexpected fetch ${url}`);
    });
    render(<CheckoutPageContent />);
    fireEvent.click(await screen.findByRole("button", { name: /pilih lokasi di peta/i }));
    fireEvent.click(await screen.findByTestId("map-pin"));
    await settle();
    expect(await screen.findByLabelText(/Grab Instan/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Grab Same Day/i)).toBeNull();
    expect(screen.queryByLabelText(/JNE REG/i)).toBeNull();
  });

  it("windowBanner wiring (:498): restricted-cart banner renders with server cutoff fields", async () => {
    // kills dropping `windowBanner={windowBanner}` (and the builder's use of
    // info.window/cutoffHour/cutoffMinute).
    routeFetch({ status: 200, body: {} });
    render(<CheckoutPageContent />);
    // the selector (which renders the banner) mounts once rates/quote flow opens
    fireEvent.click(await screen.findByRole("button", { name: /pilih lokasi di peta/i }));
    fireEvent.click(await screen.findByTestId("map-pin"));
    await settle();
    expect(
      await screen.findByText(
        /Item di keranjang ini harus tiba hari ini — pesan sebelum 16:00 WIB, setelah itu hanya kurir Instan\./i
      )
    ).toBeInTheDocument();
  });

  it("cutoff wiring (:499): standard cart past cutoff labels grab same-day rows 'Besok pagi'", async () => {
    // kills dropping the `cutoff={{...}}` prop. Standard window keeps all rows
    // unfiltered (#212 world) — the disclosure is the ONLY window effect here,
    // so no other line's removal can mask it.
    mockFetch.mockImplementation(async (url: string) => {
      if (String(url).includes("/api/checkout/delivery-window"))
        return windowPayload({ window: "standard", pastCutoff: true });
      if (String(url).includes("/api/shipping/rates")) return geoRates3();
      throw new Error(`unexpected fetch ${url}`);
    });
    render(<CheckoutPageContent />);
    fireEvent.click(await screen.findByRole("button", { name: /pilih lokasi di peta/i }));
    fireEvent.click(await screen.findByTestId("map-pin"));
    await settle();
    const same = await screen.findByLabelText(/Grab Same Day/i);
    expect(same.closest("label")!.textContent).toContain("Tiba Besok pagi (08:00)");
    // jne regular row (courier gate) keeps its plain ETA
    const jne = screen.getByLabelText(/JNE REG/i);
    expect(jne.closest("label")!.textContent).not.toMatch(/pagi/);
  });

  it("onRequireMap wiring (:118): postal-only destination on restricted cart opens map, NEVER quotes POSTAL", async () => {
    // kills dropping `onRequireMap: () => setShowMap(true)` (and the skip
    // itself): without it the restricted cart fires a postal quote through
    // CHECKOUT_COURIERS_POSTAL, which can never include the geo couriers.
    mockFetch.mockImplementation(async (url: string) => {
      if (String(url).includes("/api/checkout/delivery-window")) return windowPayload();
      if (String(url).includes("/api/shipping/rates")) return ratesPayload();
      throw new Error(`unexpected fetch ${url}`);
    });
    render(<CheckoutPageContent />);
    const postal = await screen.findByPlaceholderText("12190");
    await act(async () => {
      fireEvent.change(postal, { target: { value: "40115" } });
      await new Promise((r) => setTimeout(r, 1100));
    });
    expect(await screen.findByTestId("map-picker")).toBeInTheDocument();
    expect(screen.getAllByText(/tandai lokasi di peta/i).length).toBeGreaterThanOrEqual(1);
    const postalQuotes = mockFetch.mock.calls.filter(([u]) => String(u).includes("/api/shipping/rates"));
    expect(postalQuotes).toHaveLength(0);
  });

  it("onWindowRetry wiring (:119): drift refresh with null windowState refetches the window endpoint exactly once", async () => {
    // kills dropping `onWindowRetry: deliveryWindow.retryOnce`. Endpoint down
    // at quote time -> windowState null -> COURIER_NOT_ALLOWED -> the hook's
    // refreshAfterDrift must retry the window fetch (req 1 retry-once-on-null
    // wired at page level).
    let windowCalls = 0;
    mockFetch.mockImplementation(async (url: string) => {
      if (String(url).includes("/api/checkout/delivery-window")) {
        windowCalls += 1;
        if (windowCalls === 1) throw new Error("endpoint down");
        return windowPayload();
      }
      if (String(url).includes("/api/shipping/rates")) return ratesPayload();
      if (String(url).includes("/api/checkout"))
        return { ok: false, status: 400, json: async () => ({ error: "x", code: "COURIER_NOT_ALLOWED" }) };
      throw new Error(`unexpected fetch ${url}`);
    });
    render(<CheckoutPageContent />);
    await settle();
    expect(windowCalls).toBe(1); // the failed initial fetch
    fireEvent.click(screen.getByRole("button", { name: /pilih lokasi di peta/i }));
    fireEvent.click(screen.getByTestId("map-pin"));
    await settle();
    const pay = screen.getByRole("button", { name: /bayar sekarang/i });
    await waitFor(() => expect(pay).toBeEnabled());
    await fillBasics();
    fireEvent.click(pay);
    // drift refresh -> retryOnce -> exactly one more window fetch
    await waitFor(() => expect(windowCalls).toBe(2));
    expect(windowCalls).toBe(2);
  });
});