-- Migration 058: RTD checkout deferral + subsidy persistence (issue #251).
--
-- agroastery-web owns ecom_orders (001_ecommerce_schema.sql). The ops config
-- UI/schema (shop_settings + products.shipping_subsidy) shipped in agr-ops
-- migration 094 (v1.81.0, deployed 2026-12-11) into the shared production DB —
-- this migration only adds the two columns the checkout-side logic persists:
--   delivery_deferred        — order accepted 24/7 but outside dispatch hours
--                              (selected class == same_day && !dispatchNow);
--                              the booking path schedules next working morning.
--   shipping_subsidy_applied — the IDR actually discounted off shipping at
--                              checkout (min(max across cart products, gross));
--                              courierFallback re-adds it for its budget.
--
-- Migration-first: the code that reads these columns deploys in the same repo,
-- and the web deploy pipeline applies migrations before the app code — the
-- columns must exist before any insert references them. No agr-ops migration
-- is needed.

ALTER TABLE public.ecom_orders
    ADD COLUMN IF NOT EXISTS delivery_deferred boolean NOT NULL DEFAULT false;

ALTER TABLE public.ecom_orders
    ADD COLUMN IF NOT EXISTS shipping_subsidy_applied integer NOT NULL DEFAULT 0;
