import { describe, it, expect, vi, beforeEach } from "vitest";

// Minimal fake of the supabase rpc chain used by getProductRoastInfo.
const mocks = {
  data: null as unknown,
  error: null as unknown,
  throw: null as unknown,
};

const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: () => ({
    rpc: (name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, args });
      return {
        then: (
          resolve: (v: unknown) => unknown,
          reject: (e: unknown) => unknown
        ) => {
          if (mocks.throw) return reject(mocks.throw);
          return resolve({ data: mocks.data, error: mocks.error });
        },
      };
    },
  }),
}));

import { getProductRoastInfo } from "./products";

const COMPLETE = {
  kind: "complete",
  roast_day: "2026-12-10",
  age_days: 15,
  bean_count: 1,
  missing: null,
};

describe("getProductRoastInfo", () => {
  beforeEach(() => {
    mocks.data = null;
    mocks.error = null;
    mocks.throw = null;
    rpcCalls.length = 0;
  });

  it("pins the RPC contract: product_roast_info with p_product_id", async () => {
    mocks.data = [COMPLETE];
    await getProductRoastInfo("prod-uuid-1");
    expect(rpcCalls).toEqual([
      { name: "product_roast_info", args: { p_product_id: "prod-uuid-1" } },
    ]);
  });

  it("passes the complete row through", async () => {
    mocks.data = [COMPLETE];
    await expect(getProductRoastInfo("prod-uuid-1")).resolves.toEqual(COMPLETE);
  });

  it("passes the none row through (non-coffee product)", async () => {
    mocks.data = [{ kind: "none", roast_day: null, age_days: null, bean_count: 0, missing: null }];
    const info = await getProductRoastInfo("prod-uuid-1");
    expect(info?.kind).toBe("none");
    expect(info?.bean_count).toBe(0);
  });

  it("normalizes a missing array field to null", async () => {
    mocks.data = [
      { kind: "complete", roast_day: "2026-12-10", age_days: 15, bean_count: 2 },
    ];
    const info = await getProductRoastInfo("prod-uuid-1");
    expect(info).toEqual({
      kind: "complete",
      roast_day: "2026-12-10",
      age_days: 15,
      bean_count: 2,
      missing: null,
    });
  });

  it("returns null on RPC error (pre-migration: function does not exist)", async () => {
    mocks.error = { code: "PGRST202", message: "Could not find the function public.product_roast_info" };
    await expect(getProductRoastInfo("prod-uuid-1")).resolves.toBeNull();
  });

  it("returns null when the fetch itself throws (DB down)", async () => {
    mocks.throw = new Error("fetch failed");
    await expect(getProductRoastInfo("prod-uuid-1")).resolves.toBeNull();
  });

  it("returns null when the RPC returns no rows", async () => {
    mocks.data = [];
    await expect(getProductRoastInfo("prod-uuid-1")).resolves.toBeNull();
  });

  it.each([
    ["unknown kind", { kind: "fresh", roast_day: null, age_days: null, bean_count: 1, missing: null }],
    ["non-numeric bean_count", { kind: "none", roast_day: null, age_days: null, bean_count: "0", missing: null }],
    ["malformed roast_day", { kind: "complete", roast_day: "10-12-2026", age_days: 15, bean_count: 1, missing: null }],
    ["non-numeric age_days", { kind: "complete", roast_day: "2026-12-10", age_days: "15", bean_count: 1, missing: null }],
    ["null row", null],
  ])("rejects shape drift: %s", async (_label, row) => {
    mocks.data = [row];
    await expect(getProductRoastInfo("prod-uuid-1")).resolves.toBeNull();
  });
});
