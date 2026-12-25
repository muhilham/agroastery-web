import { describe, it, expect } from "vitest";
import { roastFreshnessView } from "./roastFreshness";
import type { ProductRoastInfo } from "@/lib/supabase/queries/products";

const complete = (over: Partial<ProductRoastInfo> = {}): ProductRoastInfo => ({
  kind: "complete",
  roast_day: "2026-12-10",
  age_days: 15,
  bean_count: 1,
  missing: null,
  ...over,
});

describe("roastFreshnessView", () => {
  it("hides on a failed fetch (null / undefined)", () => {
    expect(roastFreshnessView(null, "Toraja Sapan")).toEqual({ kind: "hidden" });
    expect(roastFreshnessView(undefined, "Toraja Sapan")).toEqual({ kind: "hidden" });
  });

  it("hides for non-coffee products (kind none)", () => {
    expect(
      roastFreshnessView(
        { kind: "none", roast_day: null, age_days: null, bean_count: 0, missing: null },
        "French Press"
      )
    ).toEqual({ kind: "hidden" });
  });

  it("hides a complete row with no roast_day (defensive shape drift)", () => {
    expect(roastFreshnessView(complete({ roast_day: null }), "Toraja Sapan")).toEqual({
      kind: "hidden",
    });
  });

  it("shows the pending line for incomplete (no dated in-bin stock)", () => {
    expect(
      roastFreshnessView(
        { kind: "incomplete", roast_day: null, age_days: null, bean_count: 2, missing: ["Espresso - Gayo"] },
        "Gayo Full"
      )
    ).toEqual({ kind: "pending", line: "Batch sedang disiapkan - tanggal roast menyusul" });
  });

  it("renders roast day + resting day from the RPC verbatim", () => {
    expect(roastFreshnessView(complete(), "Biji Kopi Standard Gayo")).toEqual({
      kind: "complete",
      dateLine: "Di-roast 10 Desember 2026",
      ageLine: "Hari ke-15 sejak roast",
      trackHref: "/roast-age?roast=2026-12-10&coffee=Biji%20Kopi%20Standard%20Gayo",
    });
  });

  it("renders roast-day-0 as today (never 'Hari ke-0')", () => {
    const view = roastFreshnessView(complete({ age_days: 0 }), "Gayo");
    expect(view).toMatchObject({ dateLine: "Di-roast hari ini", ageLine: "Roast day" });
  });

  it("hides a complete row with a missing age_days (defensive shape drift)", () => {
    const view = roastFreshnessView(complete({ age_days: null }), "Gayo");
    expect(view).toEqual({ kind: "hidden" });
  });

  it("encodes the coffee param and caps it at 60 chars (the /roast-age contract)", () => {
    const long = "A".repeat(80) + " & B";
    const view = roastFreshnessView(complete(), long);
    if (view.kind !== "complete") throw new Error("expected complete view");
    const coffee = new URL(view.trackHref, "https://agroastery.com").searchParams.get("coffee");
    expect(coffee).toBe("A".repeat(60));
    // the raw '&' must be encoded into the href, not left to split params
    expect(view.trackHref).not.toContain("&B");
  });
});
