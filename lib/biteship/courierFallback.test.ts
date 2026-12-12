/**
 * Regression tests for issue #200 — courier fallback on terminal retry failure.
 * Covers the three test mandates from the issue: fallback selection order,
 * budget guard (never silently exceed the paid shipping cost), and the
 * downgrade/customer-notification path.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { BiteshipPricing } from '@/lib/types/shipping';

vi.mock('next/headers', () => ({
  cookies: vi.fn(() => ({ getAll: () => [], set: vi.fn() })),
}));

const { mockFrom, mockFetchRates, mockCreateDraft, mockOpsAlert, mockGetShopSettings, mockInstantAllowedNow } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockFetchRates: vi.fn(),
  mockCreateDraft: vi.fn(),
  mockOpsAlert: vi.fn().mockResolvedValue(undefined),
  mockGetShopSettings: vi.fn(),
  mockInstantAllowedNow: vi.fn(),
}));

vi.mock('@/lib/shop/settings', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/shop/settings')>();
  return {
    ...actual,
    getShopSettings: (...args: unknown[]) => mockGetShopSettings(...args),
    instantAllowedNow: (...args: unknown[]) => mockInstantAllowedNow(...args),
  };
});

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseAdminClient: () => ({ from: mockFrom }),
}));

vi.mock('@/lib/biteship/rates', () => ({
  fetchBiteshipRates: (...args: unknown[]) => mockFetchRates(...args),
  findRateMatch: vi.fn(),
}));

vi.mock('@/lib/biteship/createDraft', () => ({
  createBiteshipDraft: (...args: unknown[]) => mockCreateDraft(...args),
}));

vi.mock('@/lib/telegram/opsAlert', () => ({
  sendOpsAlert: (...args: unknown[]) => mockOpsAlert(...args),
}));

import {
  rankFallbackCandidates,
  autoApplicableCandidates,
  formatCandidatesForAlert,
  attemptCourierFallback,
  type RankedCandidate,
} from './courierFallback';

function rate(
  courier: string,
  service: string,
  price: number,
  serviceType?: string,
  duration = '1 - 2 days'
): BiteshipPricing {
  return {
    courier_code: courier,
    courier_name: courier.toUpperCase(),
    courier_service_code: service,
    courier_service_name: service,
    service_type: serviceType,
    duration,
    price,
    currency: 'IDR',
  };
}

// Incident-shaped lane (AGR-20260928-97YXK5): customer paid Rp 23.000 for
// grab/same_day; live alternatives below.
const LANE = [
  rate('grab', 'same_day', 23000, 'same_day', '4-8 hours'), // the failed selection itself
  rate('grab', 'instant_car', 20000, 'instant', '1-2 hours'), // tier 1, in budget
  rate('gojek', 'same_day', 34000, 'same_day', '4-8 hours'), // tier 2, OVER budget
  rate('jne', 'yes', 18000, 'standard', '1 day'), // tier 3 (SLA downgrade)
  rate('sicepat', 'best', 14000, 'standard', '1 day'), // tier 3, cheaper
  rate('jne', 'reg', 10000, 'standard', '2 - 3 days'), // tier 3, cheapest
];

const SELECTED = { courierCode: 'grab', serviceCode: 'same_day', budget: 23000 };

describe('rankFallbackCandidates (#200 A3: price first, tier second)', () => {
  it('orders by cheapest first, tier as tiebreaker', () => {
    const ranked = rankFallbackCandidates(LANE, SELECTED);
    // price-first: jne/reg 10k (tier 3) comes first; grab/instant_car 20k (tier 1) ranks later
    expect(ranked[0].rate.courier_code).toBe('jne');
    expect(ranked[0].rate.courier_service_code).toBe('reg');
    expect(ranked[0].rate.price).toBe(10000);
    expect(ranked.map((c) => c.rate.price)).toEqual([10000, 14000, 18000, 20000, 34000]);
    // tier order follows price: tier 3 × 3 (cheapest), tier 1 (mid-price), tier 2 (most expensive)
    expect(ranked.map((c) => c.tier)).toEqual([3, 3, 3, 1, 2]);
    // grab/instant_car is auto-applicable (tier 1 AND within budget)
    const grab = ranked.find((c) => c.rate.courier_code === 'grab');
    expect(grab!.withinBudget).toBe(true);
    expect(grab!.tier).toBe(1);
  });

  it('excludes the failed courier/service pair itself', () => {
    const ranked = rankFallbackCandidates(LANE, SELECTED);
    expect(
      ranked.some((c) => c.rate.courier_code === 'grab' && c.rate.courier_service_code === 'same_day')
    ).toBe(false);
  });

  it('marks over-budget rates withinBudget:false but keeps them in the ranking for the human alert', () => {
    const ranked = rankFallbackCandidates(LANE, SELECTED);
    const gojek = ranked.find((c) => c.rate.courier_code === 'gojek')!;
    expect(gojek.withinBudget).toBe(false);
    const grab = ranked.find((c) => c.rate.courier_code === 'grab')!;
    expect(grab.withinBudget).toBe(true);
  });

  it('unknown/missing service_type classifies as reguler (tier 3, never auto)', () => {
    const ranked = rankFallbackCandidates(
      [rate('anteraja', 'reg', 9000, undefined)],
      SELECTED
    );
    expect(ranked[0].tier).toBe(3);
  });

  it('same-courier REGULER service is tier 3, not a silent tier-1 swap (A2/A3)', () => {
    // grab/reg after grab/same_day died is the same brand but an SLA
    // downgrade: needs human clearance + customer notification, never
    // auto-booked silently.
    const ranked = rankFallbackCandidates(
      [rate('grab', 'reg', 12000, 'standard', '2 - 3 days')],
      SELECTED
    );
    expect(ranked[0].tier).toBe(3);
    expect(autoApplicableCandidates(ranked)).toHaveLength(0);
  });

  it('same-courier same-day-instant service is tier 1 (silent swap, A2)', () => {
    const ranked = rankFallbackCandidates(
      [rate('grab', 'instant', 19000, 'instant', '1-2 hours')],
      SELECTED
    );
    expect(ranked[0].tier).toBe(1);
  });
});

describe('rankFallbackCandidates — #251 class law (instantAllowed / deferred)', () => {
  const PAIR = { courierCode: 'grab', serviceCode: 'instant', budget: 20000 };

  it('instantAllowed=false removes ONLY instant — same_day is never demoted (old past-cutoff drop-same_day law is gone)', () => {
    // same_day window, staff absent: base set [instant, same_day] minus
    // instant → [same_day]. The grab/instant rate dies even though it is the
    // same courier (a tier-1 swap is still outside the allowed set).
    const ranked = rankFallbackCandidates(
      [
        rate('gojek', 'sameday', 14000, 'same_day', '4-8 hours'),
        rate('grab', 'instant_car', 13000, 'instant', '1-2 hours'),
        rate('jne', 'reg', 9000, 'standard', '2 - 3 days'),
      ] as never,
      PAIR,
      'same_day',
      { instantAllowed: false }
    );
    const byPair = new Map(ranked.map((c) => [`${c.rate.courier_code}/${c.rate.courier_service_code}`, c]));
    expect(byPair.get('gojek/sameday')!.tier).toBe(2); // NOT dropped past any cutoff
    expect(byPair.get('grab/instant_car')!.tier).toBe(3); // instant filtered when staff absent
    expect(byPair.get('jne/reg')!.tier).toBe(3);
    const auto = autoApplicableCandidates(ranked).map((c) => c.rate.courier_code);
    expect(auto).toEqual(['gojek']);
  });

  it('instantAllowed defaults to true — 3-arg calls keep instant quotable', () => {
    const ranked = rankFallbackCandidates(
      [rate('grab', 'instant_car', 15000, 'instant', '1-2 hours')] as never,
      PAIR,
      'same_day'
    );
    expect(ranked[0].tier).toBe(1);
  });

  it('deferred=true ranks the same_day class ONLY — any non-same_day-class rate is tier 3', () => {
    // Deferred orders book scheduled; an instant rate (even the same courier,
    // a would-be tier-1 silent swap) can never serve it. Unknown type fails
    // closed to tier 3 too.
    const ranked = rankFallbackCandidates(
      [
        rate('grab', 'instant_car', 15000, 'instant', '1-2 hours'),
        rate('gojek', 'sameday', 17000, 'same_day', '4-8 hours'),
        rate('jne', 'reg', 9000, 'standard', '2 - 3 days'),
        rate('sicepat', 'best', 8000, undefined),
      ] as never,
      { courierCode: 'grab', serviceCode: 'same_day', budget: 20000 },
      'standard',
      { deferred: true }
    );
    const byPair = new Map(ranked.map((c) => [`${c.rate.courier_code}/${c.rate.courier_service_code}`, c]));
    expect(byPair.get('grab/instant_car')!.tier).toBe(3); // would be tier 1 pre-#251
    expect(byPair.get('gojek/sameday')!.tier).toBe(2);
    expect(byPair.get('jne/reg')!.tier).toBe(3);
    expect(byPair.get('sicepat/best')!.tier).toBe(3); // absent type fail-closed
    const auto = autoApplicableCandidates(ranked).map((c) => c.rate.courier_code);
    expect(auto).toEqual(['gojek']);
  });

  it('deferred overrides the window base set entirely (window arg ignored for class law)', () => {
    // Even under the restrictive instant window, deferred only admits
    // same_day-class rates — the deferred flag wins.
    const ranked = rankFallbackCandidates(
      [
        rate('gojek', 'instant', 14000, 'instant'),
        rate('gojek', 'sameday', 15000, 'sameday'),
      ] as never,
      { courierCode: 'grab', serviceCode: 'same_day', budget: 20000 },
      'instant',
      { deferred: true, instantAllowed: true }
    );
    const tiers = new Map(ranked.map((c) => [c.rate.courier_service_code, c.tier]));
    expect(tiers.get('instant')).toBe(3);
    expect(tiers.get('sameday')).toBe(2);
  });
});

describe('autoApplicableCandidates (#200 money model + A3)', () => {
  it('auto-applies only tier 1/2 within budget — never tier 3, never over budget', () => {
    const auto = autoApplicableCandidates(rankFallbackCandidates(LANE, SELECTED));
    expect(auto).toHaveLength(1);
    expect(auto[0].rate.courier_code).toBe('grab');
    expect(auto[0].rate.courier_service_code).toBe('instant_car');
  });

  it('admits a within-budget tier 2 from another courier', () => {
    const auto = autoApplicableCandidates(
      rankFallbackCandidates(
        [rate('sicepat', 'gokil', SELECTED.budget, 'same_day')],
        SELECTED
      )
    );
    expect(auto.map((c) => c.tier)).toEqual([2]);
  });

  it('a rate priced exactly at the paid shipping cost is within budget', () => {
    const auto = autoApplicableCandidates(
      rankFallbackCandidates([rate('gojek', 'same_day', 23000, 'same_day')], SELECTED)
    );
    expect(auto).toHaveLength(1);
  });
});

describe('formatCandidatesForAlert', () => {
  it('renders code, price, ETD and per-tier flags', () => {
    const ranked = rankFallbackCandidates(LANE, SELECTED);
    const out = formatCandidatesForAlert(ranked);
    expect(out).toContain('grab/instant_car');
    expect(out).toContain('gojek/same_day');
    expect(out).toContain('DI ATAS budget');
    expect(out).toContain('REGULER-perlu clearance');
    expect(out).toContain('kurir sama');
  });

  it('says so when there are no alternatives at all', () => {
    expect(formatCandidatesForAlert([])).toBe('tidak ada alternatif dari re-quote');
  });

  it('caps the list at max (Hick: a human reads this in seconds)', () => {
    const many: RankedCandidate[] = Array.from({ length: 12 }, (_, i) => ({
      rate: rate(`c${i}`, 'svc', 1000 + i, 'standard'),
      tier: 3,
      withinBudget: true,
    }));
    expect(formatCandidatesForAlert(many, 8).split('\n')).toHaveLength(8);
  });
});

// ---- attemptCourierFallback (integration with mocked deps) ----

const ORDER_ROW = {
  id: 'order-1',
  order_number: 'AGR-20260928-97YXK5',
  customer_name: 'Budi',
  customer_phone: '081234567890',
  payment_status: 'paid',
  shipping_courier: 'grab',
  shipping_service: 'same_day',
  shipping_cost: 23000,
  shipping_etd: '4-8 hours',
  // Issue #251: both columns ride the fallback order select now. Defaults
  // here keep the pre-#251 money/window behavior for the #200 tests.
  shipping_subsidy_applied: null as number | null,
  delivery_deferred: false as boolean | null,
  shipping_address: {
    recipient_name: 'Budi',
    phone: '081234567890',
    address_line: 'Jl. Kemang Raya 1',
    postal_code: '12730',
    latitude: -6.26,
    longitude: 106.82,
  },
};

function chain(value: unknown, error: unknown = null) {
  const result = Object.assign(Promise.resolve({ data: value, error }), {
    eq: vi.fn(),
    is: vi.fn(),
    select: vi.fn(),
    single: vi.fn().mockResolvedValue({ data: value, error }),
    maybeSingle: vi.fn().mockResolvedValue({ data: value, error }),
  });
  result.eq.mockReturnValue(result);
  result.is.mockReturnValue(result);
  result.select.mockReturnValue(result);
  return result;
}

const UPDATE_CALLS: Record<string, unknown>[] = [];

function installSupabase(orderRow: unknown = ORDER_ROW, items: unknown[] = [
  { product_name: 'Coffee', unit_price: 150000, quantity: 1, ship_weight_grams: 500 },
]) {
  UPDATE_CALLS.length = 0;
  mockFrom.mockImplementation((table: string) => {
    if (table === 'ecom_order_items') {
      const c = chain(items);
      return { select: () => c };
    }
    return {
      select: () => {
        const c = chain(null);
        c.eq.mockImplementation(() => {
          const inner = chain(orderRow);
          return inner;
        });
        return c;
      },
      update: (payload: Record<string, unknown>) => {
        UPDATE_CALLS.push(payload);
        return chain(null);
      },
    };
  });
}

describe('attemptCourierFallback (#200: re-quote, pick, book, notify)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // #251: staffed-hours state — staffed by default so the #200 tests keep
    // their pre-#251 tiering; individual #251 tests override.
    mockGetShopSettings.mockResolvedValue({
      openHour: 9, openMinute: 0, closeHour: 18, closeMinute: 0, workingDaysIso: [1, 2, 3, 4, 5, 6],
    });
    mockInstantAllowedNow.mockReturnValue(true);
    installSupabase();
    mockFetchRates.mockResolvedValue(LANE);
    mockCreateDraft.mockResolvedValue(undefined);
  });

  it('books the top auto-applicable candidate and returns applied', async () => {
    const out = await attemptCourierFallback('order-1');
    expect(out.kind).toBe('applied');
    expect(mockCreateDraft).toHaveBeenCalledTimes(1);
    const [orderId, refId] = mockCreateDraft.mock.calls[0];
    expect(orderId).toBe('order-1');
    expect(refId).toMatch(/^order-1--fallback-\d+-1$/);
    // The swap persisted BEFORE drafting is the tier-1 candidate.
    expect(out.kind === 'applied' && out.applied.rate.courier_service_code).toBe('instant_car');
  });

  it('BUDGET GUARD: never books an over-budget or tier-3 courier without a human', async () => {
    // Lane where the only alternatives are tier 3 (reguler) or over budget.
    mockFetchRates.mockResolvedValue([
      rate('grab', 'same_day', 23000, 'same_day'),
      rate('gojek', 'same_day', 34000, 'same_day'),
      rate('jne', 'reg', 10000, 'standard'),
    ]);
    const out = await attemptCourierFallback('order-1');
    expect(out.kind).toBe('no_candidates');
    expect(mockCreateDraft).not.toHaveBeenCalled();
    if (out.kind !== 'no_candidates') return;
    expect(out.reason).toBe('no in-budget tier 1/2 alternative');
    // Ranked list still carries every alternative (flagged) for the alert.
    expect(out.ranked.some((c) => c.rate.courier_code === 'gojek' && !c.withinBudget)).toBe(true);
    expect(out.ranked.every((c) => c.tier === 3 || !c.withinBudget)).toBe(true);
  });

  it('CUSTOMER NOTIFICATION (A2/A4): a tier-2 swap alert carries the pre-filled WA link', async () => {
    mockFetchRates.mockResolvedValue([
      rate('grab', 'same_day', 23000, 'same_day'),
      rate('sicepat', 'gokil', 20000, 'same_day', '6-8 hours'),
    ]);
    const out = await attemptCourierFallback('order-1');
    expect(out.kind).toBe('applied');
    expect(mockOpsAlert).toHaveBeenCalledTimes(1);
    const issue = mockOpsAlert.mock.calls[0][0].issue as string;
    expect(issue).toContain('kirim WA ke pelanggan');
    expect(issue).toContain('https://wa.me/');
    expect(decodeURIComponent(issue)).toContain('pindahkan ke kurir');
  });

  it('tier-1 same-courier swap stays silent to the customer (A2) — no WA link in the alert', async () => {
    const out = await attemptCourierFallback('order-1');
    expect(out.kind).toBe('applied');
    const issue = mockOpsAlert.mock.calls[0][0].issue as string;
    expect(issue).toContain('FALLBACK KURIR:');
    expect(issue).not.toContain('wa.me');
  });

  it('stops the pass when the swap guard matches 0 rows (concurrent chain stored a draft)', async () => {
    // update().is().select() resolving [] = the .is(biteship_draft_id null)
    // guard lost the race. Drafting anyway would stack a second shipment on
    // top of the other chain's draft.
    mockFrom.mockImplementation((table: string) => {
      if (table === 'ecom_order_items') {
        const c = chain([{ product_name: 'Coffee', unit_price: 150000, quantity: 1, ship_weight_grams: 500 }]);
        return { select: () => c };
      }
      return {
        select: () => {
          const c = chain(null);
          c.eq.mockImplementation(() => chain(ORDER_ROW));
          return c;
        },
        update: () => {
          const c = chain(null);
          c.eq.mockReturnValue(c);
          c.is.mockReturnValue(c);
          c.select.mockResolvedValue({ data: [], error: null });
          return c;
        },
      };
    });

    const out = await attemptCourierFallback('order-1');
    expect(out.kind).toBe('no_candidates');
    if (out.kind !== 'no_candidates') return;
    expect(out.reason).toContain('concurrently');
    expect(mockCreateDraft).not.toHaveBeenCalled();
  });

  it('tries the next candidate when drafting fails, restoring the original pair first', async () => {
    mockFetchRates.mockResolvedValue([
      rate('grab', 'instant_car', 20000, 'instant'),
      rate('sicepat', 'gokil', 21000, 'same_day'),
    ]);
    mockCreateDraft
      .mockRejectedValueOnce(new Error('[createBiteshipDraft] Biteship draft API error'))
      .mockResolvedValue(undefined);

    const out = await attemptCourierFallback('order-1');
    expect(out.kind).toBe('applied');
    if (out.kind !== 'applied') return;
    expect(out.applied.rate.courier_code).toBe('sicepat');
    expect(out.tried).toHaveLength(2);
    // After the first failure the row is restored to what the customer bought.
    const restore = UPDATE_CALLS.find(
      (u) => u.shipping_courier === 'grab' && u.shipping_service === 'same_day' && UPDATE_CALLS.indexOf(u) > UPDATE_CALLS.findIndex((x) => x.shipping_courier === 'grab' && x.shipping_service === 'instant_car')
    );
    expect(restore).toBeTruthy();
  });

  it('all candidates fail → all_failed with tried list, no alert spam', async () => {
    mockFetchRates.mockResolvedValue([
      rate('grab', 'instant_car', 20000, 'instant'),
      rate('sicepat', 'gokil', 21000, 'same_day'),
    ]);
    mockCreateDraft.mockRejectedValue(new Error('Biteship down'));
    const out = await attemptCourierFallback('order-1');
    expect(out.kind).toBe('all_failed');
    if (out.kind !== 'all_failed') return;
    expect(out.tried).toHaveLength(2);
    expect(mockOpsAlert).not.toHaveBeenCalled();
  });

  it('skips the fallback entirely for a non-paid order (money model)', async () => {
    installSupabase({ ...ORDER_ROW, payment_status: 'expired' });
    const out = await attemptCourierFallback('order-1');
    expect(out.kind).toBe('no_candidates');
    if (out.kind !== 'no_candidates') return;
    expect(out.reason).toContain("payment_status is 'expired'");
    expect(mockFetchRates).not.toHaveBeenCalled();
  });

  it('re-quote failure degrades to no_candidates instead of throwing', async () => {
    mockFetchRates.mockRejectedValue(new Error('[biteship/rates] Biteship returned 500'));
    const out = await attemptCourierFallback('order-1');
    expect(out.kind).toBe('no_candidates');
    if (out.kind !== 'no_candidates') return;
    expect(out.reason).toContain('re-quote failed');
    expect(mockCreateDraft).not.toHaveBeenCalled();
  });

  it('caps auto-booked alternative drafts at MAX_FALLBACK_ATTEMPTS (3)', async () => {
    mockFetchRates.mockResolvedValue([
      rate('grab', 'instant_car', 12000, 'instant'),
      rate('sicepat', 'gokil', 13000, 'same_day'),
      rate('gojek', 'instant_car', 14000, 'instant'),
      rate('lalamove', 'instant', 15000, 'instant'),
    ]);
    mockCreateDraft.mockRejectedValue(new Error('Biteship down'));
    const out = await attemptCourierFallback('order-1');
    expect(mockCreateDraft).toHaveBeenCalledTimes(3);
    expect(out.kind).toBe('all_failed');
  });

  it('missing courier on the order short-circuits without a re-quote', async () => {
    installSupabase({ ...ORDER_ROW, shipping_courier: null });
    const out = await attemptCourierFallback('order-1');
    expect(out.kind).toBe('no_candidates');
    expect(mockFetchRates).not.toHaveBeenCalled();
  });

  it('re-quotes with origin geo present using the geo courier list (parity with checkout)', async () => {
    await attemptCourierFallback('order-1');
    expect(mockFetchRates).toHaveBeenCalledTimes(1);
    const params = mockFetchRates.mock.calls[0][0];
    expect(params.couriers).toBe('anteraja,jne,sicepat,lalamove,grab,gojek');
    expect(typeof params.originLatitude).toBe('number');
    expect(params.destinationLatitude).toBe(-6.26);
  });

  // ---- #251: GROSS budget + staffed-hours/deferred threading ----

  it('#251: fully-subsidized order budgets GROSS again (net 0 + applied 20000)', async () => {
    // shipping_cost 0 with subsidy_applied 20000: the pre-#251 net budget (0)
    // routed every candidate to the human alert; gross re-adds the committed
    // subsidy so the instant swap auto-books again.
    installSupabase({ ...ORDER_ROW, shipping_cost: 0, shipping_subsidy_applied: 20000 });
    mockFetchRates.mockResolvedValue([
      rate('grab', 'same_day', 23000, 'same_day'),
      rate('gojek', 'instant', 20000, 'instant'),
    ]);
    const out = await attemptCourierFallback('order-1');
    expect(out.kind).toBe('applied');
    if (out.kind !== 'applied') return;
    expect(out.applied.rate.price).toBe(20000);
    expect(out.applied.rate.courier_code).toBe('gojek');
  });

  it('#251: subsidy_applied 0 keeps the old net budget — over-net candidate stays flagged, not booked', async () => {
    installSupabase({ ...ORDER_ROW, shipping_subsidy_applied: 0 });
    mockFetchRates.mockResolvedValue([
      rate('grab', 'same_day', 23000, 'same_day'),
      rate('gojek', 'instant', 24000, 'instant'), // Rp 1.000 above the net 23000
    ]);
    const out = await attemptCourierFallback('order-1');
    expect(out.kind).toBe('no_candidates');
    if (out.kind !== 'no_candidates') return;
    expect(out.reason).toBe('no in-budget tier 1/2 alternative');
    const gojek = out.ranked.find((c) => c.rate.courier_code === 'gojek')!;
    expect(gojek.withinBudget).toBe(false);
    expect(mockCreateDraft).not.toHaveBeenCalled();
  });

  it('#251: missing subsidy_applied (null) budgets net, same as pre-#251', async () => {
    // ORDER_ROW ships shipping_subsidy_applied: null — LANE's grab/instant_car
    // 20000 is within the net 23000 budget exactly as before.
    const out = await attemptCourierFallback('order-1');
    expect(out.kind).toBe('applied');
    if (out.kind !== 'applied') return;
    expect(out.applied.rate.courier_service_code).toBe('instant_car');
  });

  it('#251: deferred order re-quotes on the same_day class ONLY — instant candidate never auto-applied', async () => {
    installSupabase({ ...ORDER_ROW, delivery_deferred: true });
    mockFetchRates.mockResolvedValue([
      rate('grab', 'same_day', 23000, 'same_day'),
      rate('grab', 'instant_car', 20000, 'instant'), // tier 1 pre-#251, in budget
      rate('gojek', 'sameday', 21000, 'same_day'),   // tier 2, in budget
    ]);
    const out = await attemptCourierFallback('order-1');
    expect(out.kind).toBe('applied');
    if (out.kind !== 'applied') return;
    expect(out.applied.rate.courier_code).toBe('gojek');
    expect(out.applied.rate.service_type).toBe('same_day');
    expect(out.applied.tier).toBe(2);
  });

  it('#251: instantAllowedNow=false (staff absent) demotes instant rates — the applied swap is same_day', async () => {
    mockInstantAllowedNow.mockReturnValue(false);
    mockFetchRates.mockResolvedValue([
      rate('grab', 'same_day', 23000, 'same_day'),
      rate('grab', 'instant_car', 20000, 'instant'), // would win tier 1 when staffed
      rate('gojek', 'sameday', 22000, 'same_day'),
    ]);
    const out = await attemptCourierFallback('order-1');
    expect(out.kind).toBe('applied');
    if (out.kind !== 'applied') return;
    expect(out.applied.rate.service_type).toBe('same_day');
  });

  // ---- #248 req 7: window-aware tier demotion ----
  it("#248: instant-window order demotes same_day candidates to tier 3 (never auto-applicable)", () => {
    // failed pair is grab/same_day; candidates EXCLUDE it (same-courier
    // instan survivors, cross-courier instan, an unknown-type row)
    const candidates = [
      rate('gojek', 'instant', 14000, 'instant'),  // tier 2: instan, allowed
      rate('grab', 'instant', 16000, 'INSTANT'),   // tier 1: same courier, spelling variant
      rate('lalamove', 'car', 13000, 'same_day'),  // same_day class outside instant window -> tier 3
      rate('jne', 'reg', 12500, undefined),        // absent type -> regular -> tier 3 (fail-closed)
    ];
    const ranked = rankFallbackCandidates(candidates as never, {
      courierCode: 'grab',
      serviceCode: 'same_day',
      budget: 20000,
    }, 'instant');
    const byPair = new Map(ranked.map((c) => [`${c.rate.courier_code}/${c.rate.courier_service_code}`, c]));
    expect(byPair.get('grab/instant')!.tier).toBe(1);
    expect(byPair.get('gojek/instant')!.tier).toBe(2);
    expect(byPair.get('lalamove/car')!.tier).toBe(3); // would be tier 2 under standard
    expect(byPair.get('jne/reg')!.tier).toBe(3);
    const auto = autoApplicableCandidates(ranked).map((c) => `${c.rate.courier_code}/${c.rate.courier_service_code}`);
    expect(auto.sort()).toEqual(['gojek/instant', 'grab/instant']);
  });

  it("#248: absent service_type fails closed for restricted windows, unchanged for standard default", () => {
    const candidates = [rate('gojek', 'sameday', 12000, undefined)];
    const restricted = rankFallbackCandidates(candidates as never, {
      courierCode: 'grab', serviceCode: 'instant', budget: 20000,
    }, 'same_day');
    expect(restricted[0].tier).toBe(3); // unknown -> regular -> demoted
    const standard = rankFallbackCandidates(candidates as never, {
      courierCode: 'grab', serviceCode: 'instant', budget: 20000,
    });
    expect(standard[0].tier).toBe(3); // regular vs selected instant pair: pre-existing tier 3
    // same_day-typed rate under standard window: tier 2 exactly as today
    const stdTyped = rankFallbackCandidates([rate('gojek', 'sameday', 12000, 'same_day')] as never, {
      courierCode: 'grab', serviceCode: 'instant', budget: 20000,
    });
    expect(stdTyped[0].tier).toBe(2);
  });
});

// ---- #248 req 7: the attemptCourierFallback INTEGRATION seam. The direct
// rankFallbackCandidates tests above do NOT prove attemptCourierFallback
// threads the resolved window (deleting its 3rd arg is mutation-invisible
// without these) nor that a resolver throw reaches the alert path. ----
describe('attemptCourierFallback — #248 window threading (integration)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    UPDATE_CALLS.length = 0;
    mockGetShopSettings.mockResolvedValue({
      openHour: 9, openMinute: 0, closeHour: 18, closeMinute: 0, workingDaysIso: [1, 2, 3, 4, 5, 6],
    });
    mockInstantAllowedNow.mockReturnValue(true);
  });
  function windowedChain(value: unknown, error: unknown = null) {
    const c = Object.assign(Promise.resolve({ data: value, error }), {
      select: vi.fn(),
      eq: vi.fn(),
      in: vi.fn(),
      is: vi.fn(),
      single: vi.fn(),
      maybeSingle: vi.fn(),
    });
    c.select.mockReturnValue(c);
    c.eq.mockReturnValue(c);
    c.in.mockReturnValue(c);
    c.is.mockReturnValue(c);
    c.single.mockResolvedValue({ data: value, error });
    c.maybeSingle.mockResolvedValue({ data: value, error });
    return c;
  }

  // ecom_order_items is queried TWICE per attempt (the function's own rows
  // for the re-quote FIRST, then getOrderDeliveryWindow's variant_id
  // projection) — itemsErrorOn=2 fails only the RESOLVER's query.
  function installWindowed(opts: {
    window: 'instant' | 'standard';
    itemsErrorOn?: 2;
  }) {
    UPDATE_CALLS.length = 0;
    let itemsCalls = 0;
    mockFrom.mockImplementation((table: string) => {
      if (table === 'ecom_orders') {
        return {
          select: () => windowedChain(ORDER_ROW),
          update: (payload: Record<string, unknown>) => {
            UPDATE_CALLS.push(payload);
            return windowedChain([{ id: 'order-1' }]);
          },
        };
      }
      if (table === 'ecom_order_items') {
        return {
          select: () => {
            itemsCalls += 1;
            const fail = opts.itemsErrorOn === 2 && itemsCalls === 2;
            return windowedChain(
              fail
                ? null
                : [{ variant_id: 'v1', product_name: 'Coffee', unit_price: 150000, quantity: 1, ship_weight_grams: 500 }],
              fail ? { message: '42703 column products.delivery_window does not exist' } : null
            );
          },
        };
      }
      if (table === 'product_variants') {
        return { select: () => windowedChain([{ id: 'v1', product_id: 'p1' }]) };
      }
      if (table === 'products') {
        return {
          select: () => windowedChain([{ id: 'p1', delivery_window: opts.window }]),
        };
      }
      return { select: () => windowedChain(null), update: () => windowedChain(null) };
    });
  }

  it('instant-window order: in-budget same_day candidate is demoted — applied is always instan', async () => {
    installWindowed({ window: 'instant' });
    mockFetchRates.mockResolvedValue([
      ...LANE,
      // tier 2 (cross-courier) and IN budget: under a standard window this
      // would be auto-appliable; the threaded instant window must veto it
      rate('sicepat', 'sameday_alt', 19000, 'same_day', '4-8 hours'),
    ]);
    mockCreateDraft.mockResolvedValue(undefined);
    const out = await attemptCourierFallback('order-1');
    expect(out.kind).toBe('applied');
    if (out.kind === 'applied') {
      expect(out.applied.rate.service_type).toMatch(/instant/i);
      expect(out.applied.rate.courier_service_code).not.toMatch(/same_?day/i);
    }
  });

  it('window resolver throw -> no_candidates with the window-reason, never books a draft', async () => {
    installWindowed({ window: 'standard', itemsErrorOn: 2 });
    mockFetchRates.mockResolvedValue(LANE);
    const out = await attemptCourierFallback('order-1');
    expect(out.kind).toBe('no_candidates');
    if (out.kind === 'no_candidates') {
      expect(out.reason).toMatch(/window resolver failed/);
    }
    expect(mockCreateDraft).not.toHaveBeenCalled();
  });
});
