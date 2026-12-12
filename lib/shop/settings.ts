/**
 * Shop staff-hours config for the RTD checkout (issue #251).
 *
 * Reads the `shop_settings` singleton (agr-ops migration 094 — LIVE since
 * v1.81.0, deployed 2026-12-11; agroastery-web has read access via its own
 * service-role key). PostgREST serializes the `time` columns as "HH:MM:SS"
 * strings and `working_days` as ISO weekday smallints (1=Monday..7=Sunday)
 * while JS `getDay()` is 0=Sunday..6=Saturday — the conversion law is
 * `isoDay = jsDay === 0 ? 7 : jsDay`.
 *
 * ONE fallback ladder, stated once: settings row → DEFAULT_SHOP_SETTINGS
 * (mirrors agr-ops lib/shop-settings.ts). A read error, a missing row, or a
 * malformed row all degrade to the defaults — checkout keeps functioning.
 *
 * The MORNING_PICKUP_HOUR/MINUTE env pair is RETIRED by this module (issue
 * #251 NEW 2): the pickup hour is the staffed open_hour, not a second env
 * truth. SAMEDAY_CUTOFF_* env STAYS (dispatchNowEligible reads it).
 */

import { createSupabaseAdminClient } from "@/lib/supabase/server";

export interface ShopSettingsShape {
  openHour: number;
  openMinute: number;
  closeHour: number;
  closeMinute: number;
  /** ISO weekdays 1=Monday..7=Sunday (never empty — DB CHECK enforces ≥1). */
  workingDaysIso: number[];
}

/** Shipped singleton defaults (agr-ops 094 INSERT): 09:00–18:00 Mon–Sat. */
export const DEFAULT_SHOP_SETTINGS: ShopSettingsShape = {
  openHour: 9,
  openMinute: 0,
  closeHour: 18,
  closeMinute: 0,
  workingDaysIso: [1, 2, 3, 4, 5, 6],
};

/** JS getDay() (0=Sunday..6=Saturday) → ISO weekday (1=Monday..7=Sunday). */
export function isoDayFromJsDay(jsDay: number): number {
  return jsDay === 0 ? 7 : jsDay;
}

/**
 * "HH:MM:SS" (PostgREST `time` output) and "HH:MM" both parse; anything else
 * → null (caller falls back to the default for that field).
 */
export function parseTimeOfDay(value: unknown): { hour: number; minute: number } | null {
  if (typeof value !== "string") return null;
  const m = value.match(/^(\d{2}):(\d{2})/);
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

/** Sanitize working_days: ISO ints 1..7 only; malformed/empty → null. */
function sanitizeWorkingDays(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null;
  const days: number[] = [];
  for (const d of value) {
    const n = typeof d === "string" ? Number(d) : d;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 7) return null;
    days.push(n);
  }
  if (days.length === 0) return null;
  return [...new Set(days)].sort((a, b) => a - b);
}

/**
 * Singleton read with the single fallback ladder: row → defaults, per-field
 * (a row with one malformed field keeps the parseable fields and defaults the
 * broken one — the ops UI cannot save such a row, but a manual edit could).
 */
export async function getShopSettings(): Promise<ShopSettingsShape> {
  try {
    const admin = createSupabaseAdminClient();
    const { data, error } = await admin
      .from("shop_settings")
      .select("open_hour, close_hour, working_days")
      .eq("id", true)
      .maybeSingle();

    if (error) {
      console.error("[shopSettings] shop_settings read failed — using defaults:", error.message);
      return DEFAULT_SHOP_SETTINGS;
    }

    const open = data ? parseTimeOfDay(data.open_hour) : null;
    const close = data ? parseTimeOfDay(data.close_hour) : null;
    const days = data ? sanitizeWorkingDays(data.working_days) : null;

    return {
      openHour: open?.hour ?? DEFAULT_SHOP_SETTINGS.openHour,
      openMinute: open?.minute ?? DEFAULT_SHOP_SETTINGS.openMinute,
      closeHour: close?.hour ?? DEFAULT_SHOP_SETTINGS.closeHour,
      closeMinute: close?.minute ?? DEFAULT_SHOP_SETTINGS.closeMinute,
      workingDaysIso: days ?? DEFAULT_SHOP_SETTINGS.workingDaysIso,
    };
  } catch (err) {
    console.error("[shopSettings] shop_settings read threw — using defaults:", err);
    return DEFAULT_SHOP_SETTINGS;
  }
}

