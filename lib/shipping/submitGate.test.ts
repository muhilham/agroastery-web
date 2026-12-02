import { describe, it, expect } from "vitest";
import { planSubmitGate } from "./submitGate";

/**
 * #248 req 4: the canonical plan for each server gate code. The page applies
 * this plan in the mandated ORDER (resetShipping -> setShippingError ->
 * destination/map flags -> submitError); the pure seam locks copy + flags +
 * refresh semantics without driving a full form submit (page-level render
 * coverage lives in app/(root)/checkout/__tests__/checkout-window-gates).
 */
describe("planSubmitGate", () => {
  it("GEO_REQUIRED: geo copy in both slots, no-dest + map open, no requote", () => {
    const plan = planSubmitGate("GEO_REQUIRED", { cutoff: null, serverError: null });
    expect(plan.shippingError).toMatch(/tandai lokasi di peta/i);
    expect(plan.submitError).toBe(plan.shippingError);
    expect(plan.setNoDestination).toBe(true);
    expect(plan.setShowMap).toBe(true);
    expect(plan.requote).toBe(false);
  });

  it("COURIER_NOT_ALLOWED: re-select copy, requote=true, no banner (dead-end handled by caller's refreshAfterDrift()===false branch)", () => {
    const plan = planSubmitGate("COURIER_NOT_ALLOWED", { cutoff: null, serverError: null });
    expect(plan.shippingError).toMatch(/pilih ulang/i);
    expect(plan.submitError).toBeNull();
    expect(plan.setNoDestination).toBe(false); // page flips it only when the requote returns false
    expect(plan.requote).toBe(true);
  });

  it("CUTOFF_PASSED: terminal banner time from server fields, not a literal", () => {
    const plan = planSubmitGate("CUTOFF_PASSED", {
      cutoff: { hour: 16, minute: 30 },
      serverError: null,
    });
    expect(plan.submitError).toBe(
      "Batas order same-day 16:30 WIB sudah lewat untuk produk ini \u2014 pilih kurir Instan atau Ambil Sendiri"
    );
    expect(plan.shippingError).toBeNull();
    expect(plan.requote).toBe(true); // refreshed window may expose Instan rows
  });

  it("CUTOFF_PASSED without window info: server message, then generic fallback", () => {
    expect(
      planSubmitGate("CUTOFF_PASSED", { cutoff: null, serverError: "Batas lewat (server)" }).submitError
    ).toBe("Batas lewat (server)");
    expect(
      planSubmitGate("CUTOFF_PASSED", { cutoff: null, serverError: null }).submitError
    ).toMatch(/Batas order same-day/);
  });
});
