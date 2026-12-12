/**
 * Issue #251 §2: the ONE subsidy arithmetic home, imported by the delivery-
 * window route (display), the checkout route (persisted truth) and the client
 * totals line. Pins: MAX across distinct products (never SUM), cap at gross
 * shipping (applied ≤ gross, net ≥ 0), zero/negative/NULL handling.
 */
import { describe, it, expect } from "vitest";
import { orderSubsidyMax, netShipping } from "./subsidy";

describe("orderSubsidyMax — MAX across distinct products, never SUM", () => {
  it("3× Rp10k RTD bottles still max Rp10k (the N-bottle exploit is dead)", () => {
    expect(
      orderSubsidyMax([
        { shipping_subsidy: 10000 },
        { shipping_subsidy: 10000 },
        { shipping_subsidy: 10000 },
      ])
    ).toBe(10000);
  });

  it("highest product wins", () => {
    expect(orderSubsidyMax([{ shipping_subsidy: 5000 }, { shipping_subsidy: 12000 }])).toBe(12000);
  });

  it("NULL = disabled (ignored, never blocks a subsidized sibling)", () => {
    expect(orderSubsidyMax([{ shipping_subsidy: null }, { shipping_subsidy: 8000 }])).toBe(8000);
    expect(orderSubsidyMax([{ shipping_subsidy: null }])).toBe(0);
  });

  it("empty cart → 0", () => {
    expect(orderSubsidyMax([])).toBe(0);
  });
});

describe("netShipping — cap at gross (applied ≤ gross, net ≥ 0)", () => {
  it("3× Rp10k RTD on ongkir 25k → applied 10k, net 15k", () => {
    const { net, applied } = netShipping(25000, orderSubsidyMax([{ shipping_subsidy: 10000 }]));
    expect(applied).toBe(10000);
    expect(net).toBe(15000);
  });

  it("cap case: ongkir 5k + subsidy 10k → net 0, APPLIED 5k displayed", () => {
    const { net, applied } = netShipping(5000, 10000);
    expect(net).toBe(0);
    expect(applied).toBe(5000); // never the raw 10k max
  });

  it("pickup cart: gross 0 → applied 0 automatically", () => {
    const { net, applied } = netShipping(0, 10000);
    expect(net).toBe(0);
    expect(applied).toBe(0);
  });

  it("no subsidy → passthrough", () => {
    expect(netShipping(20000, 0)).toEqual({ net: 20000, applied: 0 });
  });
});
