import { createSupabaseAdminClient } from '@/lib/supabase/server';
import { checkoutOriginGeo, checkoutOriginPostal } from '@/lib/checkout/shippingQuote';
import {
  getSchedulingFields,
  wibNow,
  calculateNextMorningPickup,
} from './scheduledDelivery';
import { getOrderDeliveryWindow } from './orderWindow';
import { getShopSettings, promiseText } from '@/lib/shop/settings';

type BiteshipDraftResponse = {
  success: boolean;
  id?: string;
  code?: number;
  error?: string;
};

type BiteshipDraftLookupResponse = {
  success: boolean;
  drafts?: Array<{ id: string; reference_id?: string }>;
};

/**
 * Biteship's Grab same_day partner rejects any draft that carries an item
 * `category` — 400 `40002021 "No courier available for requested location"` —
 * even though the exact same lane quotes fine on /rates/couriers. Verified
 * live against grab/same_day: removing the category, or replacing it with
 * `others`, makes the draft succeed; grab/instant, gojek/same_day and
 * lalamove all accept `food_and_drink` unchanged, so the omission is scoped
 * to this one lane. Category only influences handling/insurance metadata
 * here, so dropping it for Grab same_day costs nothing.
 *
 * NOTE: intentionally NOT sharing scheduledDelivery.isSameDayCourier — that
 * predicate also covers gojek and drives the 16:00 cutoff switch; this one is
 * scoped to the exact grab/same_day lane the vendor rejects. Canonical DB
 * codes ('same_day') resolve identically in both.
 */
export function shouldSendItemCategory(courierCode: string, serviceCode: string): boolean {
  const courier = courierCode.trim().toLowerCase();
  const service = serviceCode.trim().toLowerCase().replace(/[-_\s]/g, '');
  return !(courier === 'grab' && service === 'sameday');
}

