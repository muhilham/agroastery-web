import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { consumeRate, retryAfterSeconds } from "@/lib/api/proxyGuard";
import {
  mostRestrictiveWindow,
  type DeliveryWindow,
} from "@/lib/shipping/deliveryWindow";
import {
  wibNow,
  isTimePastCutoff,
  calculateNextMorningPickup,
} from "@/lib/biteship/scheduledDelivery";

export const dynamic = "force-dynamic";

/**
 * POST /api/checkout/delivery-window (issue #248, req 1).
 *
 * Server-backed window resolution for the cart: `products` HAS RLS
 * (products_client_read, schema.sql:1978-1981) — an anon client read silently
 * misses non-global products (live-probed: 60/106 visible) and would
 * fail-open restricted carts to `standard`. The admin client joins
 * variantIds → product_variants.product_id → products.delivery_window (the
 * same edges /api/checkout uses) and returns the most restrictive window plus
 * the ABSOLUTE cutoff instant and server-computed morning-pickup day-math, so
 * the browser never reconstructs the cutoff from its own clock and there is no
 * NEXT_PUBLIC_ mirror of these env values.
 */

const BodySchema = z.object({
  variantIds: z.array(z.string().uuid()).min(1).max(100),
});

function clientIp(req: NextRequest): string {
  const cf = req.headers.get("cf-connecting-ip");
  if (cf?.trim()) return cf.trim();
  const fwd = req.headers.get("x-forwarded-for");
  const hops = fwd?.split(",").map((s) => s.trim()).filter(Boolean);
  return hops?.length ? hops[hops.length - 1] : "unknown";
}

export async function POST(req: NextRequest) {
  try {
    if (!consumeRate(clientIp(req))) {
      return NextResponse.json(
        { error: "Terlalu banyak permintaan, coba lagi sebentar" },
        { status: 429, headers: { "Retry-After": String(retryAfterSeconds(clientIp(req))) } }
      );
    }

    const body = await req.json().catch(() => null);
    const parsed = BodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid input", code: "VALIDATION_ERROR" }, { status: 400 });
    }

    const admin = createSupabaseAdminClient();

    const { data: variants, error: variantsError } = await admin
      .from("product_variants")
      .select("id, product_id")
      .in("id", parsed.data.variantIds);
    if (variantsError) {
      return NextResponse.json({ error: "Gagal memuat produk", code: "DB_ERROR" }, { status: 500 });
    }

    const productIds = [
      ...new Set(
        (variants ?? [])
          .map((v) => v.product_id)
          .filter((p): p is string => typeof p === "string" && p.length > 0)
      ),
    ];
    if (productIds.length === 0) {
      return NextResponse.json({ error: "Varian tidak ditemukan", code: "NOT_FOUND" }, { status: 404 });
    }

    const { data: products, error: productsError } = await admin
      .from("products")
      .select("id, delivery_window")
      .in("id", productIds);
    if (productsError || !products) {
      return NextResponse.json({ error: "Gagal memuat produk", code: "DB_ERROR" }, { status: 500 });
    }

    const window = mostRestrictiveWindow(
      products.map((p) => p.delivery_window as DeliveryWindow | null)
    );

    // Cutoff fields — single source: scheduledDelivery's own helpers/boundary
    // (16:00:00 WIB default = past). cutoffAt is the ABSOLUTE next cutoff
    // instant so the client timer never rebuilds "today 16:00" locally.
    const nowWib = wibNow();
    const cutoffHour = Number(process.env.SAMEDAY_CUTOFF_HOUR ?? 16);
    const cutoffMinute = Number(process.env.SAMEDAY_CUTOFF_MINUTE ?? 0);
    const pastCutoff = isTimePastCutoff(nowWib.getHours(), nowWib.getMinutes());

    // Absolute UTC instant of the next WIB cutoff: Date.UTC on the wall-clock
    // fields minus the WIB offset (+7, no DST) — TZ-independent (a UTC host
    // would otherwise shift it by 7h). When already past, the NEXT day's
    // (the cutoff is daily — weekend skips belong to pickup day-math only).
    const cutoffUtcMs = Date.UTC(
      nowWib.getFullYear(),
      nowWib.getMonth(),
      nowWib.getDate(),
      cutoffHour - 7,
      cutoffMinute,
      0,
      0
    );
    const MS_PER_DAY = 24 * 60 * 60 * 1000;
    const cutoffAt = new Date(pastCutoff ? cutoffUtcMs + MS_PER_DAY : cutoffUtcMs).toISOString();

    const morningHour = Number(process.env.MORNING_PICKUP_HOUR ?? 8);
    const morningMinute = Number(process.env.MORNING_PICKUP_MINUTE ?? 0);
    // Same day-math the draft path schedules with (Sat +2 weekend skip baked
    // in), so pickupIsTomorrow never needs client date math.
    const { dateStr: morningPickupDate } = calculateNextMorningPickup(
      nowWib,
      nowWib.getDay()
    );
    const tomorrowStr = (() => {
      const t = new Date(nowWib.getTime() + MS_PER_DAY);
      const pad = (n: number) => String(n).padStart(2, "0");
      return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
    })();
    const pickupIsTomorrow = morningPickupDate === tomorrowStr;

    return NextResponse.json(
      {
        window,
        pastCutoff,
        cutoffAt,
        cutoffHour,
        cutoffMinute,
        morningPickupHour: morningHour,
        morningPickupMinute: morningMinute,
        morningPickupDate,
        pickupIsTomorrow,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("[delivery-window] Unhandled error:", err);
    return NextResponse.json({ error: "Terjadi kesalahan", code: "INTERNAL" }, { status: 500 });
  }
}