/** Lexicographic HH:MM comparison works because both sides are zero-padded. */
function toHHMM(hour: number, minute: number): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** Wall time (HH:MM) inside the staffed open..close window (open ≤ t < close). */
function withinStaffedHours(settings: ShopSettingsShape, hour: number, minute: number): boolean {
  const t = toHHMM(hour, minute);
  return t >= toHHMM(settings.openHour, settings.openMinute) && t < toHHMM(settings.closeHour, settings.closeMinute);
}

/** Is `nowWib` on a configured working day? (nowWib is a WIB wall-clock Date
 * as produced by scheduledDelivery.wibNow — getDay() reflects WIB.) */
export function isWorkingDay(settings: ShopSettingsShape, nowWib: Date): boolean {
  return settings.workingDaysIso.includes(isoDayFromJsDay(nowWib.getDay()));
}

/**
 * `instantAllowed` — staff physically present for an instant pickup/dispatch:
 * working day AND open_hour ≤ now < close_hour. NOT cutoff-bound (instant
 * rides the same staffed window as dispatch). Cutoff at 16:00 with close 18:00
 * still allows instant quotes 16:00–18:00.
 */
export function instantAllowedNow(settings: ShopSettingsShape, nowWib: Date): boolean {
  return isWorkingDay(settings, nowWib) && withinStaffedHours(settings, nowWib.getHours(), nowWib.getMinutes());
}

/**
 * `dispatchNowEligible` — a same-day courier can leave today: working day,
 * before the SAMEDAY_CUTOFF env boundary, and inside the staffed window.
 */
export function dispatchNowEligible(
  settings: ShopSettingsShape,
  nowWib: Date,
  isPastCutoff: boolean
): boolean {
  return !isPastCutoff && instantAllowedNow(settings, nowWib);
}

// ---- Promise text ----

const DAY_NAMES: Record<number, string> = {
  1: "Senin",
  2: "Selasa",
  3: "Rabu",
  4: "Kamis",
  5: "Jumat",
  6: "Sabtu",
  7: "Minggu",
};

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function dateStrOf(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** "9" or "8:30" — minutes only shown when non-zero. */
function clockLabel(hour: number, minute: number): string {
  return minute === 0 ? String(hour) : `${hour}:${pad2(minute)}`;
}

/**
 * Customer promise text for a deferred order. Arrival window = open_hour …
 * open_hour + 3h, so the shipped 09:00 open renders exactly `tiba ±9–12`
 * (matches the agr-ops shop-settings copy); a non-hour open renders minutes
 * (08:30 → `tiba ±8:30–11:30`).
 *
 * "besok" is CONDITIONAL: pickup date = tomorrow (WIB calendar-day compare)
 * says "Dikirim besok pagi"; any later working day says "Dikirim {Hari} pagi"
 * (a Friday-night order with the weekend closed must not promise "besok").
 */
export function promiseText(
  settings: ShopSettingsShape,
  pickup: { dateStr: string; timeStr: string },
  wibToday: Date
): string {
  // Arrival = open .. open+3h (minute arithmetic, hour overflow safe).
  const startMin = settings.openHour * 60 + settings.openMinute;
  const endMin = startMin + 3 * 60;
  const start = clockLabel(Math.floor(startMin / 60) % 24, startMin % 60);
  const end = clockLabel(Math.floor(endMin / 60) % 24, endMin % 60);

  const tomorrow = new Date(wibToday.getTime() + 24 * 60 * 60 * 1000);
  const isTomorrow = pickup.dateStr === dateStrOf(tomorrow);

  const arrival = `tiba ±${start}–${end}`;
  if (isTomorrow) {
    return `Dikirim besok pagi, ${arrival}`;
  }
  const dayName = DAY_NAMES[isoDayFromJsDay(new Date(`${pickup.dateStr}T00:00:00`).getDay())] ?? "";
  return `Dikirim ${dayName} pagi, ${arrival}`;
}
