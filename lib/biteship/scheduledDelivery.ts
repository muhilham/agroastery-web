/**
 * Schedule-aware Biteship delivery type selection (issue #212).
 *
 * When a Grab/Gojek **same-day** order is placed after operating hours, Biteship's
 * courier rejects it because no drivers are available. Instead of hard-hiding this
 * option (P0) or creating duplicate manual work (the current retry exhaustion path),
 * we auto-schedule for next-morning pickup. The courier/service stay exactly what
 * the customer chose — only the dispatch timing shifts.
 *
 * Instant services (GrabExpress/GoSend) and Lalamove operate 24/7 in Jakarta and are
 * NOT subject to any cutoff — they always use \`delivery_type: 'now'\`.
 *
 * Flow:
 * 1. Is selected courier Grab/Gojek with same_day service? → Check WIB cutoff (16:00).
 *    If past cutoff → schedule for next business morning 08:00.
 * 2. Otherwise → normal \`delivery_type: 'now'\` dispatch.
 */

// ---- Cutoff config via env vars (overridable per season, vendor negotiation) ----
import type { DeliveryWindow } from "@/lib/shipping/deliveryWindow";
import type { ShopSettingsShape } from "@/lib/shop/settings";
import { DEFAULT_SHOP_SETTINGS } from "@/lib/shop/settings";

const SAMEDAY_CUTOFF_HOUR = Number(process.env.SAMEDAY_CUTOFF_HOUR ?? 16);
const SAMEDAY_CUTOFF_MINUTE = Number(process.env.SAMEDAY_CUTOFF_MINUTE ?? 0);

// NOTE (issue #251): the old MORNING_PICKUP_HOUR/MINUTE env pair is RETIRED —
// the next-morning pickup time is the staffed open_hour from shop_settings
// (lib/shop/settings.ts), threaded in by every caller. No second env truth.

export interface ScheduledDeliveryInfo {
  deliveryType: 'now' | 'scheduled';
  /** Only present when deliveryType === 'scheduled' */
  scheduledDate?: string; // YYYY-MM-DD
  /** Only present when deliveryType === 'scheduled' */
  scheduledTime?: string; // HH:mm
}

/** Current wall-clock time in WIB (Asia/Jakarta). Returns a Date whose
 * getFullYear()/getMonth() etc. reflect WIB values, not UTC. */
export function wibNow(): Date {
  const parts = Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false,
  }).formatToParts(new Date());

  const get = (type: string): number => {
    const p = parts.find(p => p.type === type);
    return p ? Number(p.value) : 0;
  };

  return new Date(
    get('year'), get('month') - 1, get('day'),
    get('hour'), get('minute'), get('second')
  );
}

/**
 * Determine whether an order should be delivered now or scheduled, based on
 * the selected courier/service type, current WIB time, and the cart's
 * delivery window (issue #248).
 *
 * `window` (default 'standard' — existing callers unchanged): a RESTRICTED
 * window (same_day/instant) forbids the silent next-morning reschedule —
 * a perishable flagged same-day order placed past cutoff must NOT auto-move
 * to tomorrow. It stays `delivery_type: 'now'`; if the courier is closed the
 * Biteship rejection routes into the #200 retry/fallback ops path instead of
 * quietly spoiling the goods.
 */
/** Issue #251: scheduling context threaded from the order row.
 * `deferred` — persisted `ecom_orders.delivery_deferred`: the order was
 * accepted outside dispatch hours with a same_day-class courier; its booking
 * ALWAYS schedules the next working morning, whatever the cutoff state, and
 * regardless of courier label (a lalamove/sameday-typed deferred order must
 * never book live — if that courier rejects the scheduling fields, the #199
 * retry→fallback chain fails loud instead of a 02:00 live booking).
 * `settings` — live shop_settings read; defaults when omitted. */
export interface SchedulingContext {
  deferred?: boolean;
  settings?: ShopSettingsShape;
}

