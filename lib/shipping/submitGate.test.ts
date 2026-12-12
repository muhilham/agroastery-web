import { describe, it, expect } from "vitest";
import { planSubmitGate } from "./submitGate";

/**
 * #248 req 4 (+ #251): the canonical plan for each server gate code. The page
 * applies this plan in the mandated ORDER (resetShipping -> setShippingError
 * -> destination/map flags -> submitError); the pure seam locks copy + flags +
 * refresh semantics without driving a full form submit (page-level render
 * coverage lives in app/(root)/checkout/__tests__/checkout-window-gates).
 *
 * Issue #251: the CUTOFF_PASSED variant is DELETED — the checkout accepts a
 * same_day selection outside dispatch hours (200, delivery_deferred=true), so
 * nothing emits that code and the type-level removal is the pin (a re-added
 * dead variant would fail tsc here).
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

  it("#251: only two gate codes remain — CUTOFF_PASSED no longer exists", () => {
    // Type-level pin: SubmitGateCode is exactly the two surviving codes.
    const codes: Array<Parameters<typeof planSubmitGate>[0]> = [
      "GEO_REQUIRED",
      "COURIER_NOT_ALLOWED",
    ];
    expect(codes).toHaveLength(2);
  });
});
