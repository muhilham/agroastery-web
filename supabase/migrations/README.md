# `supabase/migrations/` — historical reference only

**The shared production database schema is owned by [`muhilham/agr-ops`](https://github.com/muhilham/agr-ops).**
This directory in agroastery-web is a read-only archive. Nothing here is applied
by any pipeline, and no new migration files may be added here.

## The rules

1. **Schema changes go to agr-ops, not here.** New columns, tables, functions,
   RPCs and indexes on the shared prod DB belong in agr-ops'
   `supabase/migrations/` journal. They reach production through agr-ops' CI
   migrate loop on agr-ops' next release tag — not through a web deploy.
2. **The files here (001–008, 057, 058) are historical reference only.**
   They document what was applied to prod by hand, outside any journal —
   001–008 in the early days of the storefront, 057 in Sep 2026, 058 on
   2026-12-14 during the #254 incident fix. NEVER add a new migration file
   to this directory; open the change in the agr-ops journal instead.
3. **`supabase db push` is forbidden against this project.** This directory is
   not a replayable migration history — it would attempt to replay 001… against
   the production database, which was assembled by hand.
4. **The two repos' number series are independent and COLLIDE.** A number is
   not global: web `058_rtd_defer_subsidy.sql` ≠ agr-ops
   `058_add_pivot_qr_acquirer.sql`. Never assume an agr-ops number from a web
   file (or vice versa), and never "unify" the journals.
5. **A deploy-time schema-drift gate is planned, not in place.** A manifest +
   predeploy probe (so app code can never deploy ahead of the columns it
   writes) is tracked as change 3 of agroastery-web#254. Do not describe it as
   existing until that lands.

## Why these rules exist — incident summary

agroastery-web v0.40.0 shipped checkout inserts for columns whose migration was
never applied to prod (the 058 header wrongly assumed the web deploy pipeline
applies migrations, and that web owns `ecom_orders`); orders failed with
PGRST204 for 37 hours, fixed on 2026-12-14 by applying the columns manually
via the Supabase SQL channel (agroastery-web#254).

## Where the RTD columns live now

The two columns of `058_rtd_defer_subsidy.sql` (`ecom_orders.delivery_deferred`,
`ecom_orders.shipping_subsidy_applied`) are backported into the agr-ops journal
as `105_ecom_rtd_columns_backport.sql`, and `products.total_sold_count` from
`057_add_total_sold_to_products.sql` is already journaled in agr-ops as
`042_add_total_sold_to_products.sql` (+ upkeep `052_product_sold_counts.sql`).
Editing the SQL of web files here is pointless — only their comments are ever
touched, which is safe (no hash-tracked journal for web migrations; the files
are idempotent).