export function determineDeliveryType(
  courierCode: string,
  serviceCode: string,
  window: DeliveryWindow = "standard",
  ctx: SchedulingContext = {}
): ScheduledDeliveryInfo {
  const nowWib = wibNow();
  const hour = nowWib.getHours();
  const minute = nowWib.getMinutes();
  const settings = ctx.settings ?? DEFAULT_SHOP_SETTINGS;

  // Issue #251: deferred short-circuit at the TOP of the body — BEFORE the
  // same-day-courier guard and BEFORE the cutoff check. A deferred order
  // schedules next working morning even when paid at 10:00 (before cutoff):
  // it was promised a morning dispatch at order time. `deferred` is
  // class-typed (checkout persists it only for same_day selections), so a
  // lalamove/`sameday`-typed deferred order cannot silently exit `now` here.
  // The #248 guard below (restricted window past cutoff → 'now') is NOT
  // reversed — it only ever sees non-deferred carts, for which `now` remains
  // correct.
  if (ctx.deferred) {
    const { dateStr, timeStr } = calculateNextMorningPickup(
      nowWib,
      settings.workingDaysIso,
      settings.openHour,
      settings.openMinute
    );
    return {
      deliveryType: 'scheduled',
      scheduledDate: dateStr,
      scheduledTime: timeStr,
    };
  }

  // Determine if this is a same-day (NOT instant) courier — the only type
  // subject to cutoff-based scheduling. Instant/Lalamove/regular couriers
  // always get `delivery_type: 'now'` regardless of wall-clock time.
  const isSameDay = isSameDayCourier(courierCode, serviceCode);

  if (!isSameDay) {
    return { deliveryType: 'now' };
  }

  // Check if we're past the same-day cutoff (16:00 WIB default)
  const isPastCutoff = isTimePastCutoff(hour, minute);

  if (!isPastCutoff) {
    return { deliveryType: 'now' };
  }

  // #248: restricted window past cutoff → NEVER schedule to next morning.
  // Ship now and let courier rejection route to the ops fallback path.
  if (window !== "standard") {
    console.info(
      '[scheduledDelivery] Restricted window "%s" past cutoff — keeping delivery_type=now for %s/%s (no next-morning reschedule)',
      window,
      courierCode,
      serviceCode
    );
    return { deliveryType: 'now' };
  }

  // After cutoff → schedule for next business morning
  // Pass NOWIB directly to avoid re-querying wibNow() near midnight (race condition)
  const { dateStr, timeStr } = calculateNextMorningPickup(
    nowWib,
    settings.workingDaysIso,
    settings.openHour,
    settings.openMinute
  );

  return {
    deliveryType: 'scheduled',
    scheduledDate: dateStr,
    scheduledTime: timeStr,
  };
}

/**
 * Build the Biteship payload fields for scheduling. Replaces the static
 * `delivery_type: 'now'` in createDraft so it can switch to scheduled
 * automatically when same-day orders are placed after cutoff.
 */
export function getSchedulingFields(
  courierCode: string,
  serviceCode: string,
  orderId?: string,
  window: DeliveryWindow = "standard",
  ctx: SchedulingContext = {}
): Record<string, unknown> {
  const info = determineDeliveryType(courierCode, serviceCode, window, ctx);

  if (info.deliveryType === 'now') {
    return { delivery_type: 'now' };
  }

  // Assert scheduled values are defined — they should always be present for
  // scheduled mode (calculateNextMorningPickup guarantees YYYY-MM-DD and HH:mm).
  if (!info.scheduledDate || !info.scheduledTime) {
    throw new Error(
      `[scheduledDelivery] Missing scheduling fields for ${courierCode}/${serviceCode} (${orderId ?? 'unknown'})`
    );
  }

  console.info(
    '[scheduledDelivery] Order %s switched to scheduled delivery — %s %s → pickup %s @ %s WIB',
    orderId ?? 'unknown',
    courierCode,
    serviceCode,
    info.scheduledDate,
    info.scheduledTime
  );

  return {
    delivery_type: 'scheduled',
    delivery_date: info.scheduledDate,
    delivery_time: info.scheduledTime,
  };
}

// ---- Internal helpers ----

