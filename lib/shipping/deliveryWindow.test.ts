/**
 * #248 req 2/4/6: the delivery-window predicate module.
 * Most-restrictive-wins table, classifyServiceClass spelling matrix,
 * allowed-set per window incl. the past-cutoff same_day drop, and the
 * 16:00:00 boundary parity with isTimePastCutoff.
 */
import { describe, it, expect } from "vitest";
import {
  classifyServiceClass,
  allowedClassesForWindow,
  allowedClassesForCart,
  mostRestrictiveWindow,
  rateAllowed,
  filterRatesByWindow,
  isSameDayWindowRate,
  type DeliveryWindow,
} from "./deliveryWindow";
import { isTimePastCutoff } from "@/lib/biteship/scheduledDelivery";
import type { NormalizedRate } from "@/lib/types/shipping";

const rate = (over: Partial<NormalizedRate> = {}): NormalizedRate => ({
  code: over.code ?? "x",
  carrier: "JNE",
  service: "REG",
  price: 12000,
  eta: "2 - 3 days",
  raw: {} as never,
  ...over,
} as NormalizedRate);

describe("classifyServiceClass — spelling matrix", () => {
  it.each([
    ["instant", "instant"],
    ["INSTANT", "instant"],
    ["same_day", "same_day"],
    ["sameday", "same_day"],
    ["SAME_DAY", "same_day"],
    ["SameDay", "same_day"],
    ["regular", "regular"],
    ["reguler", "regular"],
    ["", "regular"],
  ] as const)("maps %j -> %j", (input, expected) => {
    expect(classifyServiceClass(input)).toBe(expected);
  });
  it("missing/unknown -> regular (fail-closed for restricted carts)", () => {
    expect(classifyServiceClass(null as unknown as string | undefined)).toBe("regular");
    expect(classifyServiceClass(undefined)).toBe("regular");
    expect(classifyServiceClass("totally-unknown")).toBe("regular");
  });
});

describe("mostRestrictiveWindow", () => {
  it.each([
    [["standard"], "standard"],
    [[], "standard"],
    [[null], "standard"],
    [["standard", "same_day"], "same_day"],
    [["same_day", "instant"], "instant"],
    [["instant", "standard", "same_day"], "instant"],
    [["bogus" as DeliveryWindow, "same_day"], "same_day"],
  ] as const)("%j -> %j", (inputs, expected) => {
    expect(mostRestrictiveWindow([...inputs])).toBe(expected);
  });
});

describe("allowed sets", () => {
  it("per window (cutoff-independent)", () => {
    expect(allowedClassesForWindow("standard")).toEqual(["instant", "same_day", "regular"]);
    expect(allowedClassesForWindow("same_day")).toEqual(["instant", "same_day"]);
    expect(allowedClassesForWindow("instant")).toEqual(["instant"]);
  });

  it("past cutoff drops same_day from RESTRICTED windows only", () => {
    expect(allowedClassesForCart("same_day", true)).toEqual(["instant"]);
    expect(allowedClassesForCart("instant", true)).toEqual(["instant"]);
    // standard keeps everything — #212 next-morning scheduling still applies
    expect(allowedClassesForCart("standard", true)).toEqual(["instant", "same_day", "regular"]);
    expect(allowedClassesForCart("same_day", false)).toEqual(["instant", "same_day"]);
  });

  it("16:00:00 boundary parity: same cutoff source as isTimePastCutoff", () => {
    // isTimePastCutoff(16,0) === true => the drop side uses exactly this flag
    expect(isTimePastCutoff(16, 0)).toBe(true);
    expect(isTimePastCutoff(15, 59)).toBe(false);
    expect(allowedClassesForCart("same_day", isTimePastCutoff(16, 0))).toEqual(["instant"]);
    expect(allowedClassesForCart("same_day", isTimePastCutoff(15, 59))).toEqual(["instant", "same_day"]);
  });
});

describe("rateAllowed / filterRatesByWindow", () => {
  it("restricted cart drops unclassifiable rows (fail-closed)", () => {
    expect(rateAllowed({ serviceType: undefined }, "instant", false)).toBe(false);
    expect(rateAllowed({ serviceType: undefined }, "same_day", false)).toBe(false); // absent -> regular
    expect(rateAllowed({ serviceType: "regular" }, "same_day", false)).toBe(false);
  });

  it("windowState null => no-op (endpoint down keeps full list)", () => {
    const rates = [rate({ code: "a", serviceType: "regular" }), rate({ code: "b", serviceType: "instant" })];
    expect(filterRatesByWindow(rates, null)).toBe(rates);
    expect(filterRatesByWindow(rates, { window: "standard", pastCutoff: false })).toBe(rates);
  });

  it("filters the list; partial drops keep the rest", () => {
    const rates = [
      rate({ code: "reg", serviceType: "regular" }),
      rate({ code: "sd", serviceType: "same_day" }),
      rate({ code: "ins", serviceType: "instant" }),
    ];
    expect(
      filterRatesByWindow(rates, { window: "same_day", pastCutoff: false }).map((r) => r.code)
    ).toEqual(["sd", "ins"]);
    expect(
      filterRatesByWindow(rates, { window: "same_day", pastCutoff: true }).map((r) => r.code)
    ).toEqual(["ins"]);
    expect(
      filterRatesByWindow(rates, { window: "instant", pastCutoff: false }).map((r) => r.code)
    ).toEqual(["ins"]);
  });
});

describe("isSameDayWindowRate — type-based, never code-based", () => {
  it("grab same_day code pair (the #212 'instant'-coded anomaly) labeled by service_type", () => {
    // code says instant; type says same_day -> TYPE wins (isSameDayCourier
    // would say false here — that is exactly why labels/fallback use this)
    expect(
      isSameDayWindowRate({ courier_code: "grab", service_type: "same_day" })
    ).toBe(true);
    // code says same-day; type says instant -> not same-day class
    expect(isSameDayWindowRate({ courier_code: "gojek", service_type: "instant" })).toBe(false);
  });
  it("non-grab/gojek couriers never qualify even with same_day type", () => {
    expect(isSameDayWindowRate({ courier_code: "lalamove", service_type: "same_day" })).toBe(false);
    expect(isSameDayWindowRate({ courier: "jne", serviceType: "same_day" })).toBe(false);
  });
  it("absent service_type -> regular -> not same-day (fail-closed)", () => {
    expect(isSameDayWindowRate({ courier_code: "grab" })).toBe(false);
  });
});