export async function createBiteshipDraft(
  orderId: string,
  overrideReferenceId?: string
): Promise<void> {
  const referenceId = overrideReferenceId ?? orderId;
  const supabase = createSupabaseAdminClient();

  const { data: order, error: orderError } = await supabase
    .from('ecom_orders')
    .select(
      'id, customer_name, customer_phone, customer_email, shipping_address, shipping_courier, shipping_service, notes, shipping_etd, delivery_deferred'
    )
    .eq('id', orderId)
    .single();

  if (orderError || !order) {
    throw new Error(`[createBiteshipDraft] Order not found: ${orderId}`);
  }

  if (!order.shipping_courier || !order.shipping_service) {
    console.warn(
      `[createBiteshipDraft] Order ${orderId} has no courier — skipping Biteship draft creation`
    );
    return;
  }

  const { data: items, error: itemsError } = await supabase
    .from('ecom_order_items')
    // #248: variant_id is the join edge for the window resolver's product
    // lookup (FK ecom_order_items_variant_id_fkey, schema.sql:1733).
    .select('variant_id, product_name, unit_price, quantity, ship_weight_grams')
    .eq('order_id', orderId);

  if (itemsError || !items || items.length === 0) {
    throw new Error(`[createBiteshipDraft] No order items found for order: ${orderId}`);
  }

  const addr = order.shipping_address as {
    recipient_name: string;
    phone: string;
    address_line: string;
    postal_code?: string | null;
    latitude?: number | null;
    longitude?: number | null;
  };

  // Same shared origin resolver as both quote paths (#151): blank env is
  // "not set" (falls back to the roastery), non-numeric disables geo —
  // previously an empty ORIGIN_LATITUDE produced a Number("") === 0 origin.
  const originGeo = checkoutOriginGeo();
  const originPostal = checkoutOriginPostal(); // #154 D: same source as quotes

  // #248 req 5: fail-loud shared resolver (throws on query error — never
  // defaults to standard; the draft retries instead).
  const window = await getOrderDeliveryWindow(orderId);

  // Issue #251: live staff-hours settings drive the scheduling day-math (the
  // MORNING_PICKUP_* env is retired) and the deferred flag rides the order
  // row this function already reads.
  const settings = await getShopSettings();

  // Late-payer honest degradation (#251): a deferred order's stored
  // shipping_etd promise was computed at ORDER time; payment can land hours
  // later. Compute the pickup date at BOOKING time from the same settings —
  // k≥1 means it can only be later — and when the recomputed promise differs
  // from the stored text (e.g. Sun-night order promised "Dikirim Senin pagi"
  // but paid Mon 10:00 after open → now Tuesday), rewrite the order row so
  // downstream (Jubelio / email-forward / ops views) reads truth.
  if (order.delivery_deferred) {
    const nowWib = wibNow();
    const pickup = calculateNextMorningPickup(
      nowWib,
      settings.workingDaysIso,
      settings.openHour,
      settings.openMinute
    );
    const freshPromise = promiseText(settings, pickup, nowWib);
    if (freshPromise !== (order.shipping_etd ?? null)) {
      const { error: etdError } = await supabase
        .from('ecom_orders')
        .update({ shipping_etd: freshPromise })
        .eq('id', orderId);
      if (etdError) {
        // Non-fatal: the draft still books the LIVE (later) date — the row
        // just keeps the stale promise. Log loudly for ops visibility.
        console.error(
          `[createBiteshipDraft] Failed to refresh deferred shipping_etd for order ${orderId}:`,
          etdError
        );
      }
    }
  }

  const includeItemCategory = shouldSendItemCategory(
    order.shipping_courier,
    order.shipping_service
  );

  const payload: Record<string, unknown> = {
    origin_contact_name: process.env.ORIGIN_CONTACT_NAME,
    origin_contact_phone: process.env.ORIGIN_CONTACT_PHONE,
    origin_address: process.env.ORIGIN_ADDRESS,
    origin_postal_code: originPostal,
    ...(originGeo
      ? { origin_coordinate: { latitude: originGeo.originLatitude, longitude: originGeo.originLongitude } }
      : {}),

    destination_contact_name: addr.recipient_name,
    // Couriers historically received the locally-typed format ("08…"); the
    // checkout schema now normalizes to +62…, so convert back at this boundary.
    destination_contact_phone: addr.phone?.replace(/^\+62/, "0") ?? addr.phone,
    destination_address: addr.address_line,
    ...(addr.postal_code ? { destination_postal_code: Number(addr.postal_code) } : {}),
    ...(addr.latitude != null && addr.longitude != null
      ? { destination_coordinate: { latitude: addr.latitude, longitude: addr.longitude } }
      : {}),

    courier_company: order.shipping_courier,
    courier_type: order.shipping_service,
    // #248: restricted windows never get the silent next-morning reschedule.
    // NOTE: referenceId is composite on retry (`${orderId}--retry-N-ts`,
    // retryDraft.ts:172) — the window is ALWAYS resolved from orderId.
    // Issue #251: deferred short-circuits that guard at the TOP (a deferred
    // order schedules next working morning regardless of courier label or
    // cutoff state); settings drive the pickup day-math.
    ...getSchedulingFields(order.shipping_courier, order.shipping_service, referenceId, window, {
      deferred: Boolean(order.delivery_deferred),
      settings,
    }),
    ...(order.notes ? { order_note: order.notes } : {}),
    reference_id: referenceId,

    items: items.map((item) => ({
      name: item.product_name,
      value: item.unit_price,
      quantity: item.quantity,
      weight: item.ship_weight_grams,
      ...(includeItemCategory ? { category: 'food_and_drink' } : {}),
      height: 10,
      length: 20,
      width: 15,
    })),
  };

  const apiKey = process.env.BITESHIP_API_KEY;
  if (!apiKey) throw new Error('[createBiteshipDraft] Missing BITESHIP_API_KEY env var');

  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
  };

  const res = await fetch('https://api.biteship.com/v1/draft_orders', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });

  const data = (await res.json()) as BiteshipDraftResponse;

  let draftId: string | undefined = data.success && data.id ? data.id : undefined;

  // Idempotent recovery: reference_id already taken (Pivot retried)
  if (!res.ok && data.code === 42211015) {
    const lookupRes = await fetch(
      `https://api.biteship.com/v1/draft_orders?reference_id=${encodeURIComponent(referenceId)}`,
      { method: 'GET', headers }
    );
    const lookup = (await lookupRes.json()) as BiteshipDraftLookupResponse;
    const found = lookup.drafts?.find((d) => d.reference_id === referenceId);
    if (!found?.id) {
      throw new Error(
        `[createBiteshipDraft] Reference ID ${referenceId} taken but lookup found no matching draft`
      );
    }
    console.warn(
      `[createBiteshipDraft] Idempotent recovery for order ${orderId}: using existing draft ${found.id}`
    );
    draftId = found.id;
  }

  if (!draftId) {
    throw new Error(
      `[createBiteshipDraft] Biteship draft API error for order ${orderId}: ${JSON.stringify(data)}`
    );
  }

  const { error: updateError } = await supabase
    .from('ecom_orders')
    .update({ biteship_draft_id: draftId })
    .eq('id', orderId);

  if (updateError) {
    throw new Error(
      `[createBiteshipDraft] Failed to store biteship_draft_id for order ${orderId}: ${updateError.message}`
    );
  }
}
