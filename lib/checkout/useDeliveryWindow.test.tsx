/**
 * #248 req 1/2 (client): useDeliveryWindow fetch semantics —
 * retry-once (bounded), cutoff-crossing timer refetch at the ABSOLUTE cutoffAt.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useDeliveryWindow } from "./useDeliveryWindow";
import type { CartItem } from "@/lib/stores/cart";

const mockFetch = vi.fn();
global.fetch = mockFetch;


const cart: CartItem[] = [
  {
    variantId: "v1",
    productSlug: "gayo",
    productName: "Kopi Gayo",
    variantDescription: "250g",
    unitPrice: 100000,
    originalPrice: 100000,
    quantity: 1,
    shipWeightGrams: 250,
    image: "/x.png",
  },
];

function payload(over: Record<string, unknown> = {}) {
  return {
    ok: true,
    json: async () => ({
      window: "same_day",
      pastCutoff: false,
      cutoffAt: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString(),
      cutoffHour: 16,
      cutoffMinute: 0,
      morningPickupHour: 8,
      morningPickupMinute: 0,
      morningPickupDate: "2026-09-01",
      pickupIsTomorrow: true,
      // issue #251: the four new contract fields (required — a response
      // missing any of them is rejected as endpoint-down)
      instantAllowed: true,
      deferred: false,
      promiseText: "",
      orderSubsidy: 0,
      ...over,
    }),
  };
}

beforeEach(() => mockFetch.mockReset());

describe("useDeliveryWindow", () => {
  it("fetches once per distinct variantId-set; windowState identity-stable across re-renders", async () => {
    mockFetch.mockResolvedValue(payload());
    const { result, rerender } = renderHook(() => useDeliveryWindow(cart));
    // issue #251: windowState is now the five-primitive shape (the filter law
    // instantAllowed + badge-copy deferred/promiseText ride along)
    await waitFor(() =>
      expect(result.current.windowState).toEqual({
        window: "same_day",
        pastCutoff: false,
        instantAllowed: true,
        deferred: false,
        promiseText: "",
      })
    );
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const before = result.current.windowState;
    rerender();
    rerender();
    expect(result.current.windowState).toBe(before); // memoized on primitives
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("empty cart -> no fetch, null state", async () => {
    const { result } = renderHook(() => useDeliveryWindow([]));
    await act(async () => new Promise((r) => setTimeout(r, 10)));
    expect(mockFetch).not.toHaveBeenCalled();
    expect(result.current.windowState).toBeNull();
  });

  it("fetch failure -> null (no-op filtering); retryOnce refetches exactly once per call, stops after 2 consecutive failures", async () => {
    // modeled like the repo's other fetch tests: resolved { ok: false }
    // (the hook throws on !res.ok internally — same bounded path, and no
    // rejected promise escapes the test)
    mockFetch.mockImplementation(async () => ({ ok: false, status: 500, json: async () => ({}) }));
    const { result } = renderHook(() => useDeliveryWindow(cart));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 5));
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(result.current.windowState).toBeNull();

    // first manual retry -> refires (failure #2 -> consecutiveFailures=2)
    await act(async () => {
      result.current.retryOnce();
      await new Promise((r) => setTimeout(r, 5));
    });
    expect(mockFetch).toHaveBeenCalledTimes(2);

    // second failure reached: further retryOnce calls are NO-OPS (bounded)
    await act(async () => {
      result.current.retryOnce();
      result.current.retryOnce();
      await new Promise((r) => setTimeout(r, 5));
    });
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("in-flight guard: retryOnce while a fetch is pending does not stack", async () => {
    let resolve!: (v: unknown) => void;
    mockFetch.mockReturnValue(new Promise((r) => (resolve = r)));
    const { result } = renderHook(() => useDeliveryWindow(cart));
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    act(() => result.current.retryOnce()); // in flight -> ignored
    expect(mockFetch).toHaveBeenCalledTimes(1);
    resolve(payload());
    await waitFor(() => expect(result.current.windowState).not.toBeNull());
  });

  it("malformed payload treated as endpoint down (null), not an undefined window", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({ garbage: true }) });
    const { result } = renderHook(() => useDeliveryWindow(cart));
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current.windowState).toBeNull());
    await waitFor(() => expect(result.current.info).toBeNull());
  });

  // shape-validation arms must each have their own failing test — pass 3
  // showed deleting ANY single clause of the guard (here: pastCutoff) kept
  // the whole suite green. payload() embeds the body behind json(), so
  // mutate a raw body copy and serve it directly.
  it.each([
    ["missing pastCutoff", (p: Record<string, unknown>) => { delete p.pastCutoff; }] as const,
    ["pastCutoff non-boolean", (p: Record<string, unknown>) => { p.pastCutoff = "nope"; }] as const,
    ["missing cutoffAt", (p: Record<string, unknown>) => { delete p.cutoffAt; }] as const,
    ["unknown window value", (p: Record<string, unknown>) => { p.window = "midnight"; }] as const,
    // issue #251: the four new fields are part of the contract — a stale
    // server omitting any of them must be treated as endpoint-down, never
    // rendered (undefined deferred would suppress badges, undefined
    // orderSubsidy would silently zero the totals line).
    ["missing instantAllowed", (p: Record<string, unknown>) => { delete p.instantAllowed; }] as const,
    ["instantAllowed non-boolean", (p: Record<string, unknown>) => { p.instantAllowed = 1; }] as const,
    ["missing deferred", (p: Record<string, unknown>) => { delete p.deferred; }] as const,
    ["deferred non-boolean", (p: Record<string, unknown>) => { p.deferred = "yes"; }] as const,
    ["missing promiseText", (p: Record<string, unknown>) => { delete p.promiseText; }] as const,
    ["promiseText non-string", (p: Record<string, unknown>) => { p.promiseText = null; }] as const,
    ["missing orderSubsidy", (p: Record<string, unknown>) => { delete p.orderSubsidy; }] as const,
    ["orderSubsidy non-number", (p: Record<string, unknown>) => { p.orderSubsidy = "10000"; }] as const,
  ])("shape validation rejects %s -> null (endpoint-down semantics)", async (label: string, mutate: (p: Record<string, unknown>) => void) => {
    const body: Record<string, unknown> = {
      window: "same_day",
      pastCutoff: false,
      cutoffAt: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString(),
      cutoffHour: 16,
      cutoffMinute: 0,
      morningPickupHour: 8,
      morningPickupMinute: 0,
      morningPickupDate: "2026-09-01",
      pickupIsTomorrow: true,
      instantAllowed: true,
      deferred: false,
      promiseText: "",
      orderSubsidy: 0,
    };
    mutate(body);
    mockFetch.mockResolvedValue({ ok: true, json: async () => body });
    const { result } = renderHook(() => useDeliveryWindow(cart));
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current.windowState).toBeNull());
  });
});

describe("useDeliveryWindow — cutoff-crossing timer", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("refetches once at cutoffAt (+1s grace) while pastCutoff=false; never arms when already past", async () => {
    const cutoff = new Date(Date.now() + 60_000).toISOString();
    mockFetch.mockResolvedValue(payload({ cutoffAt: cutoff, pastCutoff: false }));
    const { result } = renderHook(() => useDeliveryWindow(cart));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5);
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(result.current.windowState?.pastCutoff).toBe(false);

    // before the cutoff: silence
    await act(async () => {
      await vi.advanceTimersByTimeAsync(55_000);
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // cross cutoffAt + 1s grace -> exactly one refetch
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("past-cutoff response never arms the timer", async () => {
    const cutoff = new Date(Date.now() - 1000).toISOString();
    mockFetch.mockResolvedValue(payload({ cutoffAt: cutoff, pastCutoff: true }));
    renderHook(() => useDeliveryWindow(cart));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5);
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});
