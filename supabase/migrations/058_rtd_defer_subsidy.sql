-- Migration 058: RTD checkout deferral + subsidy persistence (issue #251).
--
-- SCHEMA OWNERSHIP: the shared production DB schema is owned by
-- muhilham/agr-ops (see supabase/migrations/README.md in this repo). This
-- file is HISTORICAL REFERENCE ONLY — it was applied to production
-- MANUALLY on 2026-12-14 via the Supabase SQL channel and verified
-- (incident agroastery-web#254: v0.40.0 shipped inserts for these columns
-- before they existed, causing a 37h checkout outage; PGRST204).
-- The deploy pipeline does NOT apply this file; nothing here runs
-- automatically against prod.
--
-- The ops config this checkout logic reads (shop_settings +
-- products.shipping_subsidy) shipped in agr-ops migration 094 (v1.81.0,
-- deployed 2026-12-11). The canonical home of the two columns below in the
-- agr-ops journal is the backport 105_ecom_rtd_columns_backport.sql —
-- migration numbers across the two repos are independent and collide; never
-- assume a number is global.
--
-- What the SQL below adds (kept for reference / re-apply idempotency):
--   delivery_deferred        — order accepted 24/7 but outside dispatch hours
--                              (selected class == same_day && !dispatchNow);
--                              the booking path schedules next working morning.
--   shipping_subsidy_applied — the IDR actually discounted off shipping at
--                              checkout (min(max across cart products, gross));
--                              courierFallback re-adds it for its budget.
--
-- Editing this header comment in place is safe: unlike agr-ops, no
-- hash-tracked journal records web migration files, and the SQL below is
-- idempotent (ADD COLUMN IF NOT EXISTS).

ALTER TABLE public.ecom_orders
    ADD COLUMN IF NOT EXISTS delivery_deferred boolean NOT NULL DEFAULT false;

ALTER TABLE public.ecom_orders
    ADD COLUMN IF NOT EXISTS shipping_subsidy_applied integer NOT NULL DEFAULT 0;