/**
 * Identifies same-day (NOT instant) couriers subject to cutoff-based scheduling.
 * Instant services (GrabExpress/GoSend) and Lalamove run 24/7 in Jakarta — always
 * return `{ delivery_type: 'now' }`. Only same_day services get past-cutoff scheduling.
 *
 * Exported for issue #248: the DRAFT path (this module + createDraft) has only
 * courier/service CODES persisted on `ecom_orders` (no service_type), and the
 * select-time gate in /api/checkout (#248 req 4) is what keeps code↔class
 * mismatches from ever being ordered — so the code-based predicate is exact
 * there. Live RATE classification (client filter, server re-quote gate,
 * disclosure) must instead use `classifyServiceClass(service_type)` from
 * lib/shipping/deliveryWindow — both fields exist on rates and code-vs-type
 * drift would otherwise mislabel or mis-gate them.
 */
export function isSameDayCourier(courierCode: string, serviceCode: string): boolean {
  const restrictedCouriers = ['grab', 'gojek']; // only these have same_day operating hours
  const samedayServices = ['same_day', 'sameday']; // NOT instant
  
  return (
    restrictedCouriers.includes(courierCode.toLowerCase()) &&
    samedayServices.some(s => serviceCode.toLowerCase().includes(s))
  );
}

/**
 * Check if current WIB time is past the same-day cutoff.
 * Instant services (GrabExpress/GoSend) and Lalamove are NOT subject to this cutoff.
 * Exported for #248: the checkout API and the delivery-window endpoint share the
 * exact boundary (16:00:00 WIB default = PAST cutoff, inclusive).
 */
export function isTimePastCutoff(currentHour: number, currentMinute: number): boolean {
  return currentHour > SAMEDAY_CUTOFF_HOUR || (currentHour === SAMEDAY_CUTOFF_HOUR && currentMinute >= SAMEDAY_CUTOFF_MINUTE);
}

/**
 * Calculate next working-morning pickup date/time (issue #251 NEW 3).
 * Loop k≥1 over the shop's ISO working days: the first k where
 * isoDay(today+k) ∈ workingDaysIso. k≥1 means it NEVER books same-day, and a
 * later payment can only push the morning date later. Replaces the hardcoded
 * Sat+2/Sun law — the working-day set comes from shop_settings, and the
 * pickup time is the staffed open_hour (the retired MORNING_PICKUP_* env is
 * gone). Uses the already-computed WIB Date from determineDeliveryType() to
 * avoid race conditions near midnight WIB where a second wibNow() call could
 * yield a different day-of-week.
 * Exported for #248/#251: the delivery-window endpoint and the checkout route
 * reuse this exact day-math to compute morningPickupDate / the promise text.
 */
export function calculateNextMorningPickup(
  nowWib: Date,
  isoWorkingDays: number[],
  pickupHour: number,
  pickupMinute: number
): { dateStr: string; timeStr: string } {
  // Defensive: an empty set would loop forever — one day-step cap that, if
  // exhausted, means the config is broken; fall back to the shipped default
  // set (Mon–Sat) rather than hanging or booking an impossible date.
  const days = isoWorkingDays.length > 0 ? isoWorkingDays : [1, 2, 3, 4, 5, 6];

  const pad = (n: number) => n.toString().padStart(2, '0');

  for (let k = 1; k <= 7; k++) {
    const candidate = new Date(nowWib.getTime() + k * 24 * 60 * 60 * 1000);
    const isoDay = candidate.getDay() === 0 ? 7 : candidate.getDay();
    if (!days.includes(isoDay)) continue;

    candidate.setHours(pickupHour, pickupMinute, 0, 0);
    const dateStr = `${candidate.getFullYear()}-${pad(candidate.getMonth() + 1)}-${pad(candidate.getDate())}`;
    return { dateStr, timeStr: `${pad(pickupHour)}:${pad(pickupMinute)}` };
  }

  // Unreachable with a non-empty 1..7 set (every ISO day would be excluded).
  throw new Error(
    `[scheduledDelivery] No working day within 7 days of ${nowWib.toISOString()} (workingDaysIso=${JSON.stringify(isoWorkingDays)})`
  );
}
