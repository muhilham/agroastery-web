import { describe, it, expect, vi } from 'vitest';
import { deriveCategoriesFromProducts } from './products';
import type { SupabaseProduct } from '@/types/product';

function makeProduct(category_ids: string[]): SupabaseProduct {
  return {
    id: 'test-id',
    name: 'Test Product',
    slug: 'test-product',
    description: null,
    short_description: null,
    category_ids,
    images: [],
    image_url: null,
    is_active: true,
    is_global: false,
    is_global_discountable: true,
    total_sold_count: 0,
    product_options: [],
    product_variants: [],
  };
}

describe('deriveCategoriesFromProducts', () => {
  it('returns empty array when no products', () => {
    expect(deriveCategoriesFromProducts([])).toEqual([]);
  });

  it('returns unique category names sorted alphabetically', () => {
    const products = [makeProduct(['Roasted for Filter', 'AG Signature Blend'])];
    expect(deriveCategoriesFromProducts(products)).toEqual([
      'AG Signature Blend',
      'Roasted for Filter',
    ]);
  });

  it('deduplicates category names across multiple products', () => {
    const products = [
      makeProduct(['Roasted for Filter']),
      makeProduct(['Roasted for Filter', 'Fine Robusta']),
    ];
    expect(deriveCategoriesFromProducts(products)).toEqual([
      'Fine Robusta',
      'Roasted for Filter',
    ]);
  });

  it('ignores empty strings in category_ids', () => {
    const products = [makeProduct(['', 'Roasted for Filter', ''])];
    expect(deriveCategoriesFromProducts(products)).toEqual(['Roasted for Filter']);
  });

  it('returns empty array when all products have empty category_ids', () => {
    expect(deriveCategoriesFromProducts([makeProduct([]), makeProduct([])])).toEqual([]);
  });
});

/**
 * Issue #264: the web-visibility law — private (is_global=false) client
 * SKUs must never reach the listing, the PDP, or (via getProductsResult)
 * the Meta feed. The filters are Supabase-side; these tests pin BOTH the
 * query shape (.eq("is_global", true) recorded by the mock) and the mock's
 * actual filtering, so a dropped filter fails here.
 */
import { getProducts, getProductsResult, getProductBySlug } from './products';

const dbState = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  eqCalls: [] as Array<[string, unknown]>,
}));

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseAdminClient: () => ({
    from: (table: string) => {
      if (table === 'global_discounts') {
        return {
          select: () => ({
            eq: () => ({
              order: () => Promise.resolve({ data: [], error: null }),
            }),
          }),
        };
      }
      if (table === 'product_discounts') {
        return {
          select: () => ({
            eq: () => ({
              order: () => Promise.resolve({ data: [], error: null }),
            }),
          }),
        };
      }
      // products — chain: select → eq* → not → order | single
      dbState.eqCalls = [];
      const applyFilters = (rows: Record<string, unknown>[]) =>
        rows.filter((r) =>
          dbState.eqCalls.every(([col, val]) => r[col] === val)
        );
      const builder = () => {
        const b: Record<string, unknown> = {
          eq: (col: string, val: unknown) => {
            dbState.eqCalls.push([col, val]);
            return b;
          },
          not: () => b,
          order: () => Promise.resolve({ data: applyFilters(dbState.rows), error: null }),
          single: () => {
            const rows = applyFilters(dbState.rows);
            return rows.length === 1
              ? Promise.resolve({ data: rows[0], error: null })
              : Promise.resolve({ data: null, error: { code: 'PGRST116' } });
          },
        };
        return b;
      };
      return { select: () => builder() };
    },
  }),
}));

vi.mock('./discounts', () => ({
  getActiveGlobalDiscounts: vi.fn(async () => []),
  getActiveProductDiscounts: vi.fn(async () => []),
  getActiveProductDiscountsByProductId: vi.fn(async () => []),
}));

import { getActiveGlobalDiscounts } from './discounts';

function dbProduct(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    id: 'p-1',
    name: 'Arabica Gayo',
    slug: 'arabica-gayo',
    is_active: true,
    is_global: true,
    is_global_discountable: null,
    product_variants: [
      { id: 'v-1', sku: 'AG-250', price: 85000, is_active: true, product_variant_option_values: [] },
    ],
    ...overrides,
  };
}

describe('getProducts/getProductsResult — is_global visibility law (#264)', () => {
  it('query filters on is_active=true AND is_global=true (filter chain pinned)', async () => {
    dbState.rows = [];
    await getProductsResult();
    expect(dbState.eqCalls).toContainEqual(['is_active', true]);
    expect(dbState.eqCalls).toContainEqual(['is_global', true]);
  });

  it('excludes private (is_global=false) products even when active with active variants', async () => {
    dbState.rows = [
      dbProduct({ id: 'p-global', slug: 'global-one' }),
      dbProduct({ id: 'p-palum', slug: 'biji-kopi-essential-es46-palum', is_global: false }),
      dbProduct({ id: 'p-inactive', slug: 'inactive', is_active: false }),
    ];
    const result = await getProductsResult();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.products.map((p) => p.id)).toEqual(['p-global']);
    }
  });

  it('getProductBySlug returns null for a private slug (PDP 404s, #264)', async () => {
    dbState.rows = [dbProduct({ slug: 'palum-slug', is_global: false })];
    await expect(getProductBySlug('palum-slug')).resolves.toBeNull();

    dbState.rows = [dbProduct({ slug: 'global-slug' })];
    const product = await getProductBySlug('global-slug');
    expect(product?.slug).toBe('global-slug');
  });

  it('discount fallback still reads is_global — no coupling with the visibility filter (#264)', async () => {
    // is_global_discountable null + is_global true → global discounts APPLY
    // (the legacy fallback at products.ts:69 must survive the new filter).
    vi.mocked(getActiveGlobalDiscounts).mockResolvedValue([
      { id: 'gd-1', name: 'Promo', type: 'percentage' as const, value: 10, is_active: true },
    ] as never);
    dbState.rows = [dbProduct({})];
    const result = await getProductsResult();
    vi.mocked(getActiveGlobalDiscounts).mockResolvedValue([]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      // 85000 - 10% = 76500 → discounted_price set, still web-visible
      expect(result.products[0].product_variants[0].discounted_price).toBe(76500);
    }
  });
});
