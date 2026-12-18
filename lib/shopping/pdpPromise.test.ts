/**
 * Issue #258: the PDP same-day banner promise must match the server's own
 * dispatch law. The old client banner rendered "Harus tiba hari ini — pesan
 * sebelum 16:00 WIB" for EVERY same_day product at EVERY hour (live-confirmed
 * Thursday 20:48 WIB, past the 18:00 close) while the server defers
 * (`dispatchNowEligible` = working day ∧ < cutoff ∧ staffed hours).
 *
 * Pure module (imports settings.ts + scheduledDelivery.ts — both import-free
 * of each other, so this stays cycle-safe): the RSC calls it per request and
 * hands the resolved promise text to the client component.
 */
import { describe, it, expect, vi } from "vitest";
import { pdpSameDayPromise } from "./pdpPromise";
import type { ShopSettingsShape } from "@/lib/shop/settings";

const MON_SAT_9_18: ShopSettingsShape = {
  openHour: 9,
  openMinute: 0,
  closeHour: 18,
  closeMinute: 0,
  workingDaysIso: [1, 2, 3, 4, 5, 6],
};

// 2026-09-07 Monday, 2026-09-13 Sunday, 2026-09-10 Thursday (see settings.test.ts)
const wib = (d: number, h: number, mi = 0) => new Date(2026, 8, d, h, mi, 0);

describe("pdpSameDayPromise (issue #258)", () => {
  it("Monday 10:00 → same-day IS eligible: cutoff promise", () => {
    expect(pdpSameDayPromise(MON_SAT_9_18, wib(7, 10))).toBe(
      "Harus tiba hari ini — pesan sebelum 16:00 WIB"
    );
  });

  it("Monday 15:59 → still eligible; 16:00 sharp is PAST the cutoff (inclusive)", () => {
    expect(pdpSameDayPromise(MON_SAT_9_18, wib(7, 15, 59))).toMatch(/^Harus tiba hari ini/);
    expect(pdpSameDayPromise(MON_SAT_9_18, wib(7, 16, 0))).toMatch(/^Pesan kapan saja/);
  });

  it("Monday 08:59 (before open) → deferred, promises tomorrow morning", () => {
    const text = pdpSameDayPromise(MON_SAT_9_18, wib(7, 8, 59));
    expect(text).toMatch(/^Pesan kapan saja — Dikirim besok pagi, tiba ±9–12$/);
  });

  it("Monday 18:00 (at close) → deferred", () => {
    expect(pdpSameDayPromise(MON_SAT_9_18, wib(7, 18, 0))).toMatch(/^Pesan kapan saja/);
  });

  it("Sunday 10:00 (non-working day) → deferred, NEVER a same-day promise", () => {
    const text = pdpSameDayPromise(MON_SAT_9_18, wib(13, 10));
    expect(text).not.toMatch(/Harus tiba hari ini/);
    expect(text).toMatch(/^Pesan kapan saja — Dikirim besok pagi, tiba ±9–12$/); // Sunday→Monday
  });

  it("Thursday 20:48 (live repro: past close, before cutoff) → deferred", () => {
    const text = pdpSameDayPromise(MON_SAT_9_18, wib(10, 20, 48));
    expect(text).not.toMatch(/Harus tiba hari ini/);
    expect(text).toMatch(/^Pesan kapan saja — Dikirim besok pagi, tiba ±9–12$/); // Thu→Fri
  });

  it("Saturday 10:00 → same-day eligible (Sat is a working day)", () => {
    expect(pdpSameDayPromise(MON_SAT_9_18, wib(12, 10))).toMatch(/^Harus tiba hari ini/);
  });

  it("cutoff label follows the ENV (not params): stubbing SAMEDAY_CUTOFF_* re-labels the no-params call", () => {
    // P-A (review pass 6, #259): the previous "env override" pin passed
    // 15,30 as PARAMS — no test touched process.env, so hardcoding 16 in
    // samedayCutoff() stayed green. stubEnv makes the misclaim bite.
    vi.stubEnv("SAMEDAY_CUTOFF_HOUR", "15");
    vi.stubEnv("SAMEDAY_CUTOFF_MINUTE", "30");
    try {
      expect(pdpSameDayPromise(MON_SAT_9_18, wib(7, 10))).toBe(
        "Harus tiba hari ini — pesan sebelum 15:30 WIB"
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("Friday-night order with the weekend closed defers to MONDAY (never 'besok')", () => {
    // 2026-09-11 is a Friday; 20:00 is past close → next working day = Monday.
    // Mon–Fri settings so the weekend is genuinely closed (the default set
    // includes Saturday, which would make 'besok pagi' the TRUE promise).
    const monFri = { ...MON_SAT_9_18, workingDaysIso: [1, 2, 3, 4, 5] };
    const text = pdpSameDayPromise(monFri, wib(11, 20));
    expect(text).toMatch(/^Pesan kapan saja — Dikirim Senin pagi, tiba ±9–12$/);
  });
});
