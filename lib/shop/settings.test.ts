/**
 * Issue #251: lib/shop/settings.ts — the config read + three predicates +
 * promise text. The DB read path is stubbed at the supabase seam; the pure
 * laws (time-string parse, ISO day conversion, fallback ladder, staffing
 * predicates, "besok" conditionality) are pinned directly.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  DEFAULT_SHOP_SETTINGS,
  getShopSettings,
  instantAllowedNow,
  dispatchNowEligible,
  isWorkingDay,
  isoDayFromJsDay,
  parseTimeOfDay,
  promiseText,
  type ShopSettingsShape,
} from "./settings";

const MON_SAT: ShopSettingsShape = {
  openHour: 9,
  openMinute: 0,
  closeHour: 18,
  closeMinute: 0,
  workingDaysIso: [1, 2, 3, 4, 5, 6],
};

// WIB wall-clock Dates (as wibNow produces them: local fields = WIB values)
const wib = (y: number, mo: number, d: number, h: number, mi = 0) => new Date(y, mo - 1, d, h, mi, 0);
// 2026-09-07 is a Monday (Aug 30 2026 is a Sunday).

const fromMock = vi.hoisted(() => ({ chain: null as Record<string, unknown> | null }));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: () => ({
    from: (_t: string) => ({
      select: (_s: string) => ({
        eq: (_c: string, _v: unknown) => ({
          maybeSingle: async () => {
            const row = fromMock.chain;
            return row?.__error
              ? { data: null, error: { message: row.__error as string } }
              : { data: row, error: null };
          },
        }),
      }),
    }),
  }),
}));

beforeEach(() => {
  fromMock.chain = { open_hour: "09:00", close_hour: "18:00", working_days: [1, 2, 3, 4, 5, 6] };
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("parseTimeOfDay", () => {
  it("'09:00:00' (PostgREST time) and '09:00' both parse", () => {
    expect(parseTimeOfDay("09:00:00")).toEqual({ hour: 9, minute: 0 });
    expect(parseTimeOfDay("09:00")).toEqual({ hour: 9, minute: 0 });
    expect(parseTimeOfDay("08:30:00")).toEqual({ hour: 8, minute: 30 });
  });
  it("malformed → null", () => {
    expect(parseTimeOfDay("9am")).toBeNull();
    expect(parseTimeOfDay("25:00:00")).toBeNull();
    expect(parseTimeOfDay("")).toBeNull();
    expect(parseTimeOfDay(null)).toBeNull();
    expect(parseTimeOfDay(undefined)).toBeNull();
  });
});

describe("isoDayFromJsDay — JS 0=Sunday..6=Saturday → ISO 1=Mon..7=Sun", () => {
  it("Sunday 0 → 7; Monday 1 → 1; Saturday 6 → 6", () => {
    expect(isoDayFromJsDay(0)).toBe(7);
    expect(isoDayFromJsDay(1)).toBe(1);
    expect(isoDayFromJsDay(6)).toBe(6);
  });
});

describe("getShopSettings — ONE fallback ladder: row → defaults", () => {
  it("reads the singleton row", async () => {
    fromMock.chain = { open_hour: "08:30:00", close_hour: "17:00", working_days: [2, 4] };
    await expect(getShopSettings()).resolves.toEqual({
      openHour: 8,
      openMinute: 30,
      closeHour: 17,
      closeMinute: 0,
      workingDaysIso: [2, 4],
    });
  });

  it("read error → defaults (checkout keeps functioning)", async () => {
    fromMock.chain = { __error: "db down" };
    await expect(getShopSettings()).resolves.toEqual(DEFAULT_SHOP_SETTINGS);
  });

  it("null row → defaults", async () => {
    fromMock.chain = null;
    await expect(getShopSettings()).resolves.toEqual(DEFAULT_SHOP_SETTINGS);
  });

  it("malformed row → defaults per field", async () => {
    fromMock.chain = { open_hour: "garbage", close_hour: "18:00", working_days: [99] };
    await expect(getShopSettings()).resolves.toEqual({
      ...DEFAULT_SHOP_SETTINGS,
      closeHour: 18,
      closeMinute: 0,
    });
  });
});

describe("predicates (AC #251 item 3 — the four clock corners)", () => {
  it("16:30 Mon (past 16:00 cutoff, inside 09–18 hours): instant allowed, NOT dispatchNow", () => {
    const t = wib(2026, 9, 7, 16, 30);
    expect(isWorkingDay(MON_SAT, t)).toBe(true);
    expect(instantAllowedNow(MON_SAT, t)).toBe(true);
    expect(dispatchNowEligible(MON_SAT, t, true)).toBe(false);
  });

  it("08:30 Mon (before open 09:00 ⇒ outside open…close): no instant, no dispatch", () => {
    const t = wib(2026, 9, 7, 8, 30);
    expect(instantAllowedNow(MON_SAT, t)).toBe(false);
    expect(dispatchNowEligible(MON_SAT, t, false)).toBe(false);
  });

  it("10:00 Sunday: not a working day — no instant, no dispatch", () => {
    const t = wib(2026, 9, 6, 10, 0);
    expect(instantAllowedNow(MON_SAT, t)).toBe(false);
    expect(dispatchNowEligible(MON_SAT, t, false)).toBe(false);
  });

  it("10:00 Tuesday: none deferred — both allowed", () => {
    const t = wib(2026, 9, 8, 10, 0);
    expect(instantAllowedNow(MON_SAT, t)).toBe(true);
    expect(dispatchNowEligible(MON_SAT, t, false)).toBe(true);
  });

  it("18:30 (past close): no instant even on a working day", () => {
    expect(instantAllowedNow(MON_SAT, wib(2026, 9, 8, 18, 30))).toBe(false);
  });
});

describe("promiseText — computed; 'besok' is conditional", () => {
  it("shipped default (open 09:00) renders exactly 'tiba ±9–12'", () => {
    const text = promiseText(MON_SAT, { dateStr: "2026-09-08", timeStr: "09:00" }, wib(2026, 9, 7, 21, 0));
    expect(text).toBe("Dikirim besok pagi, tiba ±9–12");
  });

  it("non-hour open renders minutes (08:30 → ±8:30–11:30)", () => {
    const settings = { ...MON_SAT, openHour: 8, openMinute: 30 };
    const text = promiseText(settings, { dateStr: "2026-09-08", timeStr: "08:30" }, wib(2026, 9, 7, 21, 0));
    expect(text).toBe("Dikirim besok pagi, tiba ±8:30–11:30");
  });

  it("Fri night, weekend closed [1..5]: NOT 'besok' — 'Dikirim Senin pagi'", () => {
    const monFri: ShopSettingsShape = { ...MON_SAT, workingDaysIso: [1, 2, 3, 4, 5] };
    const text = promiseText(monFri, { dateStr: "2026-09-07", timeStr: "09:00" }, wib(2026, 9, 4, 21, 0));
    expect(text).toBe("Dikirim Senin pagi, tiba ±9–12");
  });

  it("later working day names the day (Tue pickup seen from Sun)", () => {
    const text = promiseText(MON_SAT, { dateStr: "2026-09-08", timeStr: "09:00" }, wib(2026, 9, 6, 21, 0));
    expect(text).toBe("Dikirim Selasa pagi, tiba ±9–12");
  });
});
