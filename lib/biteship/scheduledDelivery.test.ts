/**
 * #248 + #212 + #251: cutoff scheduling behavior.
 * Fixed via fake system clock (wibNow() is pure Date-based), default env
 * cutoff 16:00. Issue #251: the pickup day-math reads shop_settings
 * (workingDaysIso + open_hour — DEFAULT_SHOP_SETTINGS = 09:00 Mon–Sat when
 * omitted) and a persisted `deferred` flag short-circuits at the TOP of
 * determineDeliveryType — before the same-day-courier guard and the cutoff
 * check — so a deferred order schedules next working morning whatever the
 * courier label or wall clock.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  determineDeliveryType,
  getSchedulingFields,
  isTimePastCutoff,
  calculateNextMorningPickup,
} from "./scheduledDelivery";
import type { ShopSettingsShape } from "@/lib/shop/settings";

// System times as UTC instants (WIB = UTC+7):
// Sun 2026-08-30 17:00 WIB = 10:00 UTC; Sat 2026-08-29 17:00 WIB likewise.
const sun17 = new Date(Date.UTC(2026, 7, 30, 10, 0, 0));
const sat17 = new Date(Date.UTC(2026, 7, 29, 10, 0, 0));
const sun10 = new Date(Date.UTC(2026, 7, 30, 3, 0, 0)); // Sun 10:00 WIB (before cutoff)
const mon10 = new Date(Date.UTC(2026, 7, 31, 3, 0, 0)); // Mon 10:00 WIB (before cutoff)

const SETTINGS_MON_SAT: ShopSettingsShape = {
  openHour: 9,
  openMinute: 0,
  closeHour: 18,
  closeMinute: 0,
  workingDaysIso: [1, 2, 3, 4, 5, 6],
};
const SETTINGS_MON_FRI: ShopSettingsShape = { ...SETTINGS_MON_SAT, workingDaysIso: [1, 2, 3, 4, 5] };

function at(date: Date) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(date);
}

afterEach(() => {
  vi.useRealTimers();
});

describe("#212 baseline (standard window) — locked before #248 changes", () => {
  it("before cutoff -> now", () => {
    at(sun10);
    expect(determineDeliveryType("grab", "same_day", "standard").deliveryType).toBe("now");
  });

  it("past cutoff -> scheduled next working morning at the configured open_hour (09:00 default)", () => {
    at(sun17);
    const info = determineDeliveryType("grab", "same_day", "standard");
    expect(info.deliveryType).toBe("scheduled");
    expect(info.scheduledDate).toBe("2026-08-31"); // Monday (Sun -> +1; Mon ∈ working days)
    expect(info.scheduledTime).toBe("09:00"); // open_hour, NOT the retired 08:00 env
  });

  it("Sat 17:00 -> Mon (Sun not a working day under the Mon–Sat default)", () => {
    at(sat17);
    const info = determineDeliveryType("gojek", "same_day", "standard");
    expect(info.scheduledDate).toBe("2026-08-31"); // Monday, not Sunday
  });

  it("threaded settings drive the day-math (Mon–Fri set: Sat past cutoff -> Monday)", () => {
    at(sat17);
    const info = determineDeliveryType("grab", "same_day", "standard", {
      settings: SETTINGS_MON_FRI,
    });
    expect(info.scheduledDate).toBe("2026-08-31");
  });

  it("16:00:00 exactly = past cutoff (inclusive boundary)", () => {
    expect(isTimePastCutoff(16, 0)).toBe(true);
    expect(isTimePastCutoff(15, 59)).toBe(false);
    expect(isTimePastCutoff(16, 1)).toBe(true);
  });

  it("instant / lalamove / jne never scheduled even past cutoff (non-deferred)", () => {
    at(sun17);
    expect(determineDeliveryType("grab", "instant", "standard").deliveryType).toBe("now");
    expect(determineDeliveryType("lalamove", "car", "standard").deliveryType).toBe("now");
    expect(determineDeliveryType("jne", "reg", "standard").deliveryType).toBe("now");
  });
});

describe("#248 restricted window — no silent next-morning spoilage (non-deferred)", () => {
  it("past cutoff + same-day pair + restricted window -> 'now' (routes to #200 ops path)", () => {
    at(sun17);
    expect(determineDeliveryType("grab", "same_day", "same_day").deliveryType).toBe("now");
    expect(determineDeliveryType("gojek", "same_day", "instant").deliveryType).toBe("now");
    // standard with the SAME clock stays scheduled (#212 unchanged)
    expect(determineDeliveryType("grab", "same_day", "standard").deliveryType).toBe("scheduled");
  });

  it("restricted window before cutoff -> today (unchanged from standard)", () => {
    at(sun10);
    expect(determineDeliveryType("grab", "same_day", "same_day").deliveryType).toBe("now");
  });

  it("getSchedulingFields threads the window and defaults to standard", () => {
    at(sun17);
    const restricted = getSchedulingFields("grab", "same_day", "ref-1", "same_day");
    expect(restricted.delivery_type).toBe("now");
    expect(restricted.delivery_date).toBeUndefined();

    const std = getSchedulingFields("grab", "same_day", "ref-1");
    expect(std.delivery_type).toBe("scheduled");
    expect(std.delivery_date).toBe("2026-08-31");
    expect(std.delivery_time).toBe("09:00");
  });
});

describe("#251 deferred short-circuit — TOP of the body, before courier/cutoff guards", () => {
  it("deferred same_day pair past cutoff -> next working morning 09:00", () => {
    at(sun17);
    const info = determineDeliveryType("grab", "same_day", "same_day", { deferred: true, settings: SETTINGS_MON_SAT });
    expect(info.deliveryType).toBe("scheduled");
    expect(info.scheduledDate).toBe("2026-08-31"); // Mon (k≥1 loop; Sunday closed)
    expect(info.scheduledTime).toBe("09:00");
  });

  it("deferred BEFORE cutoff still schedules (paid Mon 10:00 — the late-payer case)", () => {
    at(mon10);
    const info = determineDeliveryType("grab", "same_day", "same_day", { deferred: true, settings: SETTINGS_MON_SAT });
    expect(info.deliveryType).toBe("scheduled");
    expect(info.scheduledDate).toBe("2026-09-01"); // Tue: k=1 lands Mon, but pickup must NEVER be same-day
  });

  it("deferred overrides the same-day-courier guard — lalamove/sameday-typed never exits 'now'", () => {
    at(sun17); // past cutoff
    expect(determineDeliveryType("lalamove", "sameday", "standard", { deferred: true, settings: SETTINGS_MON_SAT }).deliveryType).toBe("scheduled");
    at(sun10); // before cutoff — without deferred this returns 'now' via the guard
    expect(determineDeliveryType("lalamove", "sameday", "standard", { deferred: true, settings: SETTINGS_MON_SAT }).deliveryType).toBe("scheduled");
    // and the label-based non-same-day courier that today would book live
    at(sun10);
    expect(determineDeliveryType("jne", "reg", "standard", { deferred: true, settings: SETTINGS_MON_SAT }).deliveryType).toBe("scheduled");
  });

  it("getSchedulingFields threads the deferred context", () => {
    at(sun17);
    const fields = getSchedulingFields("grab", "same_day", "ref-1", "same_day", {
      deferred: true,
      settings: SETTINGS_MON_SAT,
    });
    expect(fields.delivery_type).toBe("scheduled");
    expect(fields.delivery_date).toBe("2026-08-31");
    expect(fields.delivery_time).toBe("09:00");
  });

  it("k≥1 working-day loop over threaded settings (Mon–Fri: Fri night -> Monday)", () => {
    // Fri 2026-09-04 17:00 WIB = 10:00 UTC
    at(new Date(Date.UTC(2026, 8, 4, 10, 0, 0)));
    const info = determineDeliveryType("grab", "same_day", "same_day", { deferred: true, settings: SETTINGS_MON_FRI });
    expect(info.deliveryType).toBe("scheduled");
    expect(info.scheduledDate).toBe("2026-09-07"); // Mon — NOT "besok" (Sat closed)
    expect(info.scheduledTime).toBe("09:00");
  });
});

describe("calculateNextMorningPickup — k≥1 working-day loop (issue #251)", () => {
  const wib = (y: number, mo: number, d: number, h = 17) => new Date(y, mo - 1, d, h, 0, 0);
  const monSat = SETTINGS_MON_SAT.workingDaysIso;
  const monFri = SETTINGS_MON_FRI.workingDaysIso;

  it("never books same-day (k≥1)", () => {
    expect(calculateNextMorningPickup(wib(2026, 8, 30), monSat, 9, 0).dateStr).toBe("2026-08-31"); // Sun->Mon
    expect(calculateNextMorningPickup(wib(2026, 8, 29), monSat, 9, 0).dateStr).toBe("2026-08-31"); // Sat->Mon (Sun closed)
    expect(calculateNextMorningPickup(wib(2026, 9, 4), monSat, 9, 0).dateStr).toBe("2026-09-05"); // Fri->Sat (+1; Sat open)
    expect(calculateNextMorningPickup(wib(2026, 9, 6), monSat, 9, 0).dateStr).toBe("2026-09-07"); // Mon->Tue
  });

  it("config-driven day set (variant [1..5]: Fri -> Monday)", () => {
    expect(calculateNextMorningPickup(wib(2026, 9, 4), monFri, 9, 0).dateStr).toBe("2026-09-07");
  });

  it("pickup time = threaded open_hour, minutes rendered zero-padded", () => {
    expect(calculateNextMorningPickup(wib(2026, 8, 30), monSat, 9, 0).timeStr).toBe("09:00");
    expect(calculateNextMorningPickup(wib(2026, 8, 30), monSat, 8, 30).timeStr).toBe("08:30");
    expect(calculateNextMorningPickup(wib(2026, 8, 30), monSat, 8, 30).dateStr).toBe("2026-08-31");
  });
});
