/**
 * #248 + #212: cutoff scheduling behavior.
 * First lock existing (#212) behavior — the module shipped untested — then the
 * restricted-window override cases. Fixed via fake system clock (wibNow() is
 * pure Date-based), default env cutoff 16:00.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  determineDeliveryType,
  getSchedulingFields,
  isTimePastCutoff,
  calculateNextMorningPickup,
} from "./scheduledDelivery";

// System times as UTC instants (WIB = UTC+7):
// Sun 2026-08-30 17:00 WIB = 10:00 UTC; Sat 2026-08-29 17:00 WIB likewise.
const sun17 = new Date(Date.UTC(2026, 7, 30, 10, 0, 0));
const sat17 = new Date(Date.UTC(2026, 7, 29, 10, 0, 0));
const sun10 = new Date(Date.UTC(2026, 7, 30, 3, 0, 0)); // Sun 10:00 WIB (before cutoff)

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

  it("past cutoff -> scheduled next morning 08:00", () => {
    at(sun17);
    const info = determineDeliveryType("grab", "same_day", "standard");
    expect(info.deliveryType).toBe("scheduled");
    expect(info.scheduledDate).toBe("2026-08-31"); // Monday (Sun -> +1)
    expect(info.scheduledTime).toBe("08:00");
  });

  it("Sat 17:00 -> Mon +2 (weekend skip, never Sunday)", () => {
    at(sat17);
    const info = determineDeliveryType("gojek", "same_day", "standard");
    expect(info.scheduledDate).toBe("2026-08-31"); // Monday, not Sunday
  });

  it("16:00:00 exactly = past cutoff (inclusive boundary)", () => {
    expect(isTimePastCutoff(16, 0)).toBe(true);
    expect(isTimePastCutoff(15, 59)).toBe(false);
    expect(isTimePastCutoff(16, 1)).toBe(true);
  });

  it("instant / lalamove / jne never scheduled even past cutoff", () => {
    at(sun17);
    expect(determineDeliveryType("grab", "instant", "standard").deliveryType).toBe("now");
    expect(determineDeliveryType("lalamove", "car", "standard").deliveryType).toBe("now");
    expect(determineDeliveryType("jne", "reg", "standard").deliveryType).toBe("now");
  });
});

describe("#248 restricted window — no silent next-morning spoilage", () => {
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
    expect(std.delivery_time).toBe("08:00");
  });
});

describe("calculateNextMorningPickup (exported for the endpoint)", () => {
  it("Sun-Thu -> +1 day; Fri/Sat -> Monday (+2/+3 skip)", () => {
    const wib = (y: number, mo: number, d: number, h = 17) => new Date(y, mo - 1, d, h, 0, 0);
    expect(calculateNextMorningPickup(wib(2026, 8, 30), 0).dateStr).toBe("2026-08-31"); // Sun->Mon
    expect(calculateNextMorningPickup(wib(2026, 8, 29), 6).dateStr).toBe("2026-08-31"); // Sat->Mon
    expect(calculateNextMorningPickup(wib(2026, 9, 4), 5).dateStr).toBe("2026-09-05"); // Fri->Sat (+1; Sat ops exist; only Sun skipped)
    expect(calculateNextMorningPickup(wib(2026, 9, 6), 0).dateStr).toBe("2026-09-07"); // Mon->Tue
  });
});
