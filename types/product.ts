// ============================================================
// Supabase-based types
// ============================================================

export type SupabaseOptionValue = {
  id: string;
  value: string;
  display_order: number;
};

export type SupabaseProductOption = {
  id: string;
  name: string;
  display_order: number;
  product_option_values: SupabaseOptionValue[];
};

export type SupabaseProductVariant = {
  id: string;
  sku: string | null;
  price: number;
  compare_at_price: number | null;
  stock_quantity: number;
  ship_weight_grams: number;
  is_active: boolean;
  product_variant_option_values: { option_value_id: string }[];
  discounted_price?: number;
  images: { url: string; alt?: string; sort_order?: number }[];
};

export type SupabaseProduct = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  short_description: string | null;
  category_ids: string[];
  images: { url: string; alt?: string; sort_order?: number }[];
  image_url: string | null;
  is_active: boolean;
  is_global: boolean;
  is_global_discountable: boolean | null;
  /** agr-ops migration 083 (issue #248): perishable delivery window. */
  delivery_window?: 'standard' | 'same_day' | 'instant';
  /** Sale unit ('kg'/'g' = bean packs, 'ml' = RTD bottles, 'pcs' = merch). */
  unit?: string | null;
  /** agr-ops: per-order shipping subsidy cap in IDR (0/absent = none). */
  shipping_subsidy?: number | null;
  /** agr-ops migration 109 (epic agr-ops#708): brew-intent tags ('filter' |
   *  'espresso'). NULL = unclassified → productFaq renders today's espresso
   *  dose copy byte-identical (parity law, decision #3). */
  brew_intents?: string[] | null;
  total_sold_count: number;
  product_options: SupabaseProductOption[];
  product_variants: SupabaseProductVariant[];
};
