/**
 * #248 req 2/4/6 + #251: the delivery-window predicate module.
 * Most-restrictive-wins table, classifyServiceClass spelling matrix,
 * allowed-set per window incl. the #251 instant-only drop, and the
 * type-based same-day rate predicate.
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

  // Issue #251 class law: only `instant` filters out (staff absence);
  // `same_day` is NEVER removed — it is the deferred vehicle.
  it("outside staffed hours drops instant only; same_day always survives", () => {
    expect(allowedClassesForCart("same_day", false)).toEqual(["same_day"]);
    expect(allowedClassesForCart("instant", false)).toEqual([]);
    // standard keeps same_day/regular — only instant goes
    expect(allowedClassesForCart("standard", false)).toEqual(["same_day", "regular"]);
    expect(allowedClassesForCart("same_day", true)).toEqual(["instant", "same_day"]);
    expect(allowedClassesForCart("standard", true)).toEqual(["instant", "same_day", "regular"]);
    expect(allowedClassesForCart("instant", true)).toEqual(["instant"]);
  });
});

describe("rateAllowed / filterRatesByWindow", () => {
  it("restricted cart drops unclassifiable rows (fail-closed)", () => {
    expect(rateAllowed({ serviceType: undefined }, "instant", true)).toBe(false);
    expect(rateAllowed({ serviceType: undefined }, "same_day", true)).toBe(false); // absent -> regular
    expect(rateAllowed({ serviceType: "regular" }, "same_day", true)).toBe(false);
  });

  it("windowState null => no-op (endpoint down keeps full list)", () => {
    const rates = [rate({ code: "a", serviceType: "regular" }), rate({ code: "b", serviceType: "instant" })];
    expect(filterRatesByWindow(rates, null)).toBe(rates);
    expect(filterRatesByWindow(rates, { window: "standard", pastCutoff: false, instantAllowed: true })).toBe(rates);
  });

  it("filters the list; partial drops keep the rest (#251 law)", () => {
    const rates = [
      rate({ code: "reg", serviceType: "regular" }),
      rate({ code: "sd", serviceType: "same_day" }),
      rate({ code: "ins", serviceType: "instant" }),
    ];
    // staffed hours: same_day window keeps instant + same_day
    expect(
      filterRatesByWindow(rates, { window: "same_day", pastCutoff: false, instantAllowed: true }).map((r) => r.code)
    ).toEqual(["sd", "ins"]);
    // outside staffed hours: instant drops, same_day SURVIVES (deferred
    // vehicle); regular was never in the same_day base set (#248 law)
    expect(
      filterRatesByWindow(rates, { window: "same_day", pastCutoff: true, instantAllowed: false }).map((r) => r.code)
    ).toEqual(["sd"]);
    expect(
      filterRatesByWindow(rates, { window: "instant", pastCutoff: false, instantAllowed: true }).map((r) => r.code)
    ).toEqual(["ins"]);
    // instant-window cart outside staffed hours: EMPTY set (disclosed 400 edge)
    expect(
      filterRatesByWindow(rates, { window: "instant", pastCutoff: false, instantAllowed: false }).map((r) => r.code)
    ).toEqual([]);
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
