/**
 * PDP same-day banner promise (issue #258).
 *
 * The old client banner rendered "Harus tiba hari ini — pesan sebelum 16:00
 * WIB" for EVERY same_day product at EVERY hour, while the server defers
 * anything outside working day ∧ < cutoff ∧ staffed hours (live repro:
 * Thursday 20:48 WIB still promised same-day). This module derives the banner
 * text from the SAME predicates checkout uses — `dispatchNowEligible` +
 * `isTimePastCutoff` + `calculateNextMorningPickup`/`promiseText` — so the
 * promise can never drift from the server law.
 *
 * Neutral module (no "use client"): scheduledDelivery.ts imports
 * lib/shop/settings.ts, so the helper lives here instead of in settings.ts
 * to keep the import graph acyclic. The RSC calls it per request and hands
 * the resolved string to the client component.
 */

import {
  dispatchNowEligible,
  promiseText,
  type ShopSettingsShape,
} from "@/lib/shop/settings";
import { calculateNextMorningPickup } from "@/lib/biteship/scheduledDelivery";

/** Cutoff boundary read EXACTLY like checkout's isTimePastCutoff reads it —
 * one env truth, so the banner label and the enforced boundary can't drift. */
function samedayCutoff(): { hour: number; minute: number } {
  return {
    hour: Number(process.env.SAMEDAY_CUTOFF_HOUR ?? 16),
    minute: Number(process.env.SAMEDAY_CUTOFF_MINUTE ?? 0),
  };
}

/** PAST cutoff at `now` (inclusive at the boundary) — same shape as
 * scheduledDelivery.isTimePastCutoff but parameterized so tests can pin the
 * label the banner renders against the boundary it asserts. */
function pastCutoffAt(nowWib: Date, hour: number, minute: number): boolean {
  return (
    nowWib.getHours() > hour ||
    (nowWib.getHours() === hour && nowWib.getMinutes() >= minute)
  );
}

/**
 * Banner promise for a same_day product at wall-clock `nowWib`:
 * - dispatch can still leave today → "Harus tiba hari ini — pesan sebelum …WIB"
 * - otherwise (non-working day, before open, past cutoff, at/after close) →
 *   "Pesan kapan saja — Dikirim {besok|Hari} pagi, tiba ±{open}–{open+3}"
 */
export function pdpSameDayPromise(
  settings: ShopSettingsShape,
  nowWib: Date,
  cutoffHour?: number,
  cutoffMinute?: number
): string {
  const cutoff = samedayCutoff();
  const hour = cutoffHour ?? cutoff.hour;
  const minute = cutoffMinute ?? cutoff.minute;

  if (dispatchNowEligible(settings, nowWib, pastCutoffAt(nowWib, hour, minute))) {
    return `Harus tiba hari ini — pesan sebelum ${hour}:${String(minute).padStart(2, "0")} WIB`;
  }
  const pickup = calculateNextMorningPickup(
    nowWib,
    settings.workingDaysIso,
    settings.openHour,
    settings.openMinute
  );
  return `Pesan kapan saja — ${promiseText(settings, pickup, nowWib)}`;
}
